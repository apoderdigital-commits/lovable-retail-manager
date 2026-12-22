// "Entrar com o Facebook" para o Meta Ads, usando o aplicativo da KP.
//
// O Facebook devolve a pessoa para a tela de Integrações, e é a tela, com
// a sessão do admin, que chama esta função. Assim nenhuma rota fica aberta:
// toda ação exige admin logado.
//
//   { acao: "estado" }                 situação da conexão atual
//   { acao: "iniciar" }                { url } da tela de login do Facebook
//   { acao: "concluir", code, state }  troca o código pelo token
//   { acao: "escolher", conta }        grava a conta de anúncios escolhida
//
// O token novo entra primeiro na linha "meta_login". Só passa para
// "meta_ads", que a sincronização lê, quando enxerga a conta de anúncios.
// Login com a conta errada não derruba a conexão que já funciona.
//
// Variáveis do servidor: META_APP_ID, META_APP_SECRET, META_REDIRECT_URI e,
// opcional, META_LOGIN_CONFIG_ID (Login do Facebook para Empresas).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.58.0";

const VERSAO = "v21.0";
const GRAPH = `https://graph.facebook.com/${VERSAO}`;
const ESCOPOS = "ads_read,business_management";
const VALIDADE_MS = 15 * 60_000;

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

const env = (nome: string) => (Deno.env.get(nome) ?? "").trim().replace(/^["']+|["']+$/g, "");
const digitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

type Conta = { id: string; nome: string };

// ── state assinado: prova que o retorno nasceu de um clique deste admin ──

const paraB64 = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const deB64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const chave = (segredo: string) =>
  crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

async function assinar(usuario: string, segredo: string) {
  const corpo = paraB64(
    new TextEncoder().encode(JSON.stringify({ u: usuario, e: Date.now() + VALIDADE_MS })),
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    await chave(segredo),
    new TextEncoder().encode(corpo),
  );
  return `${corpo}.${paraB64(new Uint8Array(sig))}`;
}

async function stateValido(state: string, usuario: string, segredo: string) {
  try {
    const [corpo, sig] = state.split(".");
    const ok = await crypto.subtle.verify(
      "HMAC",
      await chave(segredo),
      deB64(sig),
      new TextEncoder().encode(corpo),
    );
    if (!ok) return false;
    const { u, e } = JSON.parse(new TextDecoder().decode(deB64(corpo)));
    return u === usuario && Date.now() < e;
  } catch {
    return false;
  }
}

// ── Meta ──

// A URL leva token e chave: nunca deixar o erro do fetch, que a contém, sair.
async function pedir(url: string) {
  let corpo;
  try {
    corpo = await (await fetch(url, { signal: AbortSignal.timeout(20_000) })).json();
  } catch {
    throw new Aviso("A Meta não respondeu. Tente de novo em instantes.");
  }
  if (corpo?.error) throw new Aviso(corpo.error.message || "A Meta recusou o pedido.");
  return corpo;
}

const graph = (caminho: string, params: Record<string, string>) =>
  pedir(`${GRAPH}${caminho}?${new URLSearchParams(params)}`);

async function listarContas(token: string): Promise<Conta[]> {
  const contas: Conta[] = [];
  let pagina = await graph("/me/adaccounts", {
    fields: "account_id,name",
    limit: "200",
    access_token: token,
  });
  for (let i = 0; i < 15; i++) {
    for (const c of pagina.data ?? []) {
      contas.push({ id: digitos(c.account_id), nome: c.name || c.account_id });
    }
    if (!pagina.paging?.next) break;
    pagina = await pedir(pagina.paging.next);
  }
  return contas.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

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
  const usuario = caller.user?.id;
  if (!usuario) return json({ error: "Sessão inválida" }, 401);
  const { data: papeis } = await admin.from("user_roles").select("role").eq("user_id", usuario);
  if (!(papeis ?? []).some((r) => r.role === "admin")) {
    return json({ error: "Apenas administradores alteram integrações" }, 403);
  }

  const APP_ID = env("META_APP_ID");
  const APP_SECRET = env("META_APP_SECRET");
  const CONFIG_ID = env("META_LOGIN_CONFIG_ID");
  const REDIRECT = env("META_REDIRECT_URI");
  const APP_TOKEN = `${APP_ID}|${APP_SECRET}`;
  const configurado = !!(APP_ID && APP_SECRET && REDIRECT);

  const ler = async (id: string) => {
    const { data, error } = await admin
      .from("integration_settings")
      .select("ad_account_id, access_token")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data;
  };
  const gravar = async (id: string, campos: Record<string, string | null>) => {
    const { error } = await admin.from("integration_settings").upsert({
      id,
      ...campos,
      updated_at: new Date().toISOString(),
      updated_by: usuario,
    });
    if (error) throw error;
  };
  const ligar = async (conta: string, token: string) => {
    await gravar("meta_ads", { ad_account_id: `act_${conta}`, access_token: token });
    // o login já cumpriu o papel; não deixa cópia do token sobrando
    await gravar("meta_login", { ad_account_id: null, access_token: null });
  };

  try {
    const body = await req.json().catch(() => ({}));

    if (body.acao === "estado") {
      if (!configurado) return json({ configurado: false });
      const atual = await ler("meta_ads");
      if (!atual?.access_token) return json({ configurado: true, pelo_app: false });
      try {
        const { data } = await graph("/debug_token", {
          input_token: atual.access_token,
          access_token: APP_TOKEN,
        });
        const peloApp = String(data?.app_id ?? "") === APP_ID;
        return json({
          configurado: true,
          pelo_app: peloApp,
          valido: !!data?.is_valid,
          expira_em:
            peloApp && data?.expires_at ? new Date(data.expires_at * 1000).toISOString() : null,
        });
      } catch {
        // token colado de outro aplicativo não pode ser consultado pelo nosso
        return json({ configurado: true, pelo_app: false });
      }
    }

    if (!configurado) {
      return json({ error: "O aplicativo da Meta ainda não foi ligado neste servidor." }, 400);
    }

    if (body.acao === "iniciar") {
      const url = new URL(`https://www.facebook.com/${VERSAO}/dialog/oauth`);
      url.searchParams.set("client_id", APP_ID);
      url.searchParams.set("redirect_uri", REDIRECT);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("state", await assinar(usuario, APP_SECRET));
      if (CONFIG_ID) url.searchParams.set("config_id", CONFIG_ID);
      else url.searchParams.set("scope", ESCOPOS);
      return json({ url: url.toString() });
    }

    if (body.acao === "concluir") {
      if (!(await stateValido(String(body.state ?? ""), usuario, APP_SECRET))) {
        throw new Aviso("Este login demorou demais ou não começou aqui. Clique em Entrar de novo.");
      }
      const app = { client_id: APP_ID, client_secret: APP_SECRET };
      const curto = await graph("/oauth/access_token", {
        ...app,
        redirect_uri: REDIRECT,
        code: String(body.code ?? ""),
      });
      let token: string = curto.access_token;
      try {
        const longo = await graph("/oauth/access_token", {
          ...app,
          grant_type: "fb_exchange_token",
          fb_exchange_token: token,
        });
        if (longo.access_token) token = longo.access_token;
      } catch {
        // token de usuário de sistema já vem sem vencimento e recusa a troca
      }

      const { data: info } = await graph("/debug_token", {
        input_token: token,
        access_token: APP_TOKEN,
      });
      const escopos: string[] = info?.scopes ?? [];
      if (!escopos.includes("ads_read") && !escopos.includes("ads_management")) {
        throw new Aviso("O login entrou sem acesso a anúncios. Entre de novo e libere as contas.");
      }

      const contas = await listarContas(token);
      if (contas.length === 0) {
        throw new Aviso("Este Facebook não enxerga nenhuma conta de anúncios.");
      }
      const atual = digitos((await ler("meta_ads"))?.ad_account_id);
      const conectado = !!atual && contas.some((c) => c.id === atual);
      if (conectado) await ligar(atual, token);
      else await gravar("meta_login", { ad_account_id: null, access_token: token });
      return json({ conectado, contas: conectado ? [] : contas });
    }

    if (body.acao === "escolher") {
      const conta = digitos(body.conta);
      const login = await ler("meta_login");
      if (!login?.access_token) throw new Aviso("Entre com o Facebook de novo.");
      const contas = await listarContas(login.access_token);
      if (!contas.some((c) => c.id === conta)) {
        throw new Aviso("Este Facebook não enxerga a conta escolhida.");
      }
      await ligar(conta, login.access_token);
      return json({ conectado: true });
    }

    return json({ error: "Ação desconhecida" }, 400);
  } catch (e) {
    if (e instanceof Aviso) return json({ error: e.message }, 400);
    const motivo = e instanceof Error ? e.message : "erro";
    console.error("meta-login", motivo);
    await admin.rpc("log_server_error", {
      p_tela: "/integracoes",
      p_acao: "Login do Meta Ads",
      p_detalhe: motivo,
    });
    return json({ error: "Não foi possível concluir. Tente de novo." }, 500);
  }
});
