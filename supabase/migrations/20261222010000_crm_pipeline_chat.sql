-- CRM: pipeline, conversas do WhatsApp e automacoes.
--
-- crm_stages/crm_deals  o quadro. Conversa nova abre um card; pedido lancado
--                       para o cliente leva o card aberto dele para a venda.
-- crm_chats/messages    uma conversa por telefone. So o servidor grava mensagem.
-- crm_automations/jobs  gatilho + acoes; crm_jobs e a fila do que vai sair.
-- crm_bot               configuracao do chatbot e do agente de IA (so admin).
--
-- Nada sai para cliente enquanto o admin nao ligar: tudo nasce desligado.
-- Pode rodar de novo.

-- ---------------------------------------------------------------- telefone
-- DDD + 8 ultimos digitos: o WhatsApp de muitos DDDs vem sem o nono digito
create or replace function crm_phone_key(p text) returns text
language sql immutable as $$
  select case
    when length(d) in (12, 13) and left(d, 2) = '55' then substr(d, 3, 2) || right(d, 8)
    when length(d) in (10, 11) then left(d, 2) || right(d, 8)
    when length(d) between 12 and 15 then d
  end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

create or replace function crm_norm(p text) returns text
language sql immutable as $$
  select btrim(translate(lower(coalesce(p, '')),
    U&'\00e1\00e0\00e2\00e3\00e4\00e9\00e8\00ea\00ed\00ec\00f3\00f2\00f4\00f5\00f6\00fa\00f9\00fc\00e7',
    'aaaaaeeeiiooooouuuc'))
$$;

create index if not exists customers_phone_key_idx on customers (crm_phone_key(phone));

-- ---------------------------------------------------------------- tabelas
create table if not exists crm_stages (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 40),
  color      text not null default '#64748b' check (color ~ '^#[0-9a-fA-F]{6}$'),
  position   integer not null default 0,
  kind       text not null default 'open' check (kind in ('open', 'won', 'lost')),
  created_at timestamptz not null default now()
);
create unique index if not exists crm_stages_final_idx on crm_stages (kind) where kind <> 'open';

insert into crm_stages (name, color, position, kind)
select * from (values
  ('Novo contato',         '#3b82f6', 1, 'open'),
  ('Em atendimento',       '#8b5cf6', 2, 'open'),
  (U&'Or\00e7amento enviado', '#f59e0b', 3, 'open'),
  ('Aguardando pagamento', '#f97316', 4, 'open'),
  ('Venda feita',          '#16a34a', 100, 'won'),
  ('Perdido',              '#dc2626', 101, 'lost')
) v(name, color, pos, kind)
where not exists (select 1 from crm_stages);

create table if not exists crm_chats (
  id            uuid primary key default gen_random_uuid(),
  phone         text not null,
  phone_key     text not null unique,
  name          text,
  customer_id   uuid references customers(id) on delete set null,
  assigned_to   uuid references auth.users(id) on delete set null,
  status        text not null default 'open' check (status in ('open', 'closed')),
  unread        integer not null default 0,
  needs_human   boolean not null default false,
  last_text     text,
  last_at       timestamptz,
  last_in_at    timestamptz,
  last_from_me  boolean not null default false,
  bot_off_until timestamptz,
  bot_state     text,
  bot_misses    integer not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists crm_chats_last_idx on crm_chats (last_at desc nulls last);
create index if not exists crm_chats_customer_idx on crm_chats (customer_id);

create table if not exists crm_messages (
  id         bigint generated always as identity primary key,
  chat_id    uuid not null references crm_chats(id) on delete cascade,
  wa_id      text unique,
  from_me    boolean not null,
  author     text not null default 'customer'
             check (author in ('customer', 'person', 'phone', 'bot', 'ai', 'automation')),
  sent_by    uuid references auth.users(id) on delete set null,
  kind       text not null default 'text'
             check (kind in ('text', 'image', 'audio', 'video', 'document', 'sticker', 'other')),
  body       text,
  media_path text,
  file_name  text,
  status     text not null default 'received'
             check (status in ('received', 'sending', 'sent', 'delivered', 'read', 'failed')),
  error      text,
  created_at timestamptz not null default now()
);
create index if not exists crm_messages_chat_idx on crm_messages (chat_id, id desc);

create table if not exists crm_deals (
  id          uuid primary key default gen_random_uuid(),
  title       text,
  customer_id uuid references customers(id) on delete set null,
  chat_id     uuid references crm_chats(id) on delete set null,
  stage_id    uuid not null references crm_stages(id),
  sale_id     uuid references sales(id) on delete set null,
  value       numeric(12,2) not null default 0 check (value >= 0),
  notes       text,
  assigned_to uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  moved_at    timestamptz not null default now()
);
create index if not exists crm_deals_stage_idx on crm_deals (stage_id, moved_at desc);
create index if not exists crm_deals_chat_idx on crm_deals (chat_id);
create index if not exists crm_deals_customer_idx on crm_deals (customer_id);
create index if not exists crm_deals_sale_idx on crm_deals (sale_id);

create table if not exists crm_automations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(btrim(name)) between 1 and 80),
  active     boolean not null default false,
  trigger    text not null
             check (trigger in ('first_message', 'keyword', 'stage_enter', 'order_status', 'no_reply')),
  config     jsonb not null default '{}'::jsonb,
  actions    jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  created_at timestamptz not null default now()
);

create table if not exists crm_jobs (
  id            bigint generated always as identity primary key,
  automation_id uuid references crm_automations(id) on delete cascade,
  chat_id       uuid not null references crm_chats(id) on delete cascade,
  actions       jsonb not null,
  vars          jsonb not null default '{}'::jsonb,
  stop_on_reply boolean not null default false,
  dedupe        text unique,
  run_at        timestamptz not null default now(),
  status        text not null default 'pending'
                check (status in ('pending', 'running', 'done', 'failed', 'cancelled')),
  error         text,
  locked_at     timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists crm_jobs_due_idx on crm_jobs (run_at) where status = 'pending';
create index if not exists crm_jobs_chat_idx on crm_jobs (chat_id) where status = 'pending';

create table if not exists crm_bot (
  id         text primary key check (id in ('chatbot', 'ia')),
  config     jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into crm_bot (id, config) values
  ('chatbot', '{"modo":"desligado"}'), ('ia', '{}')
on conflict (id) do nothing;

alter table crm_settings add column if not exists ai_api_key     text;
alter table crm_settings add column if not exists webhook_secret text;
alter table crm_settings add column if not exists functions_url  text;
insert into crm_settings (id) values ('evolution') on conflict (id) do nothing;
update crm_settings set
  webhook_secret = coalesce(webhook_secret, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  functions_url  = coalesce(functions_url, 'http://functions:9000')
where id = 'evolution';

-- ---------------------------------------------------------------- acesso
alter table crm_stages      enable row level security;
alter table crm_chats       enable row level security;
alter table crm_messages    enable row level security;
alter table crm_deals       enable row level security;
alter table crm_automations enable row level security;
alter table crm_jobs        enable row level security;
alter table crm_bot         enable row level security;

revoke all on crm_stages, crm_chats, crm_messages, crm_deals, crm_automations, crm_jobs, crm_bot
  from public, anon, authenticated;
grant all on crm_stages, crm_chats, crm_messages, crm_deals, crm_automations, crm_jobs, crm_bot
  to service_role;

grant select, delete on crm_stages to authenticated;
grant insert (name, color, position), update (name, color, position) on crm_stages to authenticated;
grant select on crm_chats, crm_messages, crm_jobs to authenticated;
grant update (name, customer_id, assigned_to, status, unread, needs_human, bot_off_until)
  on crm_chats to authenticated;
grant select, delete on crm_deals to authenticated;
grant insert (title, customer_id, chat_id, stage_id, value, notes, assigned_to),
      update (title, customer_id, chat_id, stage_id, value, notes, assigned_to)
  on crm_deals to authenticated;
grant select, insert, update, delete on crm_automations to authenticated;
grant select, update on crm_bot to authenticated;

drop policy if exists crm_stages_read on crm_stages;
drop policy if exists crm_stages_add on crm_stages;
drop policy if exists crm_stages_edit on crm_stages;
drop policy if exists crm_stages_del on crm_stages;
create policy crm_stages_read on crm_stages for select to authenticated using ((select is_staff()));
create policy crm_stages_add on crm_stages for insert to authenticated
  with check ((select current_has_role('admin')) and kind = 'open');
create policy crm_stages_edit on crm_stages for update to authenticated
  using ((select current_has_role('admin')));
create policy crm_stages_del on crm_stages for delete to authenticated
  using ((select current_has_role('admin')) and kind = 'open');

drop policy if exists crm_chats_read on crm_chats;
drop policy if exists crm_chats_edit on crm_chats;
create policy crm_chats_read on crm_chats for select to authenticated using ((select is_staff()));
create policy crm_chats_edit on crm_chats for update to authenticated using ((select is_staff()));

drop policy if exists crm_messages_read on crm_messages;
create policy crm_messages_read on crm_messages for select to authenticated
  using ((select is_staff()));

drop policy if exists crm_deals_read on crm_deals;
drop policy if exists crm_deals_add on crm_deals;
drop policy if exists crm_deals_edit on crm_deals;
drop policy if exists crm_deals_del on crm_deals;
create policy crm_deals_read on crm_deals for select to authenticated using ((select is_staff()));
create policy crm_deals_add on crm_deals for insert to authenticated
  with check ((select is_staff()));
create policy crm_deals_edit on crm_deals for update to authenticated using ((select is_staff()));
create policy crm_deals_del on crm_deals for delete to authenticated
  using ((select current_has_role('admin')));

drop policy if exists crm_automations_admin on crm_automations;
create policy crm_automations_admin on crm_automations for all to authenticated
  using ((select current_has_role('admin'))) with check ((select current_has_role('admin')));
drop policy if exists crm_jobs_admin on crm_jobs;
create policy crm_jobs_admin on crm_jobs for select to authenticated
  using ((select current_has_role('admin')));
drop policy if exists crm_bot_admin on crm_bot;
create policy crm_bot_admin on crm_bot for all to authenticated
  using ((select current_has_role('admin'))) with check ((select current_has_role('admin')));

-- fotos e arquivos da conversa: privado, so a equipe abre
insert into storage.buckets (id, name, public, file_size_limit)
values ('crm-media', 'crm-media', false, 16777216) on conflict (id) do nothing;
drop policy if exists crm_media_read on storage.objects;
drop policy if exists crm_media_add on storage.objects;
create policy crm_media_read on storage.objects for select to authenticated
  using (bucket_id = 'crm-media' and is_staff());
create policy crm_media_add on storage.objects for insert to authenticated
  with check (bucket_id = 'crm-media' and is_staff()
              and (storage.foldername(name))[1] = 'envio'
              and (storage.foldername(name))[2] = auth.uid()::text);

-- ---------------------------------------------------------------- fila
create or replace function crm_enqueue(
  p_auto crm_automations, p_chat uuid, p_vars jsonb, p_dedupe text
) returns void
language sql security definer set search_path = public as $$
  insert into crm_jobs (automation_id, chat_id, actions, vars, stop_on_reply, dedupe)
  values (p_auto.id, p_chat, p_auto.actions, coalesce(p_vars, '{}'::jsonb),
          p_auto.trigger = 'no_reply', p_dedupe)
  on conflict (dedupe) do nothing;
$$;
revoke all on function crm_enqueue(crm_automations, uuid, jsonb, text)
  from public, anon, authenticated;

-- conversa do cliente; abre uma (sem mandar nada) se ele so tem telefone
create or replace function crm_chat_of_customer(p_customer uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c    customers;
  v_id uuid;
  v_d  text;
begin
  select * into c from customers where id = p_customer;
  if c.id is null then return null; end if;
  select id into v_id from crm_chats where customer_id = p_customer
   order by last_at desc nulls last limit 1;
  if v_id is not null then return v_id; end if;
  if crm_phone_key(c.phone) is null then return null; end if;
  v_d := regexp_replace(c.phone, '\D', '', 'g');
  if length(v_d) in (10, 11) then v_d := '55' || v_d; end if;
  insert into crm_chats (phone, phone_key, name, customer_id)
  values (v_d, crm_phone_key(c.phone), c.name, c.id)
  on conflict (phone_key) do update
    set customer_id = coalesce(crm_chats.customer_id, excluded.customer_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function crm_chat_of_customer(uuid) from public, anon, authenticated;

-- a equipe abre conversa pelo cliente ou por um numero digitado
create or replace function crm_open_chat(p_customer uuid default null, p_phone text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_c  uuid;
  v_d  text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not is_staff() then raise exception 'Sem permissao'; end if;
  if p_customer is not null then
    v_id := crm_chat_of_customer(p_customer);
    if v_id is null then raise exception 'Esse cliente esta sem telefone com DDD.'; end if;
    return v_id;
  end if;
  if length(v_d) in (10, 11) then v_d := '55' || v_d; end if;
  if crm_phone_key(v_d) is null then raise exception 'Informe o telefone com DDD.'; end if;
  select id into v_c from customers where crm_phone_key(phone) = crm_phone_key(v_d)
   order by created_at desc limit 1;
  insert into crm_chats (phone, phone_key, customer_id)
  values (v_d, crm_phone_key(v_d), v_c)
  on conflict (phone_key) do update
    set customer_id = coalesce(crm_chats.customer_id, excluded.customer_id)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function crm_open_chat(uuid, text) from public, anon;
grant execute on function crm_open_chat(uuid, text) to authenticated;

-- ---------------------------------------------------------------- mensagens
-- chegou do WhatsApp (do cliente, ou mandada pelo celular da loja)
create or replace function crm_receive(
  p_phone text, p_name text, p_wa_id text, p_from_me boolean,
  p_kind text, p_body text, p_file text, p_at timestamptz, p_pause_hours integer default 12
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key   text := crm_phone_key(p_phone);
  v_chat  crm_chats;
  v_msg   bigint;
  v_first boolean;
  v_old   boolean := p_at < now() - interval '10 minutes';
  v_stage uuid;
  a       crm_automations;
begin
  if v_key is null or p_wa_id is null then return jsonb_build_object('novo', false); end if;

  insert into crm_chats (phone, phone_key, customer_id)
  values (regexp_replace(p_phone, '\D', '', 'g'), v_key,
          (select id from customers where crm_phone_key(phone) = v_key
            order by created_at desc limit 1))
  on conflict (phone_key) do nothing;
  select * into v_chat from crm_chats where phone_key = v_key for update;

  if exists (select 1 from crm_messages where wa_id = p_wa_id) then
    return jsonb_build_object('novo', false, 'chat_id', v_chat.id);
  end if;

  if p_from_me then
    -- eco do que o proprio sistema acabou de mandar: so anota o codigo
    update crm_messages set wa_id = p_wa_id
     where id = (select id from crm_messages
                  where chat_id = v_chat.id and from_me and wa_id is null
                    and status in ('sending', 'sent') and kind = p_kind
                    and coalesce(body, '') = coalesce(p_body, '')
                    and created_at > now() - interval '3 minutes'
                  order by id limit 1);
    if found then return jsonb_build_object('novo', false, 'chat_id', v_chat.id); end if;
  end if;

  v_first := not p_from_me
    and not exists (select 1 from crm_messages where chat_id = v_chat.id and not from_me);

  insert into crm_messages (chat_id, wa_id, from_me, author, kind, body, file_name, status, created_at)
  values (v_chat.id, p_wa_id, p_from_me, case when p_from_me then 'phone' else 'customer' end,
          p_kind, p_body, p_file, case when p_from_me then 'sent' else 'received' end,
          least(p_at, now()))
  returning id into v_msg;

  update crm_chats set
    name         = case when p_from_me then name else coalesce(name, nullif(btrim(p_name), '')) end,
    last_text    = case when p_at >= coalesce(last_at, '-infinity')
                        then left(coalesce(nullif(p_body, ''), '[' || p_kind || ']'), 160) else last_text end,
    last_from_me = case when p_at >= coalesce(last_at, '-infinity') then p_from_me else last_from_me end,
    last_at      = greatest(last_at, least(p_at, now())),
    last_in_at   = case when p_from_me then last_in_at else greatest(last_in_at, least(p_at, now())) end,
    unread       = case when p_from_me then 0 else unread + 1 end,
    status       = 'open',
    -- alguem respondeu pelo celular: o robo sai da conversa
    needs_human   = case when p_from_me then false else needs_human end,
    bot_off_until = case when p_from_me and not v_old
                         then greatest(bot_off_until, now() + make_interval(hours => p_pause_hours))
                         else bot_off_until end
  where id = v_chat.id;

  if p_from_me then return jsonb_build_object('novo', false, 'chat_id', v_chat.id); end if;

  update crm_jobs set status = 'cancelled'
   where chat_id = v_chat.id and status = 'pending' and stop_on_reply;

  if not v_old and not exists (
    select 1 from crm_deals d join crm_stages s on s.id = d.stage_id
     where s.kind = 'open' and (d.chat_id = v_chat.id
        or (v_chat.customer_id is not null and d.customer_id = v_chat.customer_id))
  ) then
    select id into v_stage from crm_stages where kind = 'open' order by position limit 1;
    if v_stage is not null then
      insert into crm_deals (chat_id, customer_id, stage_id)
      values (v_chat.id, v_chat.customer_id, v_stage);
    end if;
  end if;

  if not v_old then
    for a in select * from crm_automations where active and trigger in ('first_message', 'keyword') loop
      if a.trigger = 'first_message' and v_first then
        perform crm_enqueue(a, v_chat.id, null, a.id || ':' || v_chat.id);
      elsif a.trigger = 'keyword' and exists (
        select 1 from jsonb_array_elements_text(coalesce(a.config->'palavras', '[]'::jsonb)) w
         where crm_norm(w) <> ''
           and ' ' || regexp_replace(crm_norm(p_body), '[^a-z0-9]+', ' ', 'g') || ' '
               like '% ' || btrim(regexp_replace(crm_norm(w), '[^a-z0-9]+', ' ', 'g')) || ' %'
      ) then
        perform crm_enqueue(a, v_chat.id, null, a.id || ':' || v_msg);
      end if;
    end loop;
  end if;

  return jsonb_build_object('novo', true, 'antiga', v_old, 'chat_id', v_chat.id, 'message_id', v_msg);
end $$;
revoke all on function crm_receive(text, text, text, boolean, text, text, text, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function crm_receive(text, text, text, boolean, text, text, text, timestamptz, integer)
  to service_role;

-- registra o que o sistema vai mandar, antes de mandar
create or replace function crm_sending(
  p_chat uuid, p_author text, p_user uuid, p_kind text, p_body text,
  p_media text, p_file text, p_pause_hours integer default 12
) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  insert into crm_messages (chat_id, from_me, author, sent_by, kind, body, media_path, file_name, status)
  values (p_chat, true, p_author, p_user, p_kind, p_body, p_media, p_file, 'sending')
  returning id into v_id;
  update crm_chats set
    last_text = left(coalesce(nullif(p_body, ''), '[' || p_kind || ']'), 160),
    last_at = now(), last_from_me = true, status = 'open',
    unread = case when p_author = 'person' then 0 else unread end,
    needs_human = case when p_author = 'person' then false else needs_human end,
    bot_off_until = case when p_author = 'person'
                         then greatest(bot_off_until, now() + make_interval(hours => p_pause_hours))
                         else bot_off_until end
  where id = p_chat;
  return v_id;
end $$;
revoke all on function crm_sending(uuid, text, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function crm_sending(uuid, text, uuid, text, text, text, text, integer)
  to service_role;

-- entregue/lido so anda para a frente
create or replace function crm_message_status(p_wa_id text, p_status text) returns void
language sql security definer set search_path = public as $$
  update crm_messages set status = p_status
   where wa_id = p_wa_id and from_me and status <> 'failed'
     and array_position(array['sending', 'sent', 'delivered', 'read'], p_status)
       > array_position(array['sending', 'sent', 'delivered', 'read'], status);
$$;
revoke all on function crm_message_status(text, text) from public, anon, authenticated;
grant execute on function crm_message_status(text, text) to service_role;

-- ---------------------------------------------------------------- pipeline
create or replace function crm_deal_moved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then new.moved_at := now(); end if;
  return new;
end $$;
drop trigger if exists crm_deal_moved on crm_deals;
create trigger crm_deal_moved before insert or update on crm_deals
  for each row execute function crm_deal_moved();

create or replace function crm_deal_stage_auto() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a      crm_automations;
  v_chat uuid;
begin
  if tg_op = 'UPDATE' and new.stage_id is not distinct from old.stage_id then return null; end if;
  -- movido por uma automacao: nao dispara outra, senao vira laco
  if current_setting('crm.auto', true) = '1' then return null; end if;
  for a in select * from crm_automations
            where active and trigger = 'stage_enter' and config->>'stage_id' = new.stage_id::text loop
    v_chat := coalesce(v_chat, new.chat_id, crm_chat_of_customer(new.customer_id));
    if v_chat is null then return null; end if;
    perform crm_enqueue(a, v_chat, null, a.id || ':' || new.id || ':' || extract(epoch from new.moved_at));
  end loop;
  return null;
end $$;
drop trigger if exists crm_deal_stage_auto on crm_deals;
create trigger crm_deal_stage_auto after insert or update on crm_deals
  for each row execute function crm_deal_stage_auto();

-- robo e automacao movem o card aberto da conversa por aqui
create or replace function crm_move_chat(p_chat uuid, p_stage uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  perform set_config('crm.auto', '1', true);
  update crm_deals set stage_id = p_stage
   where id = (select d.id from crm_deals d join crm_stages s on s.id = d.stage_id
                where d.chat_id = p_chat and s.kind = 'open'
                order by d.created_at desc limit 1)
     and exists (select 1 from crm_stages where id = p_stage);
  v_ok := found;
  perform set_config('crm.auto', '', true);
  return v_ok;
end $$;
revoke all on function crm_move_chat(uuid, uuid) from public, anon, authenticated;
grant execute on function crm_move_chat(uuid, uuid) to service_role;

-- pedido: fecha o card do cliente e dispara os avisos de entrega.
-- Qualquer falha aqui vai para o log e NUNCA impede a venda.
create or replace function crm_on_sale() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  a      crm_automations;
  v_chat uuid;
begin
  if new.customer_id is null then return null; end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  begin
    if tg_op = 'INSERT' then
      update crm_deals set sale_id = new.id, value = new.total,
             stage_id = (select id from crm_stages where kind = 'won')
       where id = (select d.id from crm_deals d
                     join crm_stages s on s.id = d.stage_id and s.kind = 'open'
                     left join crm_chats c on c.id = d.chat_id
                    where d.customer_id = new.customer_id or c.customer_id = new.customer_id
                    order by d.created_at desc limit 1);
    elsif new.status = 'cancelled' then
      update crm_deals set stage_id = (select id from crm_stages where kind = 'lost')
       where sale_id = new.id;
    end if;

    -- venda de balcao nao recebe aviso de entrega
    if new.route_id is not null or nullif(btrim(new.delivery_address), '') is not null then
      for a in select * from crm_automations
                where active and trigger = 'order_status' and config->>'status' = new.status::text loop
        v_chat := coalesce(v_chat, crm_chat_of_customer(new.customer_id));
        exit when v_chat is null;
        perform crm_enqueue(a, v_chat, jsonb_build_object(
          'pedido', new.sale_number, 'total', new.total,
          'rastreio', coalesce(new.tracking_code, '')),
          a.id || ':' || new.id || ':' || new.status);
      end loop;
    end if;
  exception when others then
    perform error_log_write('servidor', 'erro', '/pipeline', 'Pedido na pipeline', sqlerrm,
                            null, 1, null, '{}'::jsonb);
  end;
  return null;
end $$;
drop trigger if exists crm_on_sale on sales;
create trigger crm_on_sale after insert or update of status on sales
  for each row execute function crm_on_sale();

-- ---------------------------------------------------------------- relogio
create or replace function crm_claim_jobs(p_limit integer default 10) returns setof crm_jobs
language sql security definer set search_path = public as $$
  update crm_jobs set status = 'running', locked_at = now()
   where id in (select id from crm_jobs where status = 'pending' and run_at <= now()
                 order by run_at limit p_limit for update skip locked)
  returning *;
$$;
revoke all on function crm_claim_jobs(integer) from public, anon, authenticated;
grant execute on function crm_claim_jobs(integer) to service_role;

create or replace function crm_tick() returns void
language plpgsql security definer set search_path = public as $$
declare
  a      crm_automations;
  c      record;
  v_h    numeric;
  v_hour integer := extract(hour from now() at time zone 'America/Recife');
begin
  -- parou no meio: nao repete, para o cliente nao receber duas vezes
  update crm_jobs set status = 'failed', error = 'Interrompida no meio do envio'
   where status = 'running' and locked_at < now() - interval '10 minutes';
  delete from crm_jobs where status <> 'pending' and created_at < now() - interval '60 days';

  -- cliente parou de responder: so em horario comercial, uma vez por silencio
  if v_hour between 8 and 19 then
    for a in select * from crm_automations where active and trigger = 'no_reply' loop
      v_h := case when a.config->>'horas' ~ '^[0-9]{1,3}$' then (a.config->>'horas')::numeric end;
      continue when coalesce(v_h, 0) < 1;
      for c in select ch.id, ch.last_in_at from crm_chats ch
                where ch.status = 'open' and ch.last_from_me and ch.last_in_at is not null
                  and ch.last_at < now() - make_interval(hours => v_h::int)
                  and ch.last_at > now() - make_interval(hours => v_h::int + 24)
                  and exists (select 1 from crm_deals d join crm_stages s on s.id = d.stage_id
                               where d.chat_id = ch.id and s.kind = 'open') loop
        perform crm_enqueue(a, c.id, null, a.id || ':' || c.id || ':' || extract(epoch from c.last_in_at));
      end loop;
    end loop;
  end if;

  if exists (select 1 from crm_jobs where status = 'pending' and run_at <= now()) then
    execute $q$
      select net.http_post(url := s.functions_url || '/crm',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-crm-secret', s.webhook_secret),
        body := '{"event":"tick"}'::jsonb, timeout_milliseconds := 5000)
      from public.crm_settings s where s.id = 'evolution' $q$;
  end if;
end $$;
revoke all on function crm_tick() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    execute $q$ select cron.schedule('crm-tick', '* * * * *', 'select public.crm_tick()') $q$;
  end if;
end $$;

-- ---------------------------------------------------------------- chave da IA
create or replace function save_crm_ai_key(p_key text) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not current_has_role('admin') then raise exception 'Apenas administradores'; end if;
  update crm_settings set ai_api_key = nullif(btrim(p_key), ''), updated_at = now(), updated_by = auth.uid()
   where id = 'evolution';
  return crm_ai_key_tail();
end $$;
create or replace function crm_ai_key_tail() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not current_has_role('admin') then raise exception 'Apenas administradores'; end if;
  return (select right(ai_api_key, 4) from crm_settings where id = 'evolution');
end $$;
revoke all on function save_crm_ai_key(text) from public, anon;
revoke all on function crm_ai_key_tail() from public, anon;
grant execute on function save_crm_ai_key(text) to authenticated;
grant execute on function crm_ai_key_tail() to authenticated;

-- ---------------------------------------------------------------- exemplos, desligados
insert into crm_automations (name, trigger, config, actions)
select * from (values
  ('Pedido saiu para entrega', 'order_status', '{"status":"on_route"}'::jsonb,
   jsonb_build_array(jsonb_build_object('tipo', 'mensagem', 'texto',
     U&'Oi, {{cliente}}! Seu pedido #{{pedido}} da Vieira Perfumes saiu para entrega. \+01F6F5'))),
  ('Pedido entregue', 'order_status', '{"status":"delivered"}'::jsonb,
   jsonb_build_array(jsonb_build_object('tipo', 'mensagem', 'texto',
     U&'{{cliente}}, seu pedido #{{pedido}} foi entregue. Obrigado por comprar com a Vieira Perfumes!'))),
  ('Cliente parou de responder', 'no_reply', '{"horas":24}'::jsonb,
   jsonb_build_array(jsonb_build_object('tipo', 'mensagem', 'texto',
     U&'Oi, {{cliente}}! Ficou alguma d\00favida? Estou por aqui se quiser continuar.')))
) v(name, trigger, config, actions)
where not exists (select 1 from crm_automations);
