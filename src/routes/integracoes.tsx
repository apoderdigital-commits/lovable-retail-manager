import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Check, KeyRound, Lock, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { MetaLogin } from "@/components/meta-login";
import { MetaSyncWarning } from "@/components/meta-sync-warning";
import { WhatsappConexao } from "@/components/whatsapp-conexao";
import { useMetaSync } from "@/hooks/use-meta-sync";
import { useAuth } from "@/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/integracoes")({
  head: () => ({
    meta: [
      { title: "Integrações — Vieira Perfumes" },
      { name: "description", content: "Conexões do WhatsApp e do Meta Ads." },
    ],
  }),
  component: IntegracoesPage,
});

type Status = {
  configured: boolean;
  ad_account_id?: string | null;
  token_tail?: string | null;
  updated_at?: string | null;
};

function IntegracoesPage() {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <AppShell title="Integrações">
        <div className="panel p-8 text-center">
          <Lock className="mx-auto mb-2 size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Área restrita</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Só administradores alteram as integrações.
          </p>
        </div>
      </AppShell>
    );
  }
  return (
    <AppShell title="Integrações" subtitle="WhatsApp e Meta Ads">
      <Conexoes />
    </AppShell>
  );
}

function Conexoes() {
  const qc = useQueryClient();
  const [account, setAccount] = useState("");
  const [token, setToken] = useState("");

  const { data: status } = useQuery({
    queryKey: ["meta-status"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("meta_settings_status");
      if (error) throw error;
      return data as Status;
    },
  });

  const save = useMutation({
    mutationFn: async () => {
      if (!token.trim() && !status?.configured) throw new Error("Cole o token");
      // a gravação vai por função: ela confere o papel admin por dentro,
      // então a tabela não precisa de política de escrita nenhuma
      const { error } = await supabase.rpc("save_meta_settings", {
        p_account: account.trim() || status?.ad_account_id || "",
        p_token: token.trim() || "",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Credenciais salvas");
      qc.setQueryData(["meta-sync-failure"], null);
      sync.reset();
      setToken("");
      qc.invalidateQueries({ queryKey: ["meta-status"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const meta = useMetaSync({ enabled: true, automatic: false });
  const sync = meta.sync;

  return (
    <>
      <MetaSyncWarning failure={meta.failure} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <WhatsappConexao />

        <section className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <KeyRound className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Meta Ads</h2>
            {status?.configured && !meta.failure?.needsReconnect && (
              <Badge className="ml-auto border-transparent bg-success text-success-foreground">
                <Check className="mr-1 size-3" /> Conectado
              </Badge>
            )}
          </div>

          {status?.configured && (
            <p className="mb-3 text-xs text-muted-foreground">
              Token terminado em <code className="rounded bg-muted px-1">{status.token_tail}</code>
              {status.updated_at &&
                ` · atualizado em ${new Date(status.updated_at).toLocaleDateString("pt-BR", { timeZone: "America/Recife" })}`}
            </p>
          )}

          <MetaLogin
            onConnected={() => {
              qc.setQueryData(["meta-sync-failure"], null);
              sync.mutate({});
            }}
          />

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>ID da conta de anúncios</Label>
              <Input
                placeholder={status?.ad_account_id ?? "act_1234567890"}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Token de acesso</Label>
              <Input
                type="password"
                placeholder={status?.configured ? "deixe vazio para manter o atual" : "cole aqui"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                O token entra e não sai: nem esta tela consegue lê-lo depois de salvo. Para trocar,
                cole um novo. Use token de usuário de sistema com permissão <code>ads_read</code>,
                com a validade apropriada; ele também pode ser revogado pelo Meta.
              </p>
            </div>

            <div className="flex gap-2">
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                Salvar
              </Button>
              <Button
                variant="outline"
                disabled={!status?.configured || sync.isPending}
                onClick={() => sync.mutate({})}
              >
                <RefreshCw className={`mr-2 size-4 ${sync.isPending ? "animate-spin" : ""}`} />
                Sincronizar 30 dias
              </Button>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
