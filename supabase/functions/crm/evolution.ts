// Conversa com a Evolution API: ler o que chega, mandar e baixar arquivo.

/** Erro com texto que pode ir para a tela. */
export class Aviso extends Error {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Qualquer = any;
export type Tipo = "text" | "image" | "audio" | "video" | "document" | "sticker" | "other";
export type Recebida = {
  waId: string;
  telefone: string;
  nome: string | null;
  fromMe: boolean;
  tipo: Tipo;
  texto: string | null;
  arquivo: string | null;
  em: Date;
};
export type Chat = {
  id: string;
  phone: string;
  name: string | null;
  customer_id: string | null;
  bot_off_until: string | null;
  bot_state: string | null;
  bot_misses: number;
};
export type Ctx = {
  admin: Qualquer;
  base: string;
  chave: string;
  instancia: string;
  pausaHoras: number;
};

const PRE = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "documentWithCaptionMessage",
];

/** null = não é mensagem de conversa (grupo, status, reação, aviso interno). */
export function lerMensagem(d: Qualquer): Recebida | null {
  const k = d?.key ?? {};
  // número oculto (@lid) vem com o telefone de verdade no campo ao lado
  const jid = [k.remoteJid, k.remoteJidAlt, k.senderPn]
    .map((j) => String(j ?? ""))
    .find((j) => j.endsWith("@s.whatsapp.net"));
  if (!jid || !k.id || /@(g\.us|broadcast|newsletter)$/.test(String(k.remoteJid ?? "")))
    return null;

  let m = d.message ?? {};
  for (let i = 0; i < 4; i++) {
    const dentro = PRE.map((p) => m?.[p]?.message).find(Boolean);
    if (!dentro) break;
    m = dentro;
  }
  if (m.reactionMessage || m.protocolMessage || m.pollUpdateMessage || m.editedMessage) return null;

  let tipo: Tipo = "text";
  let arquivo: string | null = null;
  let texto: string | null =
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.buttonsResponseMessage?.selectedDisplayText ??
    m.templateButtonReplyMessage?.selectedDisplayText ??
    m.listResponseMessage?.title ??
    null;
  if (texto === null) {
    if (m.imageMessage) [tipo, texto] = ["image", m.imageMessage.caption ?? null];
    else if (m.videoMessage) [tipo, texto] = ["video", m.videoMessage.caption ?? null];
    else if (m.audioMessage) tipo = "audio";
    else if (m.stickerMessage) tipo = "sticker";
    else if (m.documentMessage) {
      tipo = "document";
      texto = m.documentMessage.caption ?? null;
      arquivo = String(m.documentMessage.fileName ?? "arquivo").slice(0, 120);
    } else if (m.locationMessage) {
      const { degreesLatitude: lat, degreesLongitude: lng } = m.locationMessage;
      texto = `Localização: https://maps.google.com/?q=${Number(lat)},${Number(lng)}`;
    } else if (m.contactMessage) texto = `Contato: ${m.contactMessage.displayName ?? ""}`;
    else tipo = "other";
  }
  const seg = Number(d.messageTimestamp?.low ?? d.messageTimestamp);
  return {
    waId: String(k.id),
    telefone: jid.replace(/[:@].*$/, ""),
    nome: d.pushName ? String(d.pushName).slice(0, 80) : null,
    fromMe: !!k.fromMe,
    tipo,
    texto: texto === null ? null : String(texto).slice(0, 8000),
    arquivo,
    em: seg > 0 ? new Date(seg * 1000) : new Date(),
  };
}

export const STATUS: Record<string, string> = {
  SERVER_ACK: "sent",
  DELIVERY_ACK: "delivered",
  READ: "read",
  PLAYED: "read",
};

export async function evo(ctx: Ctx, metodo: string, caminho: string, corpo?: unknown) {
  if (!ctx.base || !ctx.chave || !ctx.instancia) {
    throw new Aviso("O WhatsApp ainda não foi configurado em Integrações.");
  }
  let r: Response;
  try {
    r = await fetch(`${ctx.base}${caminho}/${encodeURIComponent(ctx.instancia)}`, {
      method: metodo,
      headers: { apikey: ctx.chave, "Content-Type": "application/json" },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new Aviso("O servidor do WhatsApp não respondeu.");
  }
  return { ok: r.ok, status: r.status, dados: (await r.json().catch(() => null)) as Qualquer };
}

export async function conectado(ctx: Ctx) {
  const r = await evo(ctx, "GET", "/instance/connectionState");
  return r.ok && r.dados?.instance?.state === "open";
}

function motivo(status: number, dados: Qualquer) {
  const t = JSON.stringify(dados ?? "");
  if (/"exists":false/.test(t)) return "Esse número não tem WhatsApp.";
  if (status === 404 || /Connection Closed|not connected|does not exist/i.test(t)) {
    return "O WhatsApp da loja está desconectado. Conecte em Administração → Integrações.";
  }
  return "O WhatsApp não aceitou a mensagem.";
}

export type Midia = { path: string; tipo: Tipo; mime: string; nome: string; base64: string };

/** Grava na conversa e manda. Se não sair, a mensagem fica marcada como falha. */
export async function enviar(
  ctx: Ctx,
  chat: { id: string; phone: string },
  autor: "person" | "bot" | "ai" | "automation",
  texto: string,
  extra: { usuario?: string; midia?: Midia } = {},
) {
  const { midia, usuario } = extra;
  const { data: id, error } = await ctx.admin.rpc("crm_sending", {
    p_chat: chat.id,
    p_author: autor,
    p_user: usuario ?? null,
    p_kind: midia?.tipo ?? "text",
    p_body: texto || null,
    p_media: midia?.path ?? null,
    p_file: midia?.nome ?? null,
    p_pause_hours: ctx.pausaHoras,
  });
  if (error) throw error;
  const falhou = async (erro: string) => {
    await ctx.admin.from("crm_messages").update({ status: "failed", error: erro }).eq("id", id);
    throw new Aviso(erro);
  };
  let r;
  try {
    r = midia
      ? await evo(ctx, "POST", "/message/sendMedia", {
          number: chat.phone,
          mediatype: midia.tipo,
          mimetype: midia.mime,
          media: midia.base64,
          fileName: midia.nome,
          caption: texto || undefined,
        })
      : await evo(ctx, "POST", "/message/sendText", { number: chat.phone, text: texto });
  } catch (e) {
    return await falhou(e instanceof Aviso ? e.message : "O WhatsApp não respondeu.");
  }
  if (!r.ok) return await falhou(motivo(r.status, r.dados));
  const waId = r.dados?.key?.id ?? null;
  await ctx.admin
    .from("crm_messages")
    .update({ status: "sent" })
    .eq("id", id)
    .eq("status", "sending");
  // o eco pode ter anotado o código antes: nesse caso não há o que fazer
  if (waId)
    await ctx.admin.from("crm_messages").update({ wa_id: waId }).eq("id", id).is("wa_id", null);
}

/** Guarda a foto/áudio/arquivo recebido; o WhatsApp apaga o dele depois. */
export async function guardarMidia(ctx: Ctx, m: Recebida, mensagem: number, chat: string) {
  if (!["image", "audio", "video", "document", "sticker"].includes(m.tipo)) return;
  const r = await evo(ctx, "POST", "/chat/getBase64FromMediaMessage", {
    message: { key: { id: m.waId } },
    convertToMp4: false,
  });
  const b64 = String(r.dados?.base64 ?? "").replace(/^data:[^,]*,/, "");
  if (!r.ok || !b64) throw new Error(`Arquivo recebido não baixou (${r.status})`);
  if (b64.length > 22_000_000) return;
  const mime = String(r.dados?.mimetype ?? "application/octet-stream").split(";")[0];
  // página ou SVG de fora nunca é servido como página
  const seguro = /^(image\/(jpeg|png|webp|gif)|audio\/|video\/|application\/pdf$)/.test(mime)
    ? mime
    : "application/octet-stream";
  const path = `recebido/${chat}/${mensagem}`;
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const { error } = await ctx.admin.storage
    .from("crm-media")
    .upload(path, bytes, { contentType: seguro, upsert: true });
  if (error) throw error;
  await ctx.admin.from("crm_messages").update({ media_path: path }).eq("id", mensagem);
}
