import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Link2, Tags, Percent } from "lucide-react";
import { INSTALLMENTS, type FeeRow } from "@/lib/fees";
import { MultiSelect } from "@/components/ui/multi-select";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/configuracoes")({
  head: () => ({
    meta: [
      { title: "Configurações — Vieira Perfumes" },
      { name: "description", content: "Campanhas acompanhadas, taxas e ofertas." },
    ],
  }),
  component: SettingsPage,
});

/** types.ts ainda não conhece essa coluna — foi criada na mesma migração deste CRM. */
type Offer = {
  id: string;
  name: string;
  price: number;
  item_count: number;
  active: boolean;
  created_at: string;
  category_ids: string[] | null;
};

/** types.ts ainda não conhece as tabelas novas. */
const db = supabase as unknown as SupabaseClient;

function SettingsPage() {
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const { data: offers = [] } = useQuery({
    queryKey: ["offers"],
    queryFn: async () => {
      const { data, error } = await db.from("offers").select("*").order("item_count");
      if (error) throw error;
      return data as Offer[];
    },
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ["ad-campaigns"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ad_campaigns").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  // a oferta de cada venda já sai da quantidade x valor no PDV; aqui só
  // se escolhe quais campanhas entram na conta de Marketing
  const toggleTracked = useMutation({
    mutationFn: async ({ campaignId, on }: { campaignId: string; on: boolean }) => {
      const { error } = await supabase
        .from("ad_campaigns")
        .update({ tracked: on })
        .eq("id", campaignId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ad-campaigns"] });
      qc.invalidateQueries({ queryKey: ["marketing"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // taxas da maquininha: débito/crédito cobradas do cliente, pix por conta da loja
  const { data: fees = [] } = useQuery({
    queryKey: ["payment-fees"],
    queryFn: async () => {
      const { data, error } = await db
        .from("payment_fees")
        .select("method, installments, rate_pct")
        .order("method")
        .order("installments");
      if (error) throw error;
      return (data ?? []) as FeeRow[];
    },
  });
  const saveFee = useMutation({
    mutationFn: async (row: FeeRow) => {
      const { error } = await db
        .from("payment_fees")
        .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "method,installments" });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Taxa salva");
      qc.invalidateQueries({ queryKey: ["payment-fees"] });
      qc.invalidateQueries({ queryKey: ["finance"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const feeOf = (method: string, n = 1) =>
    fees.find((f) => f.method === method && f.installments === n)?.rate_pct;
  const FEE_SLOTS = [
    { method: "pix", installments: 1, label: "Pix (loja paga)" },
    { method: "débito", installments: 1, label: "Débito" },
    ...INSTALLMENTS.map((n) => ({ method: "crédito", installments: n, label: `Crédito ${n}x` })),
  ];

  const { data: categories = [] } = useQuery({
    queryKey: ["product-categories"],
    queryFn: async () => {
      const { data, error } = await supabase.from("product_categories").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  // quais linhas (categorias) entram em cada oferta; vazio = qualquer produto
  const updateOfferCategories = useMutation({
    mutationFn: async ({ offerId, ids }: { offerId: string; ids: string[] }) => {
      const { error } = await db.from("offers").update({ category_ids: ids }).eq("id", offerId);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["offers"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!isAdmin) {
    return (
      <AppShell title="Configurações">
        <div className="panel p-8 text-center">
          <Lock className="mx-auto mb-2 size-6 text-muted-foreground" />
          <p className="text-sm font-medium">Área restrita</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Só administradores alteram as configurações.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title="Configurações" subtitle="Campanhas, taxas e ofertas">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="panel p-4 lg:col-span-2">
          <div className="mb-3 flex items-center gap-2">
            <Link2 className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Campanhas acompanhadas</h2>
            {campaigns.length > 0 && (
              <span className="ml-auto text-xs text-muted-foreground">
                {campaigns.filter((c) => c.tracked).length} de {campaigns.length}
              </span>
            )}
          </div>

          {campaigns.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhuma campanha ainda. Conecte o Meta em Integrações e sincronize para trazer a lista.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1">
                {campaigns.map((c) => (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                  >
                    <input
                      type="checkbox"
                      checked={c.tracked}
                      disabled={toggleTracked.isPending}
                      onChange={() => toggleTracked.mutate({ campaignId: c.id, on: !c.tracked })}
                    />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                O gasto das campanhas marcadas entra em Marketing. A oferta de cada venda é
                reconhecida sozinha pela quantidade e valor no PDV.
              </p>
            </div>
          )}
        </section>

        <section className="panel p-4 lg:col-span-2">
          <div className="mb-1 flex items-center gap-2">
            <Percent className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Taxas da maquininha</h2>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            Débito e crédito (1x a 18x) são somados em cima do valor e cobrados do cliente, no PDV
            e na entrega. Pix não é cobrado do cliente: fica por conta da loja. Todas entram em
            "Impostos" no Financeiro.
          </p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {FEE_SLOTS.map((f) => {
              const current = feeOf(f.method, f.installments);
              return (
                <div key={`${f.method}-${f.installments}-${current ?? "x"}`} className="space-y-1">
                  <Label className="text-xs">{f.label}</Label>
                  <div className="flex items-center gap-1">
                    <Input
                      type="number"
                      step="0.01"
                      className="h-8"
                      defaultValue={current ?? ""}
                      placeholder="0,00"
                      onBlur={(e) => {
                        const v = Number(e.target.value.replace(",", ".") || 0);
                        if (v !== Number(current ?? -1)) {
                          saveFee.mutate({ method: f.method, installments: f.installments, rate_pct: v });
                        }
                      }}
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="panel p-4 lg:col-span-2">
          <div className="mb-1 flex items-center gap-2">
            <Tags className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Linhas de cada oferta</h2>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            Só produtos dessas categorias formam o kit da oferta; o resto do carrinho é cobrado
            normal. Sem categoria marcada, qualquer produto entra (o sistema usa os mais baratos).
          </p>
          <div className="space-y-2">
            {offers
              .filter((o) => o.active)
              .map((o) => (
                <div key={o.id} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-32 text-sm font-medium">{o.name}</span>
                  <MultiSelect
                    options={categories.map((c) => ({ value: c.id, label: c.name }))}
                    selected={o.category_ids ?? []}
                    onChange={(ids) => updateOfferCategories.mutate({ offerId: o.id, ids })}
                    placeholder="Qualquer produto"
                    allLabel="Qualquer produto"
                    icon={<Tags className="size-3.5" />}
                  />
                </div>
              ))}
          </div>
        </section>

      </div>
    </AppShell>
  );
}
