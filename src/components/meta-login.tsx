import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Facebook } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

type Conta = { id: string; nome: string };
type Estado = {
  configurado: boolean;
  pelo_app?: boolean;
  valido?: boolean;
  expira_em?: string | null;
};

async function chamar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("meta-login", { body });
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

/** Login com o Facebook: conecta o Meta Ads sem precisar colar token. */
export function MetaLogin({ onConnected }: { onConnected: () => void }) {
  const qc = useQueryClient();
  const voltou = useRef(false);
  const [contas, setContas] = useState<Conta[]>([]);
  const [conta, setConta] = useState("");
  const [concluindo, setConcluindo] = useState(false);

  const { data: estado } = useQuery({
    queryKey: ["meta-login-estado"],
    queryFn: () => chamar<Estado>({ acao: "estado" }),
    retry: false,
  });

  const pronto = () => {
    setContas([]);
    toast.success("Meta conectado");
    qc.invalidateQueries({ queryKey: ["meta-login-estado"] });
    qc.invalidateQueries({ queryKey: ["meta-status"] });
    onConnected();
  };

  const entrar = useMutation({
    mutationFn: () => chamar<{ url: string }>({ acao: "iniciar" }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e: Error) => toast.error(e.message),
  });

  const concluir = async (code: string, state: string) => {
    setConcluindo(true);
    try {
      const r = await chamar<{ conectado: boolean; contas: Conta[] }>({
        acao: "concluir",
        code,
        state,
      });
      if (r.conectado) pronto();
      else setContas(r.contas);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setConcluindo(false);
    }
  };

  const escolher = useMutation({
    mutationFn: () => chamar({ acao: "escolher", conta }),
    onSuccess: pronto,
    onError: (e: Error) => toast.error(e.message),
  });

  // volta do Facebook: o código vale uma vez só, então sai da barra de
  // endereço antes de qualquer outra coisa
  useEffect(() => {
    if (voltou.current) return;
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code");
    const state = q.get("state");
    const erro = q.get("error");
    if (!state || (!code && !erro)) return;
    voltou.current = true;
    window.history.replaceState(window.history.state, "", window.location.pathname);
    if (code) void concluir(code, state);
    else toast.error("Login cancelado no Facebook.");
    // só na chegada: o ref acima garante uma vez
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!estado?.configurado) return null;

  const conectado = estado.pelo_app && estado.valido;
  const ocupado = entrar.isPending || concluindo;

  return (
    <div className="mb-4 space-y-3 border-b pb-4">
      <Button className="w-full" disabled={ocupado} onClick={() => entrar.mutate()}>
        <Facebook className="mr-2 size-4" />
        {concluindo
          ? "Conectando…"
          : conectado
            ? "Entrar com outro Facebook"
            : "Entrar com o Facebook"}
      </Button>

      {contas.length > 0 ? (
        <div className="space-y-1.5">
          <Label htmlFor="conta-meta">Qual é a conta de anúncios da loja?</Label>
          <div className="flex gap-2">
            <select
              id="conta-meta"
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
              value={conta}
              onChange={(e) => setConta(e.target.value)}
            >
              <option value="">Escolha a conta</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome} ({c.id})
                </option>
              ))}
            </select>
            <Button disabled={!conta || escolher.isPending} onClick={() => escolher.mutate()}>
              Usar esta
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {conectado
            ? estado.expira_em
              ? `Conectado pelo Facebook. Entre de novo até ${new Date(estado.expira_em).toLocaleDateString("pt-BR", { timeZone: "America/Recife" })}.`
              : "Conectado pelo Facebook, sem data de vencimento."
            : "Entre com o Facebook que tem acesso à conta de anúncios da loja."}
        </p>
      )}
    </div>
  );
}
