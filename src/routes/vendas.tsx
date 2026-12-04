import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Ban,
  Banknote,
  CreditCard,
  ListFilter,
  MessageSquare,
  Printer,
  QrCode,
  Receipt as ReceiptIcon,
  Search,
  Store,
  Truck,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  addDaysISO,
  brl,
  dateTime,
  dayEnd,
  dayStart,
  monthStartISO,
  todayISO,
} from "@/lib/format";
import { ReceiptSheet } from "@/components/receipt/ReceiptSheet";
import { ExchangeDialog, type ExchangeSale } from "@/components/exchange-dialog";
import { MultiSelect } from "@/components/ui/multi-select";
import { useAuth } from "@/hooks/useAuth";
import type { Database } from "@/integrations/supabase/types";

export const Route = createFileRoute("/vendas")({
  head: () => ({
    meta: [
      { title: "Histórico de Vendas — Vieira Perfumes" },
      {
        name: "description",
        content: "Todas as vendas registradas, com opção de cancelar e imprimir o recibo.",
      },
    ],
  }),
  component: SalesHistoryPage,
});

// limites dos resumos sempre no dia de Recife, não no fuso do aparelho
const at = (day: string) => new Date(dayStart(day));
// segunda-feira como início da semana
function weekStartISO(today: string) {
  const dow = new Date(`${today}T12:00:00-03:00`).getUTCDay();
  return addDaysISO(today, dow === 0 ? -6 : 1 - dow);
}

type Status = Database["public"]["Enums"]["order_status"];

const STATUS_OPTIONS: { value: Status; label: string }[] = [
  { value: "new", label: "Novo" },
  { value: "picked", label: "Separado" },
  { value: "on_route", label: "Em rota" },
  { value: "delivered", label: "Entregue" },
  { value: "scheduled", label: "Agendado" },
  { value: "not_delivered", label: "Não entregue" },
  { value: "cancelled", label: "Cancelada" },
];
const NOT_CANCELLED = STATUS_OPTIONS.map((o) => o.value).filter((v) => v !== "cancelled");

const KIND_OPTIONS = [
  { value: "balcao", label: "Balcão" },
  { value: "entrega", label: "Entrega" },
];

const PAYMENT_OPTIONS = [
  { value: "dinheiro", label: "Dinheiro" },
  { value: "pix", label: "Pix" },
  { value: "débito", label: "Cartão débito" },
  { value: "crédito", label: "Cartão crédito" },
  { value: "boleto", label: "Boleto" },
];

type Filters = {
  seller: string | null; // vendedor logado (não admin) só vê as dele
  sellers: string[];
  statuses: string[];
  kinds: string[];
  payments: string[];
};

// Todos os filtros valem juntos (E): vendedor X + Cancelada = só as canceladas
// do vendedor X. Dentro do mesmo filtro, marcar vários vale "um ou outro".
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { eq: any; in: any; is: any; not: any; or: any }>(q: Q, f: Filters): Q {
  if (f.seller) q = q.eq("seller_id", f.seller);
  else if (f.sellers.length > 0) q = q.in("seller_id", f.sellers);
  if (f.statuses.length > 0) q = q.in("status", f.statuses);
  // marcar balcão e entrega juntos é o mesmo que não filtrar
  if (f.kinds.length === 1) {
    q = f.kinds[0] === "entrega" ? q.not("delivery_address", "is", null) : q.is("delivery_address", null);
  }
  // pagamento dividido: entra se qualquer uma das duas formas bater
  if (f.payments.length > 0) {
    const list = f.payments.map((p) => `"${p}"`).join(",");
    q = q.or(`payment_method.in.(${list}),payment_method_2.in.(${list})`);
  }
  return q;
}

// O Supabase devolve no máximo 1000 linhas por consulta. Antes a lista parava
// nas 300 mais recentes e o resumo do mês contava só o que estava nelas — por
// isso o número de vendas não batia com o Painel. Aqui busca página por página.
async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const size = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < size) return out;
  }
}

// lista grande de ids não cabe numa URL só: consulta em lotes
async function inChunks<T>(ids: string[], run: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const size = 25;
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await run(ids.slice(i, i + size))));
  return out;
}

function paymentIcon(method: string) {
  const m = method.toLowerCase();
  if (m === "dinheiro") return Banknote;
  if (m === "pix") return QrCode;
  if (m === "boleto") return ReceiptIcon;
  return CreditCard;
}

function SalesHistoryPage() {
  const qc = useQueryClient();
  const { isAdmin, user } = useAuth();
  // vendedor vê só as vendas que ele fez; admin vê todas
  const onlyMine = !isAdmin && user ? user.id : null;
  const [term, setTerm] = useState("");
  const [sellerFilter, setSellerFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [kindFilter, setKindFilter] = useState<string[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<string[]>([]);
  // período da lista: começa no mês corrente, pra lista e resumo baterem
  const [from, setFrom] = useState(monthStartISO());
  const [to, setTo] = useState(todayISO());
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [printingId, setPrintingId] = useState<string | null>(null);
  const [exchanging, setExchanging] = useState<ExchangeSale | null>(null);

  const filters: Filters = {
    seller: onlyMine,
    sellers: sellerFilter,
    statuses: statusFilter,
    kinds: kindFilter,
    payments: paymentFilter,
  };
  const hasFilters =
    sellerFilter.length + statusFilter.length + kindFilter.length + paymentFilter.length > 0;
  const clearFilters = () => {
    setSellerFilter([]);
    setStatusFilter([]);
    setKindFilter([]);
    setPaymentFilter([]);
  };

  // lista: o período inteiro, sem corte, com todos os filtros aplicados no banco
  const { data: sales = [], isLoading } = useQuery({
    queryKey: ["sales-history", from, to, filters],
    queryFn: () =>
      fetchAll((a, b) => {
        let q = supabase
          .from("sales")
          .select("*, customers(name, phone, customer_type)")
          .order("created_at", { ascending: false })
          .order("id")
          .range(a, b);
        if (from) q = q.gte("created_at", dayStart(from));
        if (to) q = q.lte("created_at", dayEnd(to));
        return applyFilters(q, filters);
      }),
  });

  // resumo (Hoje/Ontem/Semana/Mês): consulta própria, independente do período
  // da lista. Segue os filtros; sem filtro de situação, vale a regra do
  // faturamento (cancelada não conta).
  const { data: summaryRows = [] } = useQuery({
    queryKey: ["sales-history-summary", filters],
    queryFn: () => {
      const today = todayISO();
      const start = [weekStartISO(today), monthStartISO(), addDaysISO(today, -1)].sort()[0]!;
      return fetchAll((a, b) => {
        let q = supabase
          .from("sales")
          .select("total, created_at")
          .gte("created_at", dayStart(start))
          .order("id")
          .range(a, b);
        q = applyFilters(q, filters);
        if (statusFilter.length === 0) q = q.in("status", NOT_CANCELLED);
        return q;
      });
    },
  });

  const saleIds = useMemo(() => sales.map((s) => s.id), [sales]);

  const itemsQuery = useQuery({
    queryKey: ["sales-history-item-counts", saleIds],
    enabled: saleIds.length > 0,
    queryFn: async () => {
      const rows = await inChunks(saleIds, (chunk) =>
        fetchAll((from, to) => supabase
          .from("sale_items")
          .select("sale_id")
          .in("sale_id", chunk)
          .order("id")
          .range(from, to)),
      );
      const map = new Map<string, number>();
      for (const row of rows) map.set(row.sale_id, (map.get(row.sale_id) ?? 0) + 1);
      return map;
    },
  });

  // trocas já feitas, pra marcar a venda e mostrar o registro no hover
  const exchangesQuery = useQuery({
    queryKey: ["sale-exchanges", saleIds],
    enabled: saleIds.length > 0,
    queryFn: async () => {
      const data = await inChunks(saleIds, (chunk) =>
        fetchAll((from, to) => supabase
          .from("sale_exchanges")
          .select("sale_id, kind, returned_name, returned_qty, given_name, given_qty, difference, created_at")
          .in("sale_id", chunk)
          .order("created_at")
          .order("id")
          .range(from, to)),
      );
      const KIND: Record<string, string> = { troca: "Troca", defeito: "Defeito", fragrancia: "Fragrância" };
      const map = new Map<string, string[]>();
      for (const e of data as {
        sale_id: string;
        kind: string;
        returned_name: string;
        returned_qty: number;
        given_name: string;
        given_qty: number;
        difference: number;
        created_at: string;
      }[]) {
        const diff = Number(e.difference);
        const line =
          `${dateTime(e.created_at)} · ${KIND[e.kind] ?? e.kind}: ` +
          `${e.returned_qty}x ${e.returned_name} → ${e.given_qty}x ${e.given_name}` +
          (diff > 0 ? ` (cliente pagou ${brl(diff)})` : diff < 0 ? ` (loja devolveu ${brl(-diff)})` : "");
        map.set(e.sale_id, [...(map.get(e.sale_id) ?? []), line]);
      }
      return map;
    },
  });

  const { data: sellers = [] } = useQuery({
    queryKey: ["profiles-sellers"],
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name, email");
      if (error) throw error;
      return data;
    },
  });
  const sellerMap = useMemo(
    () => new Map(sellers.map((p) => [p.id, p.full_name || p.email || "—"])),
    [sellers],
  );

  const transition = useMutation({
    mutationFn: async (input: { id: string; reason: string }) => {
      const { error } = await supabase.rpc("transition_sale", {
        p_sale: input.id,
        p_to: "cancelled",
        p_reason: input.reason,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Venda cancelada");
      setCancelling(null);
      setReason("");
      qc.invalidateQueries({ queryKey: ["sales-history"] });
      qc.invalidateQueries({ queryKey: ["sales-history-summary"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["reports"] });
    },
    // a mensagem vem pronta do banco, em português
    onError: (e: Error) => toast.error(e.message),
  });

  const sellerOptions = sellers.map((p) => ({
    value: p.id,
    label: p.full_name || p.email || "—",
  }));

  const filtered = sales.filter((s) => {
    if (!term.trim()) return true;
    const name = s.customers?.name ?? "";
    const phone = s.customers?.phone ?? "";
    return `${name} ${phone} ${s.sale_number}`.toLowerCase().includes(term.toLowerCase());
  });
  const cancelledCount = filtered.filter((s) => s.status === "cancelled").length;
  const filteredTotal = filtered
    .filter((s) => s.status !== "cancelled")
    .reduce((acc, s) => acc + Number(s.total), 0);

  const summary = useMemo(() => {
    const today = todayISO();
    const todayStart = at(today);
    const tomorrowStart = at(addDaysISO(today, 1));
    const yesterdayStart = at(addDaysISO(today, -1));
    const weekStart = at(weekStartISO(today));
    const monthStart = at(monthStartISO());

    const bucket = (a: Date, b: Date) => {
      const list = summaryRows.filter((s) => {
        const t = new Date(s.created_at);
        return t >= a && t < b;
      });
      return { count: list.length, total: list.reduce((acc, s) => acc + Number(s.total), 0) };
    };

    return {
      hoje: bucket(todayStart, tomorrowStart),
      ontem: bucket(yesterdayStart, todayStart),
      semana: bucket(weekStart, tomorrowStart),
      mes: bucket(monthStart, tomorrowStart),
    };
  }, [summaryRows]);

  // o número de cima conta tudo que está na lista; as canceladas aparecem
  // separadas pra ficar claro por que difere do resumo e do Painel
  const subtitle = isLoading
    ? "Carregando..."
    : `${filtered.length} venda(s) na lista` +
      (cancelledCount > 0 && statusFilter.length !== 1
        ? ` · ${filtered.length - cancelledCount} válida(s), ${cancelledCount} cancelada(s)`
        : "") +
      (cancelledCount < filtered.length ? ` · ${brl(filteredTotal)}` : "");

  return (
    <AppShell title="Histórico de Vendas" subtitle={subtitle}>
      {(itemsQuery.isError || exchangesQuery.isError) && (
        <div role="alert" className="panel mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
          <p>Não foi possível atualizar os itens ou as trocas das vendas.</p>
          <Button
            variant="outline"
            disabled={itemsQuery.isFetching || exchangesQuery.isFetching}
            onClick={() => {
              if (itemsQuery.isError) void itemsQuery.refetch();
              if (exchangesQuery.isError) void exchangesQuery.refetch();
            }}
          >
            Tentar novamente
          </Button>
        </div>
      )}
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border bg-muted/40 px-4 py-3 text-sm">
          <SummaryStat label="Hoje" count={summary.hoje.count} total={summary.hoje.total} />
          <SummaryStat label="Ontem" count={summary.ontem.count} total={summary.ontem.total} />
          <SummaryStat label="Esta semana" count={summary.semana.count} total={summary.semana.total} />
          <SummaryStat label="Este mês" count={summary.mes.count} total={summary.mes.total} />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-40 flex-1 items-center gap-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              className="w-full max-w-xs bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              placeholder="Buscar por cliente, telefone ou número"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
          </div>
          {isAdmin && (
            <MultiSelect
              options={sellerOptions}
              selected={sellerFilter}
              onChange={setSellerFilter}
              placeholder="Vendedor"
              allLabel="Todos os vendedores"
              icon={<User className="size-3.5" />}
            />
          )}
          <MultiSelect
            options={STATUS_OPTIONS}
            selected={statusFilter}
            onChange={setStatusFilter}
            placeholder="Situação"
            allLabel="Todas as situações"
            icon={<ListFilter className="size-3.5" />}
          />
          <MultiSelect
            options={KIND_OPTIONS}
            selected={kindFilter}
            onChange={setKindFilter}
            placeholder="Tipo"
            allLabel="Balcão e entrega"
            icon={<Store className="size-3.5" />}
          />
          <MultiSelect
            options={PAYMENT_OPTIONS}
            selected={paymentFilter}
            onChange={setPaymentFilter}
            placeholder="Pagamento"
            allLabel="Todas as formas"
            icon={<CreditCard className="size-3.5" />}
          />
          {hasFilters && (
            <Button variant="ghost" size="sm" className="h-9 gap-1" onClick={clearFilters}>
              <X className="size-3.5" /> Limpar filtros
            </Button>
          )}
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span>De</span>
            <input
              type="date"
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm text-foreground"
              value={from}
              max={to || undefined}
              onChange={(e) => setFrom(e.target.value)}
            />
            <span>até</span>
            <input
              type="date"
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm text-foreground"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </div>
          {(from !== monthStartISO() || to !== todayISO()) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-9"
              onClick={() => {
                setFrom(monthStartISO());
                setTo(todayISO());
              }}
            >
              Este mês
            </Button>
          )}
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Código</TableHead>
              <TableHead>Data</TableHead>
              <TableHead>Cliente</TableHead>
              <TableHead>Vendedor</TableHead>
              <TableHead>Itens</TableHead>
              <TableHead className="text-right">Valor</TableHead>
              <TableHead className="text-center">Tipo</TableHead>
              <TableHead className="text-center">Obs.</TableHead>
              <TableHead className="text-right">Ações</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((s) => {
              const PaymentIcon = paymentIcon(s.payment_method);
              const cancelled = s.status === "cancelled";
              // balcão: o vendedor que fez cancela (admin também), mesmo já
              // concluída — o estoque volta pra prateleira. Entrega: só admin,
              // e só antes de entregue. A regra de verdade está no banco.
              const balcao = !s.delivery_address && !s.courier_id && !s.route_id;
              const podeCancel =
                !cancelled &&
                (balcao
                  ? isAdmin || s.seller_id === user?.id
                  : isAdmin && s.status !== "delivered");
              const items = itemsQuery.data ? (itemsQuery.data.get(s.id) ?? 0) : null;
              const exchanges = exchangesQuery.data?.get(s.id);

              return (
                <TableRow key={s.id} className={cancelled ? "opacity-50" : undefined}>
                  <TableCell className="font-medium">
                    #{s.sale_number}
                    {cancelled && (
                      <Badge variant="destructive" className="ml-2 align-middle text-[10px]">
                        Cancelada
                      </Badge>
                    )}
                    {exchanges && (
                      <Badge
                        variant="secondary"
                        className="ml-2 align-middle text-[10px]"
                        title={exchanges.join("\n")}
                      >
                        Troca
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{dateTime(s.created_at)}</TableCell>
                  <TableCell>
                    <p className="font-medium">{s.customers?.name ?? "—"}</p>
                    {s.customers?.phone && (
                      <p className="text-xs text-muted-foreground">{s.customers.phone}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {s.seller_id ? (sellerMap.get(s.seller_id) ?? "—") : "—"}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {items === null ? "—" : `${items} ${items === 1 ? "item" : "itens"}`}
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="inline-flex items-center justify-end gap-1.5 font-medium">
                      <PaymentIcon className="size-3.5 text-muted-foreground" />
                      {brl(Number(s.total))}
                    </span>
                  </TableCell>
                  <TableCell className="text-center" title={s.delivery_address ? "Entrega" : "Balcão"}>
                    {s.delivery_address ? (
                      <Truck className="mx-auto size-4 text-muted-foreground" />
                    ) : (
                      <Store className="mx-auto size-4 text-muted-foreground" />
                    )}
                  </TableCell>
                  <TableCell className="text-center">
                    {s.notes || s.reason ? (
                      <span
                        className="flex justify-center"
                        title={[
                          s.notes && `Observação: ${s.notes}`,
                          s.reason && `Motivo: ${s.reason}`,
                        ]
                          .filter(Boolean)
                          .join("\n")}
                      >
                        <MessageSquare className="size-4 text-muted-foreground" />
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" onClick={() => setPrintingId(s.id)}>
                        <Printer className="size-4" />
                      </Button>
                      {s.status === "delivered" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Registrar troca"
                          onClick={() => setExchanging(s)}
                        >
                          <ArrowLeftRight className="size-4" />
                        </Button>
                      )}
                      {podeCancel && (
                        <Button variant="ghost" size="icon" onClick={() => setCancelling(s.id)}>
                          <Ban className="size-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            {filtered.length === 0 && !isLoading && (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  Nenhuma venda encontrada.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!cancelling} onOpenChange={(v) => !v && setCancelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancelar venda</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            O estoque reservado ou baixado volta a ficar disponível. Essa ação não pode ser desfeita.
          </p>
          <div className="space-y-1.5">
            <Label>Motivo</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Cliente desistiu, endereço errado, produto avariado..."
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCancelling(null)}>
              Voltar
            </Button>
            <Button
              variant="destructive"
              disabled={!reason.trim() || transition.isPending}
              onClick={() =>
                cancelling && transition.mutate({ id: cancelling, reason: reason.trim() })
              }
            >
              Cancelar venda
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReceiptSheet saleId={printingId} onClose={() => setPrintingId(null)} />
      <ExchangeDialog sale={exchanging} onClose={() => setExchanging(null)} />
    </AppShell>
  );
}

function SummaryStat({ label, count, total }: { label: string; count: number; total: number }) {
  return (
    <div>
      <span className="text-muted-foreground">
        {label}: {count} {count === 1 ? "venda" : "vendas"}
      </span>
      <p className="font-display font-semibold text-foreground">{brl(total)}</p>
    </div>
  );
}
