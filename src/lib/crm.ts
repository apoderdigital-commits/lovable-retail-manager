import { useQuery } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { chamarFuncao } from "@/lib/funcao";

/** types.ts ainda não conhece as tabelas do CRM. */
export const db = supabase as unknown as SupabaseClient;

export type Etapa = {
  id: string;
  name: string;
  color: string;
  position: number;
  kind: "open" | "won" | "lost";
};
export type ClienteCurto = { id: string; name: string; phone: string | null };
export type Conversa = {
  id: string;
  phone: string;
  name: string | null;
  customer_id: string | null;
  status: "open" | "closed";
  unread: number;
  needs_human: boolean;
  last_text: string | null;
  last_at: string | null;
  last_from_me: boolean;
  bot_off_until: string | null;
  customers: ClienteCurto | null;
};
export type Negocio = {
  id: string;
  title: string | null;
  customer_id: string | null;
  chat_id: string | null;
  stage_id: string;
  value: number;
  notes: string | null;
  moved_at: string;
  created_at: string;
  customers: ClienteCurto | null;
  crm_chats: Pick<
    Conversa,
    "id" | "name" | "phone" | "unread" | "needs_human" | "last_text" | "customer_id"
  > | null;
};

export const CONVERSA =
  "id, phone, name, customer_id, status, unread, needs_human, last_text, last_at, last_from_me, bot_off_until, customers(id, name, phone)";
export const NEGOCIO =
  "id, title, customer_id, chat_id, stage_id, value, notes, moved_at, created_at, customers(id, name, phone), crm_chats(id, name, phone, unread, needs_human, last_text, customer_id)";

export const telefone = (n: string | null | undefined) => {
  const d = (n ?? "")
    .replace(/\D/g, "")
    .replace(/^55(?=\d{10,11}$)/, "")
    // o WhatsApp entrega celular antigo sem o nono dígito
    .replace(/^(\d{2})([6-9]\d{7})$/, (_, ddd: string, n: string) => `${ddd}9${n}`);
  return d.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
};

export const nomeDaConversa = (c: Pick<Conversa, "name" | "phone" | "customers">) =>
  c.customers?.name || c.name || telefone(c.phone);

export const nomeDoNegocio = (n: Negocio) =>
  n.title || n.customers?.name || n.crm_chats?.name || telefone(n.crm_chats?.phone) || "Sem nome";

/** Robô parado nesta conversa (alguém assumiu, ou foi pausado à mão). */
export const roboParado = (c: Pick<Conversa, "bot_off_until">) =>
  !!c.bot_off_until && new Date(c.bot_off_until) > new Date();

/** "agora", "12 min", "3 h", "5 d" */
export function haQuanto(iso: string) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "agora";
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h`;
  return `${Math.floor(min / 1440)} d`;
}

export function useEtapas() {
  return useQuery({
    queryKey: ["crm-etapas"],
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_stages")
        .select("id, name, color, position, kind")
        .order("position");
      if (error) throw error;
      return data as Etapa[];
    },
  });
}

export function useEstadoWhatsapp() {
  return useQuery({
    queryKey: ["crm-estado"],
    queryFn: () => chamarFuncao<{ conectado: boolean; robo: boolean }>("crm", { acao: "estado" }),
    refetchInterval: 60_000,
    retry: false,
  });
}

/** Conversas esperando resposta, para o aviso no menu. */
export function useNaoLidas(ligado: boolean) {
  const { data = 0 } = useQuery({
    queryKey: ["crm-nao-lidas"],
    enabled: ligado,
    refetchInterval: 20_000,
    retry: false,
    queryFn: async () => {
      const { count, error } = await db
        .from("crm_chats")
        .select("id", { count: "exact", head: true })
        .or("unread.gt.0,needs_human.eq.true");
      if (error) throw error;
      return count ?? 0;
    },
  });
  return data;
}

/** Abre (ou acha) a conversa do cliente ou do número. Não envia nada. */
export async function abrirConversa(alvo: { cliente?: string; numero?: string }) {
  const { data, error } = await db.rpc("crm_open_chat", {
    p_customer: alvo.cliente ?? null,
    p_phone: alvo.numero ?? null,
  });
  if (error) throw error;
  return data as string;
}
