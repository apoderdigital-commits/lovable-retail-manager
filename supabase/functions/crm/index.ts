// CRM: mensagens do WhatsApp, robô e automações.
//
// Com o segredo interno (Evolution e relógio do banco):
//   messages.upsert / messages.update   o que chegou e o que foi entregue/lido
//   tick                                roda as automações que estão na hora
// Com a sessão de alguém da equipe:
//   { acao: "estado" }                                  { conectado, robo }
//   { acao: "enviar", chat_id, texto, midia? }          manda pela conversa
//   { acao: "testar_ia", conversa }                     só admin, não envia
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.58.0";
import { responder, rodarFila, type Chatbot } from "./bot.ts";
import {
  Aviso,
  conectado,
  enviar,
  guardarMidia,
  lerMensagem,
  STATUS,
  type Ctx,
  type Midia,
  type Qualquer,
} from "./evolution.ts";
import { perguntar } from "./ia.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });

/** Segue trabalhando depois de responder: a Evolution não espera o robô. */
function depois(ctx: Ctx, acao: string, p: Promise<unknown>) {
  const t = p.catch(async (e) => {
    const motivo = e instanceof Error ? e.message : String(e?.message ?? "erro");
    console.error("crm", acao, motivo);
    await ctx.admin.rpc("log_server_error", { p_tela: "/chat", p_acao: acao, p_detalhe: motivo });
  });
  (globalThis as Qualquer).EdgeRuntime?.waitUntil?.(t);
}

async function aviso(ctx: Ctx, cfg: Chatbot, body: Qualquer) {
  const itens = [body.data ?? []].flat();
  if (body.event === "tick") {
    depois(ctx, "Rodar automações", rodarFila(ctx));
  } else if (body.event === "messages.update") {
    for (const d of itens) {
      const s = STATUS[String(d?.status ?? "")];
      const id = d?.keyId ?? d?.key?.id;
      if (s && id) await ctx.admin.rpc("crm_message_status", { p_wa_id: String(id), p_status: s });
    }
  } else if (body.event === "messages.upsert") {
    for (const d of itens) {
      const m = lerMensagem(d);
      if (!m) continue;
      const { data: r, error } = await ctx.admin.rpc("crm_receive", {
        p_phone: m.telefone,
        p_name: m.nome,
        p_wa_id: m.waId,
        p_from_me: m.fromMe,
        p_kind: m.tipo,
        p_body: m.texto,
        p_file: m.arquivo,
        p_at: m.em.toISOString(),
        p_pause_hours: ctx.pausaHoras,
      });
      // erro aqui devolve 500 e a Evolution tenta de novo; repetida não duplica
      if (error) throw error;
      if (!r?.novo) continue;
      depois(ctx, "Guardar arquivo recebido", guardarMidia(ctx, m, r.message_id, r.chat_id));
      if (r.antiga) continue;
      depois(ctx, "Rodar automações", rodarFila(ctx));
      depois(ctx, "Chatbot", responder(ctx, cfg, r.chat_id, r.message_id));
    }
  }
  return json({ ok: true });
}

async function lerMidia(ctx: Ctx, usuario: string, m: Qualquer): Promise<Midia> {
  const path = String(m?.path ?? "");
  // só o que a própria pessoa acabou de subir
  if (!path.startsWith(`envio/${usuario}/`) || path.includes("..")) {
    throw new Aviso("Arquivo inválido.");
  }
  const { data, error } = await ctx.admin.storage.from("crm-media").download(path);
  if (error || !data) throw new Aviso("O arquivo não foi encontrado. Anexe de novo.");
  const bytes = new Uint8Array(await data.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 32_768) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  }
  const mime = data.type || "application/octet-stream";
  const tipo = /^image\/(jpeg|png|webp)$/.test(mime)
    ? "image"
    : mime === "video/mp4"
      ? "video"
      : "document";
  return { path, tipo, mime, nome: String(m?.nome ?? "arquivo").slice(0, 120), base64: btoa(bin) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  try {
    const segredo = req.headers.get("x-crm-secret");
    let usuario = "";
    let ehAdmin = false;
    if (!segredo) {
      const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
      const { data: quem } = await admin.auth.getUser(token);
      if (!quem.user) return json({ error: "Sessão inválida" }, 401);
      usuario = quem.user.id;
      const { data: papeis } = await admin.from("user_roles").select("role").eq("user_id", usuario);
      const lista = (papeis ?? []).map((p: { role: string }) => p.role);
      ehAdmin = lista.includes("admin");
      if (!lista.some((p: string) => ["admin", "vendedor", "attendant", "stockist"].includes(p))) {
        return json({ error: "Sem permissão" }, 403);
      }
    }

    const [{ data: s, error }, { data: b }] = await Promise.all([
      admin
        .from("crm_settings")
        .select("evolution_api_url, evolution_instance, evolution_api_key, webhook_secret")
        .eq("id", "evolution")
        .maybeSingle(),
      admin.from("crm_bot").select("config").eq("id", "chatbot").maybeSingle(),
    ]);
    if (error) throw error;
    const cfg = (b?.config ?? {}) as Chatbot;
    const ctx: Ctx = {
      admin,
      base: (s?.evolution_api_url ?? "").replace(/\/+$/, ""),
      chave: s?.evolution_api_key ?? "",
      instancia: s?.evolution_instance ?? "",
      pausaHoras: Math.min(168, Math.max(1, Number(cfg.pausa_horas) || 12)),
    };

    if (segredo) {
      if (!s?.webhook_secret || segredo !== s.webhook_secret) {
        return json({ error: "Não autorizado" }, 401);
      }
      return await aviso(ctx, cfg, await req.json());
    }

    const body = await req.json().catch(() => ({}));
    if (body.acao === "estado") {
      return json({
        conectado: await conectado(ctx).catch(() => false),
        robo: !!cfg.modo && cfg.modo !== "desligado",
      });
    }
    if (body.acao === "enviar") {
      const texto = String(body.texto ?? "")
        .trim()
        .slice(0, 4000);
      if (!texto && !body.midia) throw new Aviso("Escreva a mensagem.");
      const { data: chat } = await admin
        .from("crm_chats")
        .select("id, phone")
        .eq("id", String(body.chat_id ?? ""))
        .maybeSingle();
      if (!chat) throw new Aviso("Conversa não encontrada.");
      const midia = body.midia ? await lerMidia(ctx, usuario, body.midia) : undefined;
      await enviar(ctx, chat, "person", texto, { usuario, midia });
      return json({ ok: true });
    }
    if (body.acao === "testar_ia") {
      if (!ehAdmin) return json({ error: "Apenas administradores" }, 403);
      const conversa = (Array.isArray(body.conversa) ? body.conversa : [])
        .slice(-20)
        .map((m: Qualquer) => ({
          role: m?.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: String(m?.content ?? "").slice(0, 2000) || "-",
        }));
      if (conversa[0]?.role !== "user") throw new Aviso("Escreva uma mensagem.");
      try {
        return json(await perguntar(ctx, null, conversa));
      } catch (e) {
        if (e instanceof Aviso) throw e;
        const st = (e as { status?: number }).status;
        const t = e instanceof Error ? e.message : "";
        if (st === 401) throw new Aviso("A chave da IA foi recusada. Confira e salve de novo.");
        if (/credit balance/i.test(t)) throw new Aviso("A conta da IA está sem crédito.");
        throw e;
      }
    }
    return json({ error: "Ação desconhecida" }, 400);
  } catch (e) {
    if (e instanceof Aviso) return json({ error: e.message }, 400);
    const motivo = e instanceof Error ? e.message : String((e as Qualquer)?.message ?? "erro");
    console.error("crm", motivo);
    await admin.rpc("log_server_error", {
      p_tela: "/chat",
      p_acao: "Servidor do CRM",
      p_detalhe: motivo.replace(/sk-ant-\S+/g, "[chave]"),
    });
    return json({ error: "Não foi possível concluir. Tente de novo." }, 500);
  }
});
