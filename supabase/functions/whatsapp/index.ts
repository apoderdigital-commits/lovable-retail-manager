// Conexao do WhatsApp da loja por QR code (Evolution API v2).
//
//   { acao: "estado" }             situacao da conexao
//   { acao: "conectar", numero? }  { qr } ou, com numero, { codigo } de 8 letras
//   { acao: "desconectar" }        sai do WhatsApp (o aparelho some da lista)
//
// Endereco, instancia e chave vem de crm_settings, tabela sem SELECT para a
// tela. A chave nunca volta na resposta. So admin chama.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.58.0";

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

/** Erro com texto que pode ir para a tela. */
class Aviso extends Error {}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método inválido" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth) return json({ error: "Não autenticado" }, 401);
  const { data: caller } = await admin.auth.getUser(auth.replace("Bearer ", ""));
  if (!caller.user) return json({ error: "Sessão inválida" }, 401);
  const { data: papeis } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", caller.user.id);
  if (!(papeis ?? []).some((r) => r.role === "admin")) {
    return json({ error: "Apenas administradores alteram integrações" }, 403);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { data: cfg, error: erroCfg } = await admin
      .from("crm_settings")
      .select(
        "evolution_api_url, evolution_instance, evolution_api_key, webhook_secret, functions_url",
      )
      .eq("id", "evolution")
      .maybeSingle();
    if (erroCfg) throw erroCfg;

    const base = (cfg?.evolution_api_url ?? "").replace(/\/+$/, "");
    const chave = cfg?.evolution_api_key ?? "";
    const instancia = cfg?.evolution_instance ?? "";
    if (!base || !chave || !instancia) {
      if (body.acao === "estado") return json({ configurado: false });
      throw new Aviso("Preencha o servidor do WhatsApp antes de conectar.");
    }
    const nome = encodeURIComponent(instancia);

    const evo = async (metodo: string, caminho: string, corpo?: unknown) => {
      let r: Response;
      try {
        r = await fetch(`${base}${caminho}`, {
          method: metodo,
          headers: { apikey: chave, "Content-Type": "application/json" },
          body: corpo ? JSON.stringify(corpo) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new Aviso("O servidor do WhatsApp não respondeu.");
      }
      if (r.status === 401 || r.status === 403) {
        throw new Aviso("O servidor do WhatsApp recusou a chave da API.");
      }
      return { ok: r.ok, status: r.status, dados: await r.json().catch(() => null) };
    };

    const buscar = async () => {
      const r = await evo("GET", `/instance/fetchInstances?instanceName=${nome}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Aviso("O servidor do WhatsApp respondeu com erro.");
      const lista = Array.isArray(r.dados) ? r.dados : [];
      return lista.find((i) => i?.name === instancia) ?? null;
    };

    if (body.acao === "estado") {
      const i = await buscar();
      return json({
        configurado: true,
        conectado: i?.connectionStatus === "open",
        numero: String(i?.ownerJid ?? "").replace(/@.*$/, "") || null,
        nome: i?.profileName ?? null,
      });
    }

    if (body.acao === "conectar") {
      const numero = String(body.numero ?? "").replace(/\D/g, "");
      if (numero && !/^55\d{10,11}$/.test(numero)) {
        throw new Aviso("Informe o número com DDD, por exemplo 81999998888.");
      }
      const atual = await buscar();
      if (atual?.connectionStatus === "open") return json({ conectado: true });
      if (!atual) {
        const criada = await evo("POST", "/instance/create", {
          instanceName: instancia,
          integration: "WHATSAPP-BAILEYS",
          qrcode: false,
          groupsIgnore: true,
        });
        if (!criada.ok) throw new Aviso("O servidor não conseguiu criar a conexão.");
      }
      // antes do QR: a primeira mensagem ja chega no Chat
      const gancho = await evo("POST", `/webhook/set/${nome}`, {
        webhook: {
          enabled: true,
          url: `${cfg?.functions_url}/crm`,
          headers: { "x-crm-secret": cfg?.webhook_secret },
          byEvents: false,
          base64: false,
          events: ["MESSAGES_UPSERT", "MESSAGES_UPDATE"],
        },
      });
      if (!gancho.ok) throw new Aviso("O servidor não aceitou ligar o Chat a esta conexão.");
      const r = await evo("GET", `/instance/connect/${nome}${numero ? `?number=${numero}` : ""}`);
      const qr = r.dados?.base64 ?? null;
      const codigo =
        numero && r.dados?.pairingCode && r.dados.pairingCode !== "null"
          ? r.dados.pairingCode
          : null;
      if (!r.ok || (!qr && !codigo)) {
        throw new Aviso("O QR code ainda não ficou pronto. Tente de novo em alguns segundos.");
      }
      return json({ conectado: false, qr, codigo });
    }

    if (body.acao === "desconectar") {
      const r = await evo("DELETE", `/instance/logout/${nome}`);
      // 400/404 = ja estava desconectado: o resultado e o mesmo
      if (!r.ok && r.status !== 400 && r.status !== 404) {
        throw new Aviso("Não foi possível desconectar. Tente de novo.");
      }
      return json({ conectado: false });
    }

    return json({ error: "Ação desconhecida" }, 400);
  } catch (e) {
    if (e instanceof Aviso) return json({ error: e.message }, 400);
    const motivo = e instanceof Error ? e.message : "erro";
    console.error("whatsapp", motivo);
    await admin.rpc("log_server_error", {
      p_tela: "/integracoes",
      p_acao: "Conexão do WhatsApp",
      p_detalhe: motivo,
    });
    return json({ error: "Não foi possível concluir. Tente de novo." }, 500);
  }
});
