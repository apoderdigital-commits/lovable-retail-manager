import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowDown, ArrowUp, MessageCircle, Plus, Settings2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { BuscaCliente } from "@/components/crm-busca-cliente";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import {
  abrirConversa,
  db,
  haQuanto,
  NEGOCIO,
  nomeDoNegocio,
  telefone,
  useEtapas,
  type ClienteCurto,
  type Etapa,
  type Negocio,
} from "@/lib/crm";
import { brl } from "@/lib/format";

export const Route = createFileRoute("/pipeline")({
  head: () => ({
    meta: [
      { title: "Pipeline — Vieira Perfumes" },
      { name: "description", content: "Negociações com clientes, etapa por etapa." },
    ],
  }),
  component: PipelinePage,
});

const FINAIS_DIAS = 30;
const CHAVE = ["crm-negocios"];
const seletor = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

function PipelinePage() {
  const qc = useQueryClient();
  const { isAdmin } = useAuth();
  const { data: etapas = [], error: erroEtapas } = useEtapas();
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<Negocio | "novo" | null>(null);
  const [editandoEtapas, setEditandoEtapas] = useState(false);
  const [sobre, setSobre] = useState<string | null>(null);

  const abertas = etapas.filter((e) => e.kind === "open").map((e) => e.id);
  const {
    data: negocios = [],
    error,
    isLoading,
  } = useQuery({
    queryKey: [...CHAVE, abertas.join()],
    enabled: etapas.length > 0,
    refetchInterval: 20_000,
    queryFn: async () => {
      const desde = new Date(Date.now() - FINAIS_DIAS * 86_400_000).toISOString();
      const { data, error } = await db
        .from("crm_deals")
        .select(NEGOCIO)
        .or(`stage_id.in.(${abertas.join()}),moved_at.gte.${desde}`)
        .order("moved_at", { ascending: false })
        .limit(1000);
      if (error) throw error;
      return data as unknown as Negocio[];
    },
  });

  const mover = useMutation({
    mutationFn: async ({ id, etapa }: { id: string; etapa: string }) => {
      const { error } = await db.from("crm_deals").update({ stage_id: etapa }).eq("id", id);
      if (error) throw error;
    },
    // o card anda na hora; se o banco recusar, a lista recarregada desfaz
    onMutate: ({ id, etapa }) => {
      qc.setQueriesData<Negocio[]>({ queryKey: CHAVE }, (l) =>
        l?.map((n) =>
          n.id === id ? { ...n, stage_id: etapa, moved_at: new Date().toISOString() } : n,
        ),
      );
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => qc.invalidateQueries({ queryKey: CHAVE }),
  });

  const termo = busca.trim().toLowerCase();
  const digitos = termo.replace(/\D/g, "");
  const visiveis = negocios.filter(
    (n) =>
      !termo ||
      nomeDoNegocio(n).toLowerCase().includes(termo) ||
      (digitos.length >= 4 &&
        `${n.customers?.phone ?? ""}${n.crm_chats?.phone ?? ""}`
          .replace(/\D/g, "")
          .includes(digitos)),
  );
  const falha = (erroEtapas ?? error) as Error | null;

  return (
    <AppShell
      title="Pipeline"
      subtitle="Arraste o card para mudar de etapa"
      actions={
        <>
          {isAdmin && (
            <Button variant="outline" size="sm" onClick={() => setEditandoEtapas(true)}>
              <Settings2 className="mr-1.5 size-4" /> Etapas
            </Button>
          )}
          <Button size="sm" onClick={() => setAberto("novo")}>
            <Plus className="mr-1.5 size-4" /> Novo card
          </Button>
        </>
      }
    >
      <Input
        aria-label="Buscar card"
        className="mb-3 sm:max-w-xs"
        placeholder="Buscar por nome ou telefone"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      {falha && (
        <p className="panel mb-3 p-4 text-sm text-destructive">
          Não foi possível carregar a pipeline: {falha.message}
        </p>
      )}
      <div className="flex gap-3 overflow-x-auto pb-3">
        {etapas.map((e) => {
          const cards = visiveis.filter((n) => n.stage_id === e.id);
          const total = cards.reduce((s, n) => s + Number(n.value), 0);
          return (
            <section
              key={e.id}
              aria-label={e.name}
              className={`flex w-72 shrink-0 flex-col rounded-xl border bg-muted/40 ${
                sobre === e.id ? "border-primary" : "border-border"
              }`}
              onDragOver={(ev) => {
                ev.preventDefault();
                setSobre(e.id);
              }}
              onDragLeave={() => setSobre((s) => (s === e.id ? null : s))}
              onDrop={(ev) => {
                ev.preventDefault();
                setSobre(null);
                const id = ev.dataTransfer.getData("text/plain");
                const n = negocios.find((x) => x.id === id);
                if (n && n.stage_id !== e.id) mover.mutate({ id, etapa: e.id });
              }}
            >
              <header
                className="rounded-t-xl border-t-4 px-3 pb-2 pt-2.5"
                style={{ borderTopColor: e.color }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="truncate text-sm font-semibold">{e.name}</h2>
                  <Badge variant="secondary">{cards.length}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {brl(total)}
                  {e.kind !== "open" && ` · últimos ${FINAIS_DIAS} dias`}
                </p>
              </header>
              <div className="flex max-h-[calc(100dvh-19rem)] min-h-28 flex-col gap-2 overflow-y-auto p-2">
                {cards.map((n) => (
                  <Card key={n.id} n={n} onOpen={() => setAberto(n)} />
                ))}
                {cards.length === 0 && (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    {isLoading ? "Carregando…" : "Nenhum card"}
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {aberto && (
        <CardDialog
          key={aberto === "novo" ? "novo" : aberto.id}
          negocio={aberto === "novo" ? null : aberto}
          etapas={etapas}
          podeApagar={isAdmin}
          onClose={() => setAberto(null)}
        />
      )}
      {editandoEtapas && <EtapasDialog etapas={etapas} onClose={() => setEditandoEtapas(false)} />}
    </AppShell>
  );
}

function Card({ n, onOpen }: { n: Negocio; onOpen: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("text/plain", n.id)}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && onOpen()}
      className="cursor-grab rounded-lg border border-border bg-card p-3 text-left shadow-sm hover:border-primary/40"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{nomeDoNegocio(n)}</p>
        <span className="shrink-0 text-xs text-muted-foreground">{haQuanto(n.moved_at)}</span>
      </div>
      {n.crm_chats?.last_text && (
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{n.crm_chats.last_text}</p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">
          {Number(n.value) > 0 ? brl(Number(n.value)) : ""}
        </span>
        <span className="flex items-center gap-1.5">
          {n.crm_chats?.needs_human && (
            <Badge className="border-transparent bg-warning text-warning-foreground">
              Precisa de atendente
            </Badge>
          )}
          {n.chat_id && (
            <Link
              to="/chat"
              search={{ c: n.chat_id }}
              aria-label="Abrir conversa"
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-primary hover:bg-muted"
              onClick={(e) => e.stopPropagation()}
            >
              <MessageCircle className="size-4" />
              {!!n.crm_chats?.unread && <strong>{n.crm_chats.unread}</strong>}
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}

function CardDialog({
  negocio,
  etapas,
  podeApagar,
  onClose,
}: {
  negocio: Negocio | null;
  etapas: Etapa[];
  podeApagar: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const navigate = Route.useNavigate();
  const [cliente, setCliente] = useState<ClienteCurto | null>(negocio?.customers ?? null);
  const [titulo, setTitulo] = useState(negocio?.title ?? "");
  const [valor, setValor] = useState(
    negocio && Number(negocio.value) ? String(negocio.value).replace(".", ",") : "",
  );
  const [etapa, setEtapa] = useState(negocio?.stage_id ?? etapas[0]?.id ?? "");
  const [notas, setNotas] = useState(negocio?.notes ?? "");
  const [apagando, setApagando] = useState(false);

  const pronto = () => {
    void qc.invalidateQueries({ queryKey: CHAVE });
    void qc.invalidateQueries({ queryKey: ["crm-negocio-chat"] });
    onClose();
  };
  const salvar = useMutation({
    mutationFn: async () => {
      const n = Number(valor.trim().replace(/\./g, "").replace(",", ".") || 0);
      if (!Number.isFinite(n) || n < 0) throw new Error("Confira o valor.");
      if (!cliente && !titulo.trim() && !negocio?.chat_id) {
        throw new Error("Escolha um cliente ou escreva um nome para o card.");
      }
      const campos = {
        customer_id: cliente?.id ?? null,
        title: titulo.trim() || null,
        value: n,
        stage_id: etapa,
        notes: notas.trim() || null,
      };
      const { error } = negocio
        ? await db.from("crm_deals").update(campos).eq("id", negocio.id)
        : await db.from("crm_deals").insert(campos);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(negocio ? "Card salvo" : "Card criado");
      pronto();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const apagar = useMutation({
    mutationFn: async () => {
      const { error } = await db.from("crm_deals").delete().eq("id", negocio!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Card apagado");
      pronto();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const conversar = useMutation({
    mutationFn: async () => {
      if (negocio?.chat_id) return negocio.chat_id;
      const id = await abrirConversa({ cliente: cliente!.id });
      // liga o card à conversa, para as automações acharem os dois
      if (negocio) await db.from("crm_deals").update({ chat_id: id }).eq("id", negocio.id);
      return id;
    },
    onSuccess: (c) => void navigate({ to: "/chat", search: { c } }),
    onError: (e: Error) => toast.error(e.message),
  });
  const idVenda = cliente?.id ?? negocio?.crm_chats?.customer_id;

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{negocio ? nomeDoNegocio(negocio) : "Novo card"}</DialogTitle>
          <DialogDescription>
            {negocio?.crm_chats ? telefone(negocio.crm_chats.phone) : "Uma negociação em andamento"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Cliente</Label>
            <BuscaCliente value={cliente} onChange={setCliente} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-titulo">Nome do card (opcional)</Label>
            <Input
              id="card-titulo"
              maxLength={80}
              placeholder="Ex.: kit para presente"
              value={titulo}
              onChange={(e) => setTitulo(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="card-etapa">Etapa</Label>
              <select
                id="card-etapa"
                className={seletor}
                value={etapa}
                onChange={(e) => setEtapa(e.target.value)}
              >
                {etapas.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="card-valor">Valor (R$)</Label>
              <Input
                id="card-valor"
                inputMode="decimal"
                placeholder="0,00"
                value={valor}
                onChange={(e) => setValor(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-notas">Anotações</Label>
            <Textarea
              id="card-notas"
              rows={3}
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
            />
          </div>
          {negocio && (
            <div className="flex flex-wrap gap-2">
              {(negocio.chat_id || cliente) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={conversar.isPending}
                  onClick={() => conversar.mutate()}
                >
                  <MessageCircle className="mr-1.5 size-4" /> Abrir conversa
                </Button>
              )}
              {idVenda && (
                <Button variant="outline" size="sm" asChild>
                  <Link to="/pdv" search={{ cliente: idVenda }}>
                    Lançar venda
                  </Link>
                </Button>
              )}
              {podeApagar && (
                <Button
                  variant={apagando ? "destructive" : "ghost"}
                  size="sm"
                  disabled={apagar.isPending}
                  onClick={() => (apagando ? apagar.mutate() : setApagando(true))}
                >
                  <Trash2 className="mr-1.5 size-4" />
                  {apagando ? "Confirmar: apagar card" : "Apagar"}
                </Button>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button disabled={salvar.isPending || !etapa} onClick={() => salvar.mutate()}>
            {negocio ? "Salvar" : "Criar card"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EtapasDialog({ etapas, onClose }: { etapas: Etapa[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [lista, setLista] = useState<Etapa[]>(etapas);
  const abertas = lista.filter((e) => e.kind === "open");
  const finais = lista.filter((e) => e.kind !== "open");

  const mudar = (id: string, c: Partial<Etapa>) =>
    setLista((l) => l.map((e) => (e.id === id ? { ...e, ...c } : e)));
  const trocar = (i: number, d: number) => {
    const a = [...abertas];
    const [x] = a.splice(i, 1);
    if (x) a.splice(i + d, 0, x);
    setLista([...a, ...finais]);
  };

  const salvar = useMutation({
    mutationFn: async () => {
      if (lista.some((e) => !e.name.trim())) throw new Error("Toda etapa precisa de um nome.");
      const saiu = etapas.filter((e) => !lista.some((l) => l.id === e.id));
      for (const e of saiu) {
        const { error } = await db.from("crm_stages").delete().eq("id", e.id);
        if (error) {
          throw new Error(
            error.code === "23503"
              ? `"${e.name}" ainda tem cards. Mova os cards para outra etapa antes de apagar.`
              : error.message,
          );
        }
      }
      for (const [i, e] of [...abertas, ...finais].entries()) {
        const campos = {
          name: e.name.trim(),
          color: e.color,
          position: e.kind === "open" ? i + 1 : e.kind === "won" ? 100 : 101,
        };
        const { error } = e.id.startsWith("nova-")
          ? await db.from("crm_stages").insert(campos)
          : await db.from("crm_stages").update(campos).eq("id", e.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success("Etapas salvas");
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["crm-etapas"] });
      void qc.invalidateQueries({ queryKey: CHAVE });
    },
  });

  const linha = (e: Etapa, i: number) => (
    <div key={e.id} className="flex items-center gap-2">
      <input
        type="color"
        aria-label={`Cor de ${e.name}`}
        className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-background p-1"
        value={e.color}
        onChange={(ev) => mudar(e.id, { color: ev.target.value })}
      />
      <Input
        aria-label="Nome da etapa"
        maxLength={40}
        value={e.name}
        onChange={(ev) => mudar(e.id, { name: ev.target.value })}
      />
      {e.kind === "open" && (
        <>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label="Subir"
            disabled={i === 0}
            onClick={() => trocar(i, -1)}
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label="Descer"
            disabled={i === abertas.length - 1}
            onClick={() => trocar(i, 1)}
          >
            <ArrowDown className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            aria-label={`Apagar ${e.name}`}
            disabled={abertas.length === 1}
            onClick={() => setLista((l) => l.filter((x) => x.id !== e.id))}
          >
            <Trash2 className="size-4" />
          </Button>
        </>
      )}
    </div>
  );

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Etapas da pipeline</DialogTitle>
          <DialogDescription>
            Conversa nova entra na primeira etapa. Pedido lançado leva o card para a venda feita.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {abertas.map(linha)}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setLista([
                ...abertas,
                {
                  id: `nova-${crypto.randomUUID()}`,
                  name: "",
                  color: "#64748b",
                  position: 0,
                  kind: "open",
                },
                ...finais,
              ])
            }
          >
            <Plus className="mr-1.5 size-4" /> Nova etapa
          </Button>
          <p className="pt-3 text-xs font-medium text-muted-foreground">Etapas finais</p>
          {finais.map(linha)}
        </div>
        <DialogFooter>
          <Button disabled={salvar.isPending} onClick={() => salvar.mutate()}>
            Salvar etapas
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
