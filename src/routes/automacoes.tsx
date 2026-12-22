import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { AgenteIA } from "@/components/automacoes/agente-ia";
import { ChatbotConfig } from "@/components/automacoes/chatbot";
import { Regras } from "@/components/automacoes/regras";
import type { Chatbot, ConfigIA } from "@/components/automacoes/comum";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/useAuth";
import { db } from "@/lib/crm";

export const Route = createFileRoute("/automacoes")({
  head: () => ({
    meta: [
      { title: "Automações — Vieira Perfumes" },
      { name: "description", content: "Chatbot, agente de IA e automações do CRM." },
    ],
  }),
  component: AutomacoesPage,
});

function AutomacoesPage() {
  const { isAdmin } = useAuth();
  const { data, error } = useQuery({
    queryKey: ["crm-bot"],
    enabled: isAdmin,
    // o formulário nasce desta leitura: recarregar no meio apagaria o digitado
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await db.from("crm_bot").select("id, config");
      if (error) throw error;
      const de = (id: string) =>
        (data as { id: string; config: unknown }[]).find((b) => b.id === id);
      return {
        chatbot: (de("chatbot")?.config ?? {}) as Chatbot,
        ia: (de("ia")?.config ?? {}) as ConfigIA,
      };
    },
  });

  return (
    <AppShell title="Automações" subtitle="O que o sistema responde e faz sozinho">
      {error ? (
        <p className="panel p-6 text-sm text-destructive">
          Não foi possível carregar: {(error as Error).message}
        </p>
      ) : !data ? (
        <p className="p-6 text-sm text-muted-foreground">Carregando…</p>
      ) : (
        <Tabs defaultValue="chatbot">
          <TabsList className="mb-3">
            <TabsTrigger value="chatbot">Chatbot</TabsTrigger>
            <TabsTrigger value="ia">Agente de IA</TabsTrigger>
            <TabsTrigger value="regras">Automações</TabsTrigger>
          </TabsList>
          <TabsContent value="chatbot">
            <ChatbotConfig inicial={data.chatbot} />
          </TabsContent>
          <TabsContent value="ia">
            <AgenteIA inicial={data.ia} emUso={data.chatbot.modo} />
          </TabsContent>
          <TabsContent value="regras">
            <Regras />
          </TabsContent>
        </Tabs>
      )}
    </AppShell>
  );
}
