import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ShoppingCart, TriangleAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell, Metric, StockBadge } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { addDaysISO, brl, dateTime, dayStart, monthStartISO, todayISO } from "@/lib/format";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Painel da loja — Vieira Perfumes" },
      {
        name: "description",
        content: "Faturamento do dia, alertas de estoque e últimas vendas da sua loja.",
      },
      { property: "og:title", content: "Painel da loja — Vieira Perfumes" },
      {
        property: "og:description",
        content: "Faturamento do dia, alertas de estoque e últimas vendas da sua loja.",
      },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: async () => {
      const today = todayISO();
      const [metrics, recent] = await Promise.all([
        supabase.rpc("dashboard_metrics", {
          p_day_start: dayStart(today),
          p_month_start: dayStart(monthStartISO()),
          p_day_end: dayStart(addDaysISO(today, 1)),
        }).single(),
        supabase
          .from("sales")
          .select("id, sale_number, total, payment_method, status, created_at, customers(name)")
          .order("created_at", { ascending: false })
          .limit(8),
      ]);
      if (metrics.error) throw metrics.error;
      if (recent.error) throw recent.error;
      if (!metrics.data) throw new Error("Indicadores do painel indisponíveis.");

      return {
        ...metrics.data,
        lowStock: metrics.data.low_stock as {
          id: string;
          name: string;
          stock: number;
          min_stock: number;
        }[],
        recent: recent.data,
      };
    },
  });

  return (
    <AppShell
      title="Painel da loja"
      subtitle="Resumo em tempo real das operações"
      actions={
        <Button asChild>
          <Link to="/pdv">
            <ShoppingCart className="mr-2 size-4" /> Nova venda
          </Link>
        </Button>
      }
    >
      {isError && (
        <div role="alert" className="panel mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
          <p>
            {data
              ? "Não foi possível atualizar o painel. Exibindo a última consulta."
              : "Não foi possível carregar os dados do painel."}
          </p>
          <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
            Tentar novamente
          </Button>
        </div>
      )}
      {!data && !isError && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">Carregando indicadores…</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Metric
          label="Vendas hoje"
          value={data ? brl(data.today_total) : "—"}
          hint={data ? `${data.today_count} venda(s) registrada(s)` : ""}
        />
        <Metric label="Faturamento do mês" value={data ? brl(data.month_total) : "—"} tone="accent" />
        <Metric
          label="Itens vendidos hoje"
          value={data ? String(data.items_sold_today) : "—"}
          hint={data ? `em ${data.distinct_products_today} produto(s) diferente(s)` : ""}
        />
        <Metric
          label="Produtos cadastrados"
          value={data ? String(data.product_count) : "—"}
          hint={data ? `Estoque avaliado em ${brl(data.stock_value)}` : ""}
        />
        <Metric
          label="Alertas de estoque"
          value={data ? String(data.low_stock_count) : "—"}
          hint="Itens no mínimo ou zerados"
          tone="warning"
        />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-5">
        <section className="panel lg:col-span-3">
          <header className="border-b border-border px-4 py-3">
            <h2 className="font-display text-base font-semibold">Últimas vendas</h2>
          </header>
          <div className="divide-y divide-border">
            {(data?.recent ?? []).map((sale) => (
              <div
                key={sale.id}
                className={`flex items-center justify-between px-4 py-3 text-sm${
                  sale.status === "cancelled" ? " opacity-50" : ""
                }`}
              >
                <div>
                  <p className="font-medium">
                    #{sale.sale_number} · {sale.customers?.name ?? "Consumidor final"}
                    {sale.status === "cancelled" && (
                      <span className="ml-2 text-xs font-normal text-destructive">Cancelada</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {dateTime(sale.created_at)} · {sale.payment_method}
                  </p>
                </div>
                <span className="font-display font-semibold">{brl(Number(sale.total))}</span>
              </div>
            ))}
            {data && data.recent.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                Nenhuma venda registrada ainda.
              </p>
            )}
          </div>
        </section>

        <section className="panel lg:col-span-2">
          <header className="flex items-center gap-2 border-b border-border px-4 py-3">
            <TriangleAlert className="size-4 text-warning" />
            <h2 className="font-display text-base font-semibold">Reposição de estoque</h2>
          </header>
          <div className="divide-y divide-border">
            {(data?.lowStock ?? []).slice(0, 8).map((p) => (
              <div key={p.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.stock} em estoque · mínimo {p.min_stock}
                  </p>
                </div>
                <StockBadge stock={p.stock} min={p.min_stock} />
              </div>
            ))}
            {data && data.lowStock.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                Estoque saudável.
              </p>
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
