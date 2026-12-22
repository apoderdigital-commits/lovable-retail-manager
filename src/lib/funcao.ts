import { supabase } from "@/integrations/supabase/client";

/** Chama uma Edge Function e devolve o erro em português que ela mandou. */
export async function chamarFuncao<T>(nome: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(nome, { body });
  if (error) {
    const response = (error as { context?: Response }).context;
    const detalhe = await response
      ?.clone?.()
      .json()
      .catch(() => null);
    throw new Error(detalhe?.error ?? "Não foi possível falar com o servidor. Tente de novo.");
  }
  return data as T;
}
