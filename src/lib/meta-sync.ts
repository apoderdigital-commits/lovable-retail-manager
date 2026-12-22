import { supabase } from "@/integrations/supabase/client";

export type MetaSyncResult =
  | { ok: true; campaigns: number; days: number }
  | { ok: false; message: string; needsReconnect: boolean };

export function metaSyncFailure(body: unknown): Extract<MetaSyncResult, { ok: false }> {
  const value = body as { error?: unknown; code?: unknown } | null;
  const detail = typeof value?.error === "string" ? value.error : "Não foi possível sincronizar o Meta. Tente novamente.";
  const needsReconnect = value?.code === "META_AUTH_EXPIRED" || /session has expired|error validating access token|invalid oauth access token/i.test(detail);
  return {
    ok: false,
    needsReconnect,
    message: needsReconnect
      ? "A conexão com o Meta expirou. Entre de novo com o Facebook em Configurações. Os dados anteriores foram mantidos."
      : detail,
  };
}

export async function runMetaSync(days: number): Promise<MetaSyncResult> {
  try {
    const { data, error } = await supabase.functions.invoke("meta-ads-sync", { body: { days } });
    if (error) {
      const response = (error as { context?: Response }).context;
      if (response) {
        try { return metaSyncFailure(await response.clone().json()); } catch { /* non-JSON failure */ }
      }
      return metaSyncFailure({ error: error.message });
    }
    if (data?.error) return metaSyncFailure(data);
    if (typeof data?.campaigns !== "number" || typeof data?.days !== "number") return metaSyncFailure(null);
    return { ok: true, campaigns: data.campaigns, days: data.days };
  } catch {
    return metaSyncFailure(null);
  }
}