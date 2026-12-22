import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, MessageCircle, QrCode, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { chamarFuncao } from "@/lib/funcao";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Estado = {
  configurado: boolean;
  conectado?: boolean;
  numero?: string | null;
  nome?: string | null;
};
type Codigo = { conectado: boolean; qr?: string | null; codigo?: string | null };
type Servidor = {
  configured: boolean;
  evolution_api_url?: string | null;
  evolution_instance?: string | null;
  key_tail?: string | null;
};

/** types.ts ainda não conhece as funções do CRM. */
const db = supabase as unknown as SupabaseClient;

// o WhatsApp troca o QR a cada 20 s ou mais; depois de 2 min sem ninguém
// ler, para de pedir para não ficar abrindo conexão à toa
const TROCA_QR_MS = 25_000;
const LIMITE_MS = 120_000;

const telefone = (n: string) =>
  n.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, (_, ddd, a, b) => `(${ddd}) ${a}-${b}`);

export function WhatsappConexao() {
  const qc = useQueryClient();
  const [lendo, setLendo] = useState(false);
  const [codigo, setCodigo] = useState<Codigo | null>(null);
  const [numero, setNumero] = useState("");

  const {
    data: estado,
    error,
    isLoading,
  } = useQuery({
    queryKey: ["whatsapp-estado"],
    queryFn: () => chamarFuncao<Estado>("whatsapp", { acao: "estado" }),
    refetchInterval: lendo ? 3000 : false,
    retry: false,
  });

  const pedir = useMutation({
    mutationFn: (n: string) => {
      const d = n.replace(/\D/g, "");
      const completo = d && d.length <= 11 ? `55${d}` : d;
      return chamarFuncao<Codigo>("whatsapp", { acao: "conectar", numero: completo });
    },
    onSuccess: (r) => {
      setCodigo(r.conectado ? null : r);
      setLendo(!r.conectado);
      qc.invalidateQueries({ queryKey: ["whatsapp-estado"] });
    },
    onError: (e: Error) => {
      setLendo(false);
      setCodigo(null);
      toast.error(e.message);
    },
  });

  const desconectar = useMutation({
    mutationFn: () => chamarFuncao("whatsapp", { acao: "desconectar" }),
    onSuccess: () => {
      toast.success("WhatsApp desconectado");
      qc.invalidateQueries({ queryKey: ["whatsapp-estado"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const conectado = !!estado?.conectado;
  useEffect(() => {
    if (!lendo || !conectado) return;
    setLendo(false);
    setCodigo(null);
    toast.success("WhatsApp conectado");
  }, [lendo, conectado]);

  const renovar = pedir.mutate;
  const mostrandoQr = lendo && !!codigo?.qr && !codigo.codigo;
  useEffect(() => {
    if (!mostrandoQr) return;
    const t = setInterval(() => renovar(""), TROCA_QR_MS);
    return () => clearInterval(t);
  }, [mostrandoQr, renovar]);
  useEffect(() => {
    if (!lendo) return;
    const t = setTimeout(() => {
      setLendo(false);
      setCodigo(null);
    }, LIMITE_MS);
    return () => clearTimeout(t);
  }, [lendo]);

  return (
    <section className="panel p-4">
      <div className="mb-3 flex items-center gap-2">
        <MessageCircle className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">WhatsApp da loja</h2>
        {conectado && (
          <Badge className="ml-auto border-transparent bg-success text-success-foreground">
            <Check className="mr-1 size-3" /> Conectado
          </Badge>
        )}
      </div>

      {isLoading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Verificando conexão…</p>
      ) : error ? (
        <div className="space-y-3">
          <p className="text-sm text-destructive">{(error as Error).message}</p>
          <Button
            variant="outline"
            onClick={() => qc.invalidateQueries({ queryKey: ["whatsapp-estado"] })}
          >
            <RefreshCw className="mr-2 size-4" /> Verificar de novo
          </Button>
        </div>
      ) : conectado ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{estado?.nome || "Número conectado"}</p>
            {estado?.numero && (
              <p className="text-sm text-muted-foreground">{telefone(estado.numero)}</p>
            )}
          </div>
          <Button
            variant="outline"
            disabled={desconectar.isPending}
            onClick={() => {
              if (window.confirm("Desconectar o WhatsApp da loja deste sistema?"))
                desconectar.mutate();
            }}
          >
            Desconectar
          </Button>
        </div>
      ) : !estado?.configurado ? (
        <p className="text-sm text-muted-foreground">
          Preencha os dados do servidor abaixo para liberar o QR code.
        </p>
      ) : lendo && codigo ? (
        <div className="flex flex-col items-center gap-3 text-center">
          {codigo.codigo ? (
            <p className="rounded-lg bg-muted px-4 py-3 font-mono text-2xl font-semibold tracking-widest">
              {codigo.codigo}
            </p>
          ) : (
            <img
              src={codigo.qr ?? ""}
              alt="QR code para conectar o WhatsApp"
              className="size-56 rounded-lg border bg-white p-2"
            />
          )}
          <p className="max-w-xs text-xs text-muted-foreground">
            No celular da loja, abra o WhatsApp → Aparelhos conectados → Conectar um aparelho
            {codigo.codigo ? " → Conectar com número de telefone e digite o código." : "."}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLendo(false);
              setCodigo(null);
            }}
          >
            Cancelar
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <Button disabled={pedir.isPending} onClick={() => pedir.mutate("")}>
              <QrCode className="mr-2 size-4" />
              {pedir.isPending ? "Gerando…" : "Conectar por QR code"}
            </Button>
            <p className="mt-2 text-xs text-muted-foreground">
              O WhatsApp continua funcionando normalmente no celular.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="zap-numero">Está só no celular? Conecte com um código</Label>
            <div className="flex gap-2">
              <Input
                id="zap-numero"
                inputMode="tel"
                placeholder="81999998888"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={!numero.trim() || pedir.isPending}
                onClick={() => pedir.mutate(numero)}
              >
                Gerar código
              </Button>
            </div>
          </div>
        </div>
      )}

      <DadosDoServidor abertoDeInicio={!!estado && !estado.configurado} />
    </section>
  );
}

/** Endereço e chave da API: só se mexe aqui para trocar de servidor. */
function DadosDoServidor({ abertoDeInicio }: { abertoDeInicio: boolean }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState<boolean | null>(null);
  const [url, setUrl] = useState("");
  const [instancia, setInstancia] = useState("");
  const [chave, setChave] = useState("");
  const visivel = aberto ?? abertoDeInicio;

  const { data: servidor } = useQuery({
    queryKey: ["crm-status"],
    queryFn: async () => {
      const { data, error } = await db.rpc("crm_settings_status");
      if (error) throw error;
      return data as Servidor;
    },
  });
  useEffect(() => {
    setUrl(servidor?.evolution_api_url ?? "");
    setInstancia(servidor?.evolution_instance ?? "");
  }, [servidor]);

  const salvar = useMutation({
    mutationFn: async () => {
      const { error } = await db.rpc("save_crm_settings", {
        p_evolution_api_url: url.trim() || null,
        p_evolution_instance: instancia.trim() || null,
        p_evolution_api_key: chave.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Servidor salvo");
      setChave("");
      setAberto(false);
      qc.invalidateQueries({ queryKey: ["crm-status"] });
      qc.invalidateQueries({ queryKey: ["whatsapp-estado"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="mt-4 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={visivel}
        className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground"
        onClick={() => setAberto(!visivel)}
      >
        Servidor da API (Evolution)
        <ChevronDown className={`size-4 transition-transform ${visivel ? "rotate-180" : ""}`} />
      </button>
      {visivel && (
        <div className="mt-3 space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="evo-url">Endereço</Label>
            <Input id="evo-url" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evo-instancia">Nome da instância</Label>
            <Input
              id="evo-instancia"
              value={instancia}
              onChange={(e) => setInstancia(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="evo-chave">Chave da API</Label>
            <Input
              id="evo-chave"
              type="password"
              autoComplete="new-password"
              placeholder={
                servidor?.configured
                  ? `terminada em ${servidor.key_tail}; vazio mantém`
                  : "cole aqui"
              }
              value={chave}
              onChange={(e) => setChave(e.target.value)}
            />
          </div>
          <Button variant="outline" disabled={salvar.isPending} onClick={() => salvar.mutate()}>
            Salvar servidor
          </Button>
        </div>
      )}
    </div>
  );
}
