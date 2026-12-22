import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChevronDown, Copy, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { AppShell, Metric } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import type { TipoLog } from "@/lib/log-erros";

export const Route = createFileRoute("/log-de-erros")({
  head: () => ({
    meta: [
      { title: "Log de erros — Vieira Perfumes" },
      { name: "description", content: "Falhas, bloqueios e lentidões registradas no sistema." },
    ],
  }),
  component: LogPage,
});

/** types.ts ainda não conhece a tabela do log. */
const db = supabase as unknown as SupabaseClient;

type Linha = {
  id: number;
  created_at: string;
  last_at: string;
  origem: "tela" | "servidor";
  tipo: TipoLog;
  tela: string;
  acao: string;
  detalhe: string | null;
  duracao_ms: number | null;
  vezes: number;
  user_id: string | null;
  extra: { aparelho?: string; caminho?: string; status?: number };
};

const LIMITE = 1000;
const PERIODOS = [
  { dias: 1, label: "24 horas" },
  { dias: 7, label: "7 dias" },
  { dias: 30, label: "30 dias" },
];
const TIPOS: Record<TipoLog, { label: string; cor: string }> = {
  erro: { label: "Erro", cor: "bg-destructive text-destructive-foreground" },
  bloqueio: { label: "Bloqueio", cor: "bg-warning text-warning-foreground" },
  lento: { label: "Lento", cor: "bg-secondary text-secondary-foreground" },
};
const TELAS: Record<string, string> = {
  "/": "Painel",
  "/auth": "Login",
  "/pdv": "Nova venda",
  "/pedidos": "Pedidos",
  "/vendas": "Histórico de vendas",
  "/produtos": "Produtos",
  "/chat": "Chat",
  "/pipeline": "Pipeline",
  "/automacoes": "Automações",
  "/clientes": "Clientes",
  "/entregas": "Fila de entregas",
  "/rastreio": "Rastreio",
  "/entregador": "Minha rota",
  "/entregas-dashboard": "Desempenho",
  "/financeiro": "Financeiro",
  "/marketing": "Marketing",
  "/relatorios": "Relatórios",
  "/usuarios": "Usuários",
  "/integracoes": "Integrações",
  "/configuracoes": "Configurações",
  "/log-de-erros": "Log de erros",
};

const hora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Recife",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

function LogPage() {
  const { isAdmin } = useAuth();
  const [dias, setDias] = useState(7);
  const [tipo, setTipo] = useState<TipoLog | "todos">("todos");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<number | null>(null);

  const {
    data: linhas = [],
    error,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["error-log", dias],
    enabled: isAdmin,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("error_log")
        .select(
          "id, created_at, last_at, origem, tipo, tela, acao, detalhe, duracao_ms, vezes, user_id, extra",
        )
        .gte("last_at", new Date(Date.now() - dias * 86_400_000).toISOString())
        .order("last_at", { ascending: false })
        .limit(LIMITE);
      if (error) throw error;
      return data as Linha[];
    },
  });

  const { data: nomes } = useQuery({
    queryKey: ["error-log-nomes"],
    enabled: isAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name");
      if (error) throw error;
      return new Map(data.map((p) => [p.id, p.full_name]));
    },
  });

  const quem = (l: Linha) =>
    l.origem === "servidor" ? "Servidor" : (l.user_id && nomes?.get(l.user_id)) || "Sem nome";
  const onde = (l: Linha) => TELAS[l.tela] ?? l.tela;

  const total = useMemo(() => {
    const t = { erro: 0, bloqueio: 0, lento: 0 };
    for (const l of linhas) t[l.tipo] += l.vezes;
    return t;
  }, [linhas]);

  const termo = busca.trim().toLowerCase();
  const visiveis = linhas.filter(
    (l) =>
      (tipo === "todos" || l.tipo === tipo) &&
      (!termo ||
        `${l.acao} ${l.detalhe ?? ""} ${onde(l)} ${quem(l)}`.toLowerCase().includes(termo)),
  );

  const texto = (l: Linha) =>
    [
      `[${TIPOS[l.tipo].label}] ${l.acao}`,
      l.detalhe,
      `Tela: ${onde(l)} · Quem: ${quem(l)} · ${l.vezes}x`,
      `De ${hora(l.created_at)} até ${hora(l.last_at)}`,
      [l.extra.caminho, l.extra.status, l.extra.aparelho].filter(Boolean).join(" · "),
    ]
      .filter(Boolean)
      .join("\n");

  const copiar = async (l: Linha) => {
    try {
      await navigator.clipboard.writeText(texto(l));
      toast.success("Erro copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };

  const baixar = () => {
    // aspas dobradas e apóstrofo na frente de fórmula: planilha não executa nada
    const cel = (v: unknown) => {
      const s = String(v ?? "");
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
    };
    const csv = [
      ["Último", "Primeiro", "Tipo", "Ação", "Detalhe", "Tela", "Quem", "Vezes", "Aparelho"],
      ...visiveis.map((l) => [
        hora(l.last_at),
        hora(l.created_at),
        TIPOS[l.tipo].label,
        l.acao,
        l.detalhe,
        onde(l),
        quem(l),
        l.vezes,
        l.extra.aparelho,
      ]),
    ]
      .map((r) => r.map(cel).join(";"))
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    a.download = "log-de-erros-vieira.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <AppShell
      title="Log de erros"
      subtitle="O que falhou, foi bloqueado ou demorou no sistema"
      actions={
        <>
          <Button variant="outline" size="sm" disabled={!visiveis.length} onClick={baixar}>
            <Download className="mr-1.5 size-4" /> Baixar
          </Button>
          <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()}>
            <RefreshCw className={`mr-1.5 size-4 ${isFetching ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        </>
      }
    >
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Metric label="Erros" value={String(total.erro)} hint="Algo falhou" />
        <Metric label="Bloqueios" value={String(total.bloqueio)} hint="Uma regra recusou" />
        <Metric label="Lentidões" value={String(total.lento)} hint="Demorou demais" />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {PERIODOS.map((p) => (
            <Button
              key={p.dias}
              size="sm"
              variant={dias === p.dias ? "default" : "outline"}
              onClick={() => setDias(p.dias)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <select
          aria-label="Tipo"
          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          value={tipo}
          onChange={(e) => setTipo(e.target.value as TipoLog | "todos")}
        >
          <option value="todos">Todos os tipos</option>
          <option value="erro">Só erros</option>
          <option value="bloqueio">Só bloqueios</option>
          <option value="lento">Só lentidões</option>
        </select>
        <Input
          aria-label="Buscar"
          className="h-8 min-w-48 flex-1 sm:max-w-xs"
          placeholder="Buscar erro, tela ou pessoa"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
      </div>

      <div className="panel divide-y divide-border overflow-hidden">
        {error ? (
          <p className="p-6 text-center text-sm text-destructive">
            Não foi possível carregar o log: {(error as Error).message}
          </p>
        ) : visiveis.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {isLoading ? "Carregando…" : "Nada registrado com esses filtros."}
          </p>
        ) : (
          visiveis.map((l) => (
            <div key={l.id}>
              <button
                type="button"
                aria-expanded={aberta === l.id}
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/50"
                onClick={() => setAberta(aberta === l.id ? null : l.id)}
              >
                <Badge className={`mt-0.5 shrink-0 border-transparent ${TIPOS[l.tipo].cor}`}>
                  {TIPOS[l.tipo].label}
                </Badge>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">
                    {l.acao}
                    {l.vezes > 1 && (
                      <span className="ml-2 text-xs text-muted-foreground">{l.vezes} vezes</span>
                    )}
                  </span>
                  <span
                    className={`block text-sm text-muted-foreground ${aberta === l.id ? "break-words" : "truncate"}`}
                  >
                    {l.detalhe}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {hora(l.last_at)} · {onde(l)} · {quem(l)}
                  </span>
                </span>
                <ChevronDown
                  className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform ${aberta === l.id ? "rotate-180" : ""}`}
                />
              </button>
              {aberta === l.id && (
                <div className="flex flex-wrap items-end justify-between gap-3 bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                  <div className="space-y-0.5">
                    <p>Primeira vez: {hora(l.created_at)}</p>
                    {l.extra.aparelho && <p>Aparelho: {l.extra.aparelho}</p>}
                    {l.extra.caminho && (
                      <p>
                        Técnico: {l.extra.caminho}
                        {l.extra.status ? ` (${l.extra.status})` : ""}
                      </p>
                    )}
                    {!!l.duracao_ms && <p>Tempo: {(l.duracao_ms / 1000).toFixed(1)} s</p>}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void copiar(l)}>
                    <Copy className="mr-1.5 size-3.5" /> Copiar
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        O log guarda 30 dias e não registra senha, telefone nem e-mail.
        {linhas.length === LIMITE && ` Mostrando os ${LIMITE} registros mais recentes.`}
      </p>
    </AppShell>
  );
}
