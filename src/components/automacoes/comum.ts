import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { db } from "@/lib/crm";

export type Opcao = {
  titulo: string;
  resposta: string;
  acao: "nada" | "atendente" | "ia" | "etapa";
  stage_id?: string | undefined;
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
export type ConfigIA = { modelo?: string; instrucoes?: string };

export const seletor = "h-9 rounded-md border border-input bg-background px-2 text-sm";

export function useSalvarBot(id: "chatbot" | "ia") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (config: Chatbot | ConfigIA) => {
      const { error } = await db
        .from("crm_bot")
        .update({ config, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Salvo");
      void qc.invalidateQueries({ queryKey: ["crm-bot"] });
      void qc.invalidateQueries({ queryKey: ["crm-estado"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Últimos 4 caracteres da chave da IA; null = sem chave. */
export function useChaveIA() {
  return useQuery({
    queryKey: ["crm-chave-ia"],
    queryFn: async () => {
      const { data, error } = await db.rpc("crm_ai_key_tail");
      if (error) throw error;
      return data as string | null;
    },
  });
}
