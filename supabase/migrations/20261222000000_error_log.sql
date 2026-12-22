-- Log de erros do sistema (Administracao > Log de erros, so admin ve).
--
-- tipo: 'erro' (falhou), 'lento' (passou do tempo) ou 'bloqueio' (uma regra
-- do sistema recusou a acao e avisou a pessoa).
-- origem: 'tela' (navegador de quem usa) ou 'servidor' (edge functions).
-- O mesmo problema da mesma pessoa vira UMA linha por 10 minutos, com a
-- contagem em "vezes". Nunca guarda conteudo: so acao, erro, tela e tempo.
-- O que passou de 30 dias sai sozinho quando entra linha nova.
-- Pode rodar de novo.

create table if not exists error_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  origem      text not null check (origem in ('tela', 'servidor')),
  tipo        text not null check (tipo in ('erro', 'lento', 'bloqueio')),
  tela        text not null,
  acao        text not null,
  detalhe     text,
  duracao_ms  integer,
  vezes       integer not null default 1,
  user_id     uuid references auth.users(id) on delete set null,
  chave       text not null,
  extra       jsonb not null default '{}'::jsonb
);
create index if not exists error_log_last_idx  on error_log (last_at desc);
create index if not exists error_log_chave_idx on error_log (chave, last_at desc);

alter table error_log enable row level security;
drop policy if exists error_log_admin_select on error_log;
create policy error_log_admin_select on error_log for select to authenticated
  using (current_has_role('admin'));
revoke all on table error_log from public, anon, authenticated;
grant select on table error_log to authenticated;
grant all on table error_log to service_role;

-- grava ou soma; so as duas funcoes abaixo chamam
create or replace function error_log_write(
  p_origem text, p_tipo text, p_tela text, p_acao text, p_detalhe text,
  p_duracao_ms integer, p_vezes integer, p_user uuid, p_extra jsonb
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_chave text;
  v_id    bigint;
begin
  if p_tipo is null or p_tipo not in ('erro', 'lento', 'bloqueio') then return; end if;
  p_tela       := left(coalesce(nullif(btrim(p_tela), ''), 'geral'), 60);
  p_acao       := left(coalesce(nullif(btrim(p_acao), ''), 'Sem nome'), 120);
  p_detalhe    := nullif(left(btrim(coalesce(p_detalhe, '')), 600), '');
  p_vezes      := greatest(1, least(coalesce(p_vezes, 1), 1000));
  p_duracao_ms := greatest(0, least(p_duracao_ms, 3600000));

  -- numeros nao contam: "pedido 12" e "pedido 13" sao o mesmo problema
  v_chave := md5(concat_ws('|', p_origem, p_tipo, p_tela, p_acao, coalesce(p_user::text, '-'),
    coalesce(regexp_replace(left(p_detalhe, 200), '[0-9]+', '#', 'g'), '')));

  update error_log l set
      vezes      = l.vezes + p_vezes,
      last_at    = now(),
      duracao_ms = greatest(l.duracao_ms, p_duracao_ms),
      detalhe    = coalesce(p_detalhe, l.detalhe)
   where l.id = (select x.id from error_log x
                  where x.chave = v_chave and x.last_at > now() - interval '10 minutes'
                  order by x.last_at desc limit 1)
  returning l.id into v_id;

  if v_id is null then
    insert into error_log (origem, tipo, tela, acao, detalhe, duracao_ms, vezes, user_id, chave, extra)
    values (p_origem, p_tipo, p_tela, p_acao, p_detalhe, p_duracao_ms, p_vezes, p_user, v_chave,
            coalesce(p_extra, '{}'::jsonb));
    delete from error_log where last_at < now() - interval '30 days';
  end if;
end $$;
revoke all on function error_log_write(text, text, text, text, text, integer, integer, uuid, jsonb)
  from public, anon, authenticated;

-- da tela: qualquer pessoa logada com papel no sistema registra o que viu falhar
create or replace function log_client_errors(p_itens jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer := 0;
  it  jsonb;
begin
  if auth.uid() is null or p_itens is null or jsonb_typeof(p_itens) <> 'array' then return 0; end if;
  if not exists (select 1 from user_roles where user_id = auth.uid()) then return 0; end if;

  -- freio: uma aba presa num laco nao enche o log
  if (select count(*) from error_log
       where user_id = auth.uid() and origem = 'tela'
         and last_at > now() - interval '10 minutes') >= 120 then
    return 0;
  end if;

  for it in select value from jsonb_array_elements(p_itens) limit 25 loop
    if jsonb_typeof(it) <> 'object' then continue; end if;
    perform error_log_write(
      'tela', it->>'tipo', it->>'tela', it->>'acao', it->>'detalhe',
      case when (it->>'duracao_ms') ~ '^[0-9]{1,9}$' then (it->>'duracao_ms')::integer end,
      case when (it->>'vezes') ~ '^[0-9]{1,6}$' then (it->>'vezes')::integer end,
      auth.uid(),
      -- so os campos conhecidos, curtos
      jsonb_strip_nulls(jsonb_build_object(
        'aparelho', left(it->>'aparelho', 80),
        'versao',   left(it->>'versao', 60),
        'caminho',  left(it->>'caminho', 120),
        'status',   case when (it->>'status') ~ '^[0-9]{1,3}$' then (it->>'status')::integer end)));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function log_client_errors(jsonb) from public, anon;
grant execute on function log_client_errors(jsonb) to authenticated;

-- do servidor: so a chave de servico (edge functions)
create or replace function log_server_error(
  p_tela text, p_acao text, p_detalhe text, p_user uuid default null
) returns void
language sql security definer set search_path = public as $$
  select error_log_write('servidor', 'erro', p_tela, p_acao, p_detalhe, null, 1, p_user, '{}'::jsonb);
$$;
revoke all on function log_server_error(text, text, text, uuid) from public, anon, authenticated;
grant execute on function log_server_error(text, text, text, uuid) to service_role;
