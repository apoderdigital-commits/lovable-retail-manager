import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

// Log de erros, do lado da tela (Administração → Log de erros; tabela
// error_log). Mede toda chamada ao Supabase num lugar só e anota a que
// falhou, a que uma regra recusou e a que demorou, além de erro de código.
// Leve: quando tudo vai bem não manda nada. O mesmo problema junta numa
// linha. Nunca anota conteúdo (cliente, valor, telefone), só a ação e o erro.

export type TipoLog = "erro" | "lento" | "bloqueio";
export type ItemLog = {
  tipo: TipoLog;
  acao: string;
  detalhe?: string;
  duracao_ms?: number | undefined;
  caminho?: string;
  status?: number;
};
type Chamada = { tipo: "banco" | "login" | "funcao" | "arquivo"; acao: string; caminho: string };
type Corpo = { code?: string | undefined; mensagem?: string | undefined };
type Pendente = ItemLog & { tela: string; vezes: number };

const LIMITE_MS = { banco: 3000, login: 5000, funcao: 15_000, arquivo: 30_000 };
const ENVIO_MS = 15_000;
const LOTE = 25;
const MAX_FILA = 60;
const GUARDADO = "vieira-log-pendente";

const RPC: Record<string, string> = {
  create_order: "Lançar pedido",
  transition_sale: "Mudar status do pedido",
  dispatch_route: "Despachar rota",
  close_route: "Fechar rota",
  open_route_for: "Abrir rota",
  post_correios: "Despachar pelos Correios",
  set_delivery_payment: "Registrar pagamento da entrega",
  register_exchange: "Registrar troca",
  save_meta_settings: "Salvar Meta Ads",
  crm_open_chat: "Abrir conversa",
  save_crm_ai_key: "Salvar chave da IA",
  save_crm_settings: "Salvar configurações do CRM",
  financial_summary: "Carregar financeiro",
};
const TABELA: Record<string, string> = {
  sales: "pedidos",
  sale_items: "itens do pedido",
  customers: "clientes",
  products: "produtos",
  product_categories: "categorias",
  offers: "ofertas",
  payment_fees: "taxas",
  user_roles: "permissões",
  profiles: "usuários",
  ad_campaigns: "campanhas",
  ad_insights: "resultados de anúncios",
  crm_chats: "conversas",
  crm_messages: "mensagens",
  crm_deals: "cards da pipeline",
  crm_stages: "etapas da pipeline",
  crm_automations: "automações",
  crm_jobs: "envios das automações",
  crm_bot: "configuração do robô",
  stock_movements: "estoque",
};
const FUNCAO: Record<string, string> = {
  whatsapp: "Conexão do WhatsApp",
  crm: "Servidor do CRM",
  "meta-ads-sync": "Sincronizar Meta Ads",
  "meta-login": "Login do Meta Ads",
  "admin-create-user": "Criar usuário",
  "admin-set-password": "Redefinir senha",
};
const VERBO: Record<string, string> = {
  GET: "Ler",
  HEAD: "Contar",
  POST: "Gravar",
  PUT: "Gravar",
  PATCH: "Alterar",
  DELETE: "Apagar",
};

/** Qual chamada é; null = não é do Supabase, ou é o próprio log. */
export function classificar(url: string, metodo: string, origem: string): Chamada | null {
  let u: URL;
  try {
    u = new URL(url, origem);
  } catch {
    return null;
  }
  if (u.origin !== origem) return null;
  const m = metodo.toUpperCase();
  // sem o "?…" do endereço: filtro pode ter telefone de cliente
  const [, area = "", , a = "", b = ""] = u.pathname.split("/");
  if (area === "rest" && a === "rpc") {
    if (b === "log_client_errors") return null;
    return { tipo: "banco", acao: RPC[b] ?? b, caminho: `rpc/${b}` };
  }
  if (area === "rest" && a) {
    return { tipo: "banco", acao: `${VERBO[m] ?? m} ${TABELA[a] ?? a}`, caminho: `${m} ${a}` };
  }
  if (area === "functions") {
    return { tipo: "funcao", acao: FUNCAO[a] ?? `Função ${a}`, caminho: `função ${a}` };
  }
  if (area === "storage") {
    const envio = m === "POST" || m === "PUT";
    return { tipo: "arquivo", acao: envio ? "Enviar arquivo" : "Abrir arquivo", caminho: m };
  }
  if (area === "auth") {
    const g = u.searchParams.get("grant_type");
    const acao =
      g === "password" ? "Entrar no sistema" : g === "refresh_token" ? "Renovar o login" : "Login";
    return { tipo: "login", acao, caminho: `auth/${a}${g ? ` ${g}` : ""}` };
  }
  return null;
}

/** O que a chamada terminada deixa no log; null = foi bem, ou é esperado. */
export function avaliar(c: Chamada, status: number, ms: number, corpo: Corpo = {}): ItemLog | null {
  const base = { acao: c.acao, caminho: c.caminho, status, duracao_ms: Math.round(ms) };
  const com = (t: string) => (corpo.mensagem ? `${t}: ${corpo.mensagem}` : t);
  if (status >= 500 || status === 429) {
    return { ...base, tipo: "erro", detalhe: com(`O servidor respondeu ${status}`) };
  }
  if (status >= 400) {
    // 401 a sessão renova sozinha; 406 e 416 são "não achou"
    if (status === 401 || status === 406 || status === 416) return null;
    // senha errada não é defeito do sistema
    if (c.tipo === "login" && c.caminho.endsWith("password")) return null;
    // regra do sistema que já explicou o motivo para a pessoa
    if (corpo.code === "P0001" || (c.tipo === "funcao" && status !== 404)) {
      return { ...base, tipo: "bloqueio", detalhe: corpo.mensagem ?? `Recusado (${status})` };
    }
    if (c.tipo === "arquivo" && status === 404) return null;
    return { ...base, tipo: "erro", detalhe: com(`Recusado (${status})`) };
  }
  if (ms >= LIMITE_MS[c.tipo]) {
    return {
      ...base,
      tipo: "lento",
      detalhe: `Levou ${(ms / 1000).toFixed(1).replace(".", ",")} s`,
    };
  }
  return null;
}

function lerCorpo(texto: string): Corpo {
  try {
    const j = JSON.parse(texto) as {
      code?: unknown;
      message?: unknown;
      error_description?: unknown;
      msg?: unknown;
      error?: unknown;
    };
    const m = j.message ?? j.error_description ?? j.msg ?? j.error;
    return {
      code: typeof j.code === "string" ? j.code : undefined,
      mensagem: typeof m === "string" ? limparDados(m).slice(0, 300) : undefined,
    };
  } catch {
    return {};
  }
}

/** Mensagem de erro pode citar e-mail, telefone ou CPF: não vai para o log. */
export const limparDados = (t: string) =>
  t.replace(/[^\s"'(]+@[^\s"')]+/g, "[e-mail]").replace(/\+?\d[\d .()-]{8,}\d/g, "[número]");

function aparelho() {
  const ua = navigator.userAgent;
  const so = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac/.test(ua)
          ? "Mac"
          : "Outro";
  const nav = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  return `${/Mobile|Android|iPhone/.test(ua) ? "Celular" : "Computador"} · ${so} ${nav}`.trim();
}

// ── fila ──

const fila = new Map<string, Pendente>();
let logado = false;
let enviando = false;
let falhas = 0;
let proxima = 0;

/** Anota um problema. Nunca lança erro: o log não atrapalha a tela. */
export function anotarErro(item: ItemLog) {
  try {
    const tela = window.location.pathname;
    const chave = [
      item.tipo,
      tela,
      item.acao,
      (item.detalhe ?? "").replace(/\d+(,\d+)?/g, "#"),
    ].join("|");
    const ja = fila.get(chave);
    if (ja) {
      ja.vezes += 1;
      ja.duracao_ms = Math.max(ja.duracao_ms ?? 0, item.duracao_ms ?? 0) || undefined;
    } else if (fila.size < MAX_FILA) {
      fila.set(chave, { ...item, tela, vezes: 1 });
    }
  } catch {
    // idem
  }
}

async function enviar(agora = false) {
  if (!logado || enviando || fila.size === 0 || (!agora && Date.now() < proxima)) return;
  enviando = true;
  const lote = [...fila].slice(0, LOTE);
  lote.forEach(([k]) => fila.delete(k));
  try {
    const fixo = {
      aparelho: aparelho(),
      versao: document.querySelector('link[rel="modulepreload"]')?.getAttribute("href") ?? null,
    };
    const { error } = await (supabase as unknown as SupabaseClient).rpc("log_client_errors", {
      p_itens: lote.map(([, i]) => ({ ...i, ...fixo })),
    });
    if (error) throw error;
    falhas = 0;
    proxima = 0;
  } catch {
    // volta para a fila e espera cada vez mais
    for (const [k, i] of lote) {
      const nova = fila.get(k);
      if (nova) nova.vezes += i.vezes;
      else if (fila.size < MAX_FILA) fila.set(k, i);
    }
    falhas += 1;
    proxima = Date.now() + Math.min(300_000, ENVIO_MS * 2 ** falhas);
  } finally {
    enviando = false;
  }
}

/** Quem falhou ao entrar ainda não pode gravar: o erro espera o próximo login. */
export function definirLogado(sim: boolean) {
  logado = sim;
  if (sim) void enviar(true);
}

let ligado = false;
export function ligarLog() {
  if (ligado || typeof window === "undefined") return;
  ligado = true;
  let origem: string;
  try {
    origem = new URL(String(import.meta.env["VITE_SUPABASE_URL"])).origin;
  } catch {
    return;
  }

  try {
    const salvo = JSON.parse(localStorage.getItem(GUARDADO) ?? "[]") as [string, Pendente][];
    for (const [k, i] of salvo.slice(0, MAX_FILA)) fila.set(k, i);
    localStorage.removeItem(GUARDADO);
  } catch {
    // sem armazenamento: começa vazio
  }

  let escondeuEm = document.hidden ? Infinity : -1;
  const original = window.fetch;
  window.fetch = async (input, init) => {
    const inicio = performance.now();
    let c: Chamada | null = null;
    try {
      const req = input instanceof Request ? input : null;
      c = classificar(req?.url ?? String(input), init?.method ?? req?.method ?? "GET", origem);
    } catch {
      // idem
    }
    if (!c) return original.call(window, input, init);
    const chamada = c;
    try {
      const r = await original.call(window, input, init);
      const ms = performance.now() - inicio;
      if (r.status >= 400) {
        void r
          .clone()
          .text()
          .catch(() => "")
          .then((t) => {
            const item = avaliar(chamada, r.status, ms, lerCorpo(t));
            if (item) anotarErro(item);
          });
      } else if (!document.hidden && escondeuEm < inicio) {
        // aba em segundo plano o navegador segura: não é lentidão nossa
        const item = avaliar(chamada, r.status, ms);
        if (item) anotarErro(item);
      }
      return r;
    } catch (e) {
      if ((e as Error)?.name !== "AbortError" && !document.hidden) {
        anotarErro(
          navigator.onLine
            ? {
                tipo: "erro",
                acao: chamada.acao,
                caminho: chamada.caminho,
                detalhe: "Sem resposta do servidor (conexão caiu)",
              }
            : { tipo: "erro", acao: "Aparelho sem internet", detalhe: "Não é falha do sistema" },
        );
      }
      throw e;
    }
  };

  const deCodigo = (acao: string, erro: unknown, arquivo?: string) => {
    const e = erro as { name?: string; message?: string; stack?: string } | undefined;
    const msg = String(e?.message ?? erro ?? "");
    // rede já entrou pela medição acima; extensão do navegador não é nossa
    if (!msg || /AbortError|^Failed to fetch$|^Load failed$|ResizeObserver/.test(msg)) return;
    if (/-extension:\/\//.test(`${arquivo ?? ""}${e?.stack ?? ""}`)) return;
    anotarErro({ tipo: "erro", acao, detalhe: limparDados(msg).slice(0, 400) });
  };
  window.addEventListener("error", (e) =>
    deCodigo("Erro na tela", e.error ?? e.message, e.filename),
  );
  window.addEventListener("unhandledrejection", (e) => deCodigo("Erro sem tratamento", e.reason));

  setInterval(() => void enviar(), ENVIO_MS);
  document.addEventListener("visibilitychange", () => {
    escondeuEm = performance.now();
    if (document.hidden) void enviar(true);
  });
  window.addEventListener("pagehide", () => {
    try {
      if (fila.size) localStorage.setItem(GUARDADO, JSON.stringify([...fila]));
    } catch {
      // idem
    }
  });
}
