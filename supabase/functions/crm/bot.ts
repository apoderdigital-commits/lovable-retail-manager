// Quem responde sozinho: chatbot de menu, agente de IA e automações.
import { Aviso, enviar, type Chat, type Ctx } from "./evolution.ts";
import { responderIA } from "./ia.ts";

type Opcao = {
  titulo: string;
  resposta?: string;
  acao?: "nada" | "atendente" | "ia" | "etapa";
  stage_id?: string;
};
export type Chatbot = {
  modo?: "desligado" | "menu" | "ia";
  quando?: "sempre" | "fora";
  abre?: string;
  fecha?: string;
  dias?: number[];
  saudacao?: string;
  opcoes?: Opcao[];
  nao_entendi?: string;
  pausa_horas?: number;
};
type Acao =
  | { tipo: "mensagem"; texto: string }
  | { tipo: "esperar"; minutos: number }
  | { tipo: "etapa"; stage_id: string }
  | { tipo: "atendente" }
  | { tipo: "bot"; ligado: boolean };

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** A loja está aberta agora? Recife é sempre -03:00. */
export function lojaAberta(cfg: Chatbot, agora = new Date()) {
  const r = new Date(agora.getTime() - 3 * 3600_000);
  const hm = r.toISOString().slice(11, 16);
  return (
    (cfg.dias ?? [1, 2, 3, 4, 5, 6]).includes(r.getUTCDay()) &&
    hm >= (cfg.abre || "08:00") &&
    hm < (cfg.fecha || "18:00")
  );
}

export function acharOpcao(opcoes: Opcao[], texto: string) {
  const t = norm(texto);
  const n = /^(?:opcao |numero )?(\d{1,2})$/.exec(t)?.[1];
  if (n) return opcoes[Number(n) - 1] ?? null;
  if (!t) return null;
  return (
    opcoes.find((o) => norm(o.titulo) === t) ??
    (t.length >= 4 ? opcoes.find((o) => ` ${norm(o.titulo)} `.includes(` ${t} `)) : null) ??
    null
  );
}

const menu = (cfg: Chatbot) =>
  (cfg.opcoes ?? []).map((o, i) => `*${i + 1}* - ${o.titulo}`).join("\n");

export const preencher = (t: string, vars: Record<string, unknown>) =>
  t
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => String(vars[k.toLowerCase()] ?? ""))
    .replace(/ +([,!?.])/g, "$1")
    .trim();

export async function nomeDe(ctx: Ctx, chat: Chat) {
  let nome = chat.name ?? "";
  if (chat.customer_id) {
    const { data } = await ctx.admin
      .from("customers")
      .select("name")
      .eq("id", chat.customer_id)
      .maybeSingle();
    nome = data?.name || nome;
  }
  // primeiro nome; apelido só com símbolo ou número não serve de nome
  const p = nome.trim().split(/\s+/)[0] ?? "";
  return /\p{L}{2}/u.test(p) ? p : "";
}

export const chamarAtendente = (ctx: Ctx, chat: Chat) =>
  ctx.admin
    .from("crm_chats")
    .update({
      needs_human: true,
      bot_state: null,
      bot_misses: 0,
      bot_off_until: new Date(Date.now() + 24 * 3600_000).toISOString(),
    })
    .eq("id", chat.id);

/** Responde a última mensagem do cliente, se o robô estiver ligado para ela. */
export async function responder(ctx: Ctx, cfg: Chatbot, chatId: string, mensagemId: number) {
  if (!cfg.modo || cfg.modo === "desligado") return;
  if (cfg.quando === "fora" && lojaAberta(cfg)) return;
  // cliente costuma escrever em pedaços: espera e responde só à última
  await new Promise((r) => setTimeout(r, 6000));

  const { data: chat } = await ctx.admin.from("crm_chats").select("*").eq("id", chatId).single();
  if (!chat || (chat.bot_off_until && new Date(chat.bot_off_until) > new Date())) return;
  const { data: ultimas } = await ctx.admin
    .from("crm_messages")
    .select("id, from_me, body, created_at")
    .eq("chat_id", chatId)
    .order("id", { ascending: false })
    .limit(30);
  const doCliente = (ultimas ?? []).filter((m: { from_me: boolean }) => !m.from_me);
  if (doCliente[0]?.id !== mensagemId) return;

  // depois de um dia parada, a conversa recomeça do menu
  const anterior = doCliente[1]?.created_at;
  const parada = !anterior || Date.now() - new Date(anterior).getTime() > 24 * 3600_000;
  const estado = parada ? null : chat.bot_state;
  const mudar = (campos: Record<string, unknown>) =>
    ctx.admin.from("crm_chats").update(campos).eq("id", chat.id);

  if (cfg.modo === "ia" || estado === "ia") {
    await responderIA(ctx, chat);
    return;
  }

  const opcoes = cfg.opcoes ?? [];
  if (estado !== "menu") {
    const oi = preencher(cfg.saudacao || "Oi, {{cliente}}! Como posso ajudar?", {
      cliente: await nomeDe(ctx, chat),
    });
    await enviar(ctx, chat, "bot", [oi, menu(cfg)].filter(Boolean).join("\n\n"));
    await mudar({ bot_state: "menu", bot_misses: 0 });
    return;
  }

  const o = acharOpcao(opcoes, doCliente[0].body ?? "");
  if (!o) {
    if (chat.bot_misses >= 1) {
      await enviar(ctx, chat, "bot", "Vou chamar uma pessoa da equipe para te ajudar.");
      await chamarAtendente(ctx, chat);
      return;
    }
    const nao = cfg.nao_entendi || "Não entendi. Responda com o número de uma das opções:";
    await enviar(ctx, chat, "bot", `${nao}\n\n${menu(cfg)}`);
    await mudar({ bot_misses: 1 });
    return;
  }
  if (o.resposta?.trim()) {
    await enviar(ctx, chat, "bot", preencher(o.resposta, { cliente: await nomeDe(ctx, chat) }));
  }
  if (o.acao === "atendente") await chamarAtendente(ctx, chat);
  else if (o.acao === "ia") {
    await mudar({ bot_state: "ia", bot_misses: 0 });
    // sem resposta pronta na opção, o agente já começa a conversa
    if (!o.resposta?.trim()) await responderIA(ctx, chat);
  } else {
    if (o.acao === "etapa" && o.stage_id) {
      await ctx.admin.rpc("crm_move_chat", { p_chat: chat.id, p_stage: o.stage_id });
    }
    await mudar({ bot_misses: 0 });
  }
}

/** Executa o que está na hora. Cada passo é salvo antes do próximo. */
export async function rodarFila(ctx: Ctx) {
  const { data: jobs, error } = await ctx.admin.rpc("crm_claim_jobs", { p_limit: 10 });
  if (error) throw error;
  for (const job of jobs ?? []) {
    const salvar = (c: Record<string, unknown>) =>
      ctx.admin.from("crm_jobs").update(c).eq("id", job.id);
    try {
      const { data: chat } = await ctx.admin
        .from("crm_chats")
        .select("*")
        .eq("id", job.chat_id)
        .single();
      const acoes = [...(job.actions as Acao[])];
      let espera = 0;
      while (acoes.length && !espera) {
        const a = acoes.shift()!;
        // tira o passo da fila antes de fazer: queda no meio não repete envio
        await salvar({ actions: acoes });
        if (a.tipo === "mensagem" && a.texto?.trim()) {
          const vars = { ...job.vars, cliente: await nomeDe(ctx, chat) };
          if (vars.total !== undefined) {
            vars.total = Number(vars.total).toLocaleString("pt-BR", {
              style: "currency",
              currency: "BRL",
            });
          }
          await enviar(ctx, chat, "automation", preencher(a.texto, vars));
          await new Promise((r) => setTimeout(r, 1500));
        } else if (a.tipo === "esperar") {
          espera = Math.min(43_200, Math.max(1, Number(a.minutos) || 1));
        } else if (a.tipo === "etapa" && a.stage_id) {
          await ctx.admin.rpc("crm_move_chat", { p_chat: chat.id, p_stage: a.stage_id });
        } else if (a.tipo === "atendente") {
          await chamarAtendente(ctx, chat);
        } else if (a.tipo === "bot") {
          await ctx.admin
            .from("crm_chats")
            .update({ bot_off_until: a.ligado ? null : "2999-01-01T00:00:00Z" })
            .eq("id", chat.id);
        }
      }
      await salvar(
        espera
          ? { status: "pending", run_at: new Date(Date.now() + espera * 60_000).toISOString() }
          : { status: "done" },
      );
    } catch (e) {
      const texto = e instanceof Error ? e.message : "erro";
      await salvar({ status: "failed", error: texto });
      await ctx.admin.rpc("log_server_error", {
        p_tela: "/automacoes",
        p_acao: "Automação não enviou",
        p_detalhe: e instanceof Aviso ? e.message : texto,
      });
    }
  }
}
