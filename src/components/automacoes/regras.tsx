import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { db, telefone, useEtapas, type Etapa } from "@/lib/crm";
import { dateTime } from "@/lib/format";
import { seletor } from "./comum";

type Gatilho = "first_message" | "keyword" | "stage_enter" | "order_status" | "no_reply";
type Acao =
  | { tipo: "mensagem"; texto: string }
  | { tipo: "esperar"; minutos: number }
  | { tipo: "etapa"; stage_id: string }
  | { tipo: "atendente" }
  | { tipo: "bot"; ligado: boolean };
type Config = { palavras?: string[]; stage_id?: string; status?: string; horas?: number };
type Regra = {
  id: string;
  name: string;
  active: boolean;
  trigger: Gatilho;
  config: Config;
  actions: Acao[];
};

const GATILHOS: Record<Gatilho, string> = {
  first_message: "Cliente manda a primeira mensagem",
  keyword: "Cliente escreve uma palavra",
  stage_enter: "Card entra numa etapa",
  order_status: "Pedido de entrega muda de situação",
  no_reply: "Cliente para de responder",
};
const SITUACOES: [string, string][] = [
  ["new", "Recebido"],
  ["picked", "Separado"],
  ["scheduled", "Agendado"],
  ["on_route", "Saiu para entrega"],
  ["delivered", "Entregue"],
  ["not_delivered", "Não entregue"],
  ["cancelled", "Cancelado"],
];
const ACOES: Record<Acao["tipo"], string> = {
  mensagem: "Enviar mensagem",
  esperar: "Esperar",
  etapa: "Mover o card de etapa",
  atendente: "Chamar um atendente",
  bot: "Ligar ou pausar o robô",
};
const JOB: Record<string, string> = {
  pending: "Na fila",
  running: "Enviando",
  done: "Feita",
  failed: "Falhou",
  cancelled: "Cancelada: o cliente respondeu",
};

const novaAcao = (t: Acao["tipo"]): Acao =>
  t === "mensagem"
    ? { tipo: t, texto: "" }
    : t === "esperar"
      ? { tipo: t, minutos: 60 }
      : t === "etapa"
        ? { tipo: t, stage_id: "" }
        : t === "bot"
          ? { tipo: t, ligado: false }
          : { tipo: t };

function resumo(r: Regra, etapas: Etapa[]) {
  if (r.trigger === "keyword") return `Cliente escreve: ${(r.config.palavras ?? []).join(", ")}`;
  if (r.trigger === "stage_enter") {
    return `Card entra em ${etapas.find((e) => e.id === r.config.stage_id)?.name ?? "etapa apagada"}`;
  }
  if (r.trigger === "order_status") {
    return `Pedido de entrega: ${SITUACOES.find(([s]) => s === r.config.status)?.[1] ?? ""}`;
  }
  if (r.trigger === "no_reply") return `Cliente fica ${r.config.horas} h sem responder`;
  return GATILHOS[r.trigger];
}

export function Regras() {
  const qc = useQueryClient();
  const { data: etapas = [] } = useEtapas();
  const [aberta, setAberta] = useState<Regra | "nova" | null>(null);
  const {
    data: regras = [],
    error,
    isLoading,
  } = useQuery({
    queryKey: ["crm-regras"],
    queryFn: async () => {
      const { data, error } = await db.from("crm_automations").select("*").order("created_at");
      if (error) throw error;
      return data as Regra[];
    },
  });
  const { data: jobs = [] } = useQuery({
    queryKey: ["crm-regras-jobs"],
    refetchInterval: 20_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_jobs")
        .select("id, status, error, run_at, crm_automations(name), crm_chats(name, phone)")
        .order("id", { ascending: false })
        .limit(15);
      if (error) throw error;
      return data as unknown as {
        id: number;
        status: string;
        error: string | null;
        run_at: string;
        crm_automations: { name: string } | null;
        crm_chats: { name: string | null; phone: string } | null;
      }[];
    },
  });
  const ligar = useMutation({
    mutationFn: async (r: Regra) => {
      const { error } = await db
        .from("crm_automations")
        .update({ active: !r.active })
        .eq("id", r.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-regras"] }),
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      <div className="panel overflow-hidden">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <p className="text-sm text-muted-foreground">
            Só as ligadas funcionam. Os avisos saem pelo WhatsApp da loja.
          </p>
          <Button size="sm" onClick={() => setAberta("nova")}>
            <Plus className="mr-1.5 size-4" /> Nova automação
          </Button>
        </header>
        <div className="divide-y divide-border">
          {regras.map((r) => (
            <div key={r.id} className="flex items-center gap-3 px-4 py-3">
              <Switch
                checked={r.active}
                disabled={ligar.isPending}
                aria-label={`Ligar ${r.name}`}
                onCheckedChange={() => ligar.mutate(r)}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {resumo(r, etapas)} → {r.actions.map((a) => ACOES[a.tipo]).join(", ")}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Editar ${r.name}`}
                onClick={() => setAberta(r)}
              >
                <Pencil className="size-4" />
              </Button>
            </div>
          ))}
          {regras.length === 0 && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {error ? (error as Error).message : isLoading ? "Carregando…" : "Nenhuma automação."}
            </p>
          )}
        </div>
      </div>

      {jobs.length > 0 && (
        <div className="panel overflow-hidden">
          <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
            Últimas execuções
          </h2>
          <div className="divide-y divide-border">
            {jobs.map((j) => (
              <div
                key={j.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm"
              >
                <span className="min-w-0">
                  {j.crm_automations?.name} · {j.crm_chats?.name || telefone(j.crm_chats?.phone)}
                  {j.error && <span className="block text-xs text-destructive">{j.error}</span>}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {dateTime(j.run_at)}
                  <Badge variant={j.status === "failed" ? "destructive" : "secondary"}>
                    {JOB[j.status]}
                  </Badge>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {aberta && (
        <RegraDialog
          regra={aberta === "nova" ? null : aberta}
          etapas={etapas}
          onClose={() => setAberta(null)}
        />
      )}
    </div>
  );
}

function RegraDialog({
  regra,
  etapas,
  onClose,
}: {
  regra: Regra | null;
  etapas: Etapa[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [nome, setNome] = useState(regra?.name ?? "");
  const [gatilho, setGatilho] = useState<Gatilho>(regra?.trigger ?? "first_message");
  const [palavras, setPalavras] = useState((regra?.config.palavras ?? []).join(", "));
  const [etapa, setEtapa] = useState(regra?.config.stage_id ?? "");
  const [status, setStatus] = useState(regra?.config.status ?? "on_route");
  const [horas, setHoras] = useState(String(regra?.config.horas ?? 24));
  const [acoes, setAcoes] = useState<Acao[]>(regra?.actions ?? [novaAcao("mensagem")]);
  const [apagando, setApagando] = useState(false);

  const mudar = (i: number, a: Acao) => setAcoes((l) => l.map((x, j) => (j === i ? a : x)));
  const trocar = (i: number, d: number) => {
    const l = [...acoes];
    const [x] = l.splice(i, 1);
    if (x) l.splice(i + d, 0, x);
    setAcoes(l);
  };
  const pronto = () => {
    void qc.invalidateQueries({ queryKey: ["crm-regras"] });
    onClose();
  };

  const salvar = useMutation({
    mutationFn: async () => {
      const lista = palavras
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      const h = Number(horas);
      if (!nome.trim()) throw new Error("Dê um nome para a automação.");
      if (gatilho === "keyword" && !lista.length) throw new Error("Escreva ao menos uma palavra.");
      if (gatilho === "stage_enter" && !etapa) throw new Error("Escolha a etapa.");
      if (gatilho === "no_reply" && !(Number.isInteger(h) && h >= 1 && h <= 720)) {
        throw new Error("As horas vão de 1 a 720.");
      }
      if (!acoes.length) throw new Error("Escolha o que a automação faz.");
      for (const a of acoes) {
        if (a.tipo === "mensagem" && !a.texto.trim()) throw new Error("Escreva a mensagem.");
        if (a.tipo === "etapa" && !a.stage_id) throw new Error("Escolha a etapa do card.");
        if (a.tipo === "esperar" && !(a.minutos >= 1 && a.minutos <= 43_200)) {
          throw new Error("A espera vai de 1 minuto a 30 dias.");
        }
      }
      const config: Config =
        gatilho === "keyword"
          ? { palavras: lista }
          : gatilho === "stage_enter"
            ? { stage_id: etapa }
            : gatilho === "order_status"
              ? { status }
              : gatilho === "no_reply"
                ? { horas: h }
                : {};
      const campos = { name: nome.trim(), trigger: gatilho, config, actions: acoes };
      const { error } = regra
        ? await db.from("crm_automations").update(campos).eq("id", regra.id)
        : await db.from("crm_automations").insert(campos);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(regra ? "Automação salva" : "Automação criada, desligada");
      pronto();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const apagar = useMutation({
    mutationFn: async () => {
      const { error } = await db.from("crm_automations").delete().eq("id", regra!.id);
      if (error) throw error;
    },
    onSuccess: pronto,
    onError: (e: Error) => toast.error(e.message),
  });

  const escolherEtapa = (valor: string, onMudar: (v: string) => void, nome: string) => (
    <select
      aria-label={nome}
      className={`${seletor} w-full`}
      value={valor}
      onChange={(e) => onMudar(e.target.value)}
    >
      <option value="">Escolha a etapa</option>
      {etapas.map((e) => (
        <option key={e.id} value={e.id}>
          {e.name}
        </option>
      ))}
    </select>
  );

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{regra ? "Editar automação" : "Nova automação"}</DialogTitle>
          <DialogDescription>
            Quando algo acontece, o sistema faz os passos abaixo.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="regra-nome">Nome</Label>
            <Input
              id="regra-nome"
              maxLength={80}
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="regra-gatilho">Quando</Label>
            <select
              id="regra-gatilho"
              className={`${seletor} w-full`}
              value={gatilho}
              onChange={(e) => setGatilho(e.target.value as Gatilho)}
            >
              {Object.entries(GATILHOS).map(([id, t]) => (
                <option key={id} value={id}>
                  {t}
                </option>
              ))}
            </select>
            {gatilho === "keyword" && (
              <Input
                aria-label="Palavras"
                placeholder="pix, chave pix (separe com vírgula)"
                value={palavras}
                onChange={(e) => setPalavras(e.target.value)}
              />
            )}
            {gatilho === "stage_enter" && escolherEtapa(etapa, setEtapa, "Etapa do gatilho")}
            {gatilho === "order_status" && (
              <select
                aria-label="Situação do pedido"
                className={`${seletor} w-full`}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {SITUACOES.map(([id, t]) => (
                  <option key={id} value={id}>
                    {t}
                  </option>
                ))}
              </select>
            )}
            {gatilho === "no_reply" && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Input
                  type="number"
                  aria-label="Horas sem responder"
                  min={1}
                  max={720}
                  className="w-24"
                  value={horas}
                  onChange={(e) => setHoras(e.target.value)}
                />
                horas sem responder. Só envia entre 8h e 20h, uma vez.
              </div>
            )}
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">Fazer</p>
            {acoes.map((a, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center gap-1">
                  <select
                    aria-label={`Passo ${i + 1}`}
                    className={`${seletor} min-w-0 flex-1`}
                    value={a.tipo}
                    onChange={(e) => mudar(i, novaAcao(e.target.value as Acao["tipo"]))}
                  >
                    {Object.entries(ACOES).map(([id, t]) => (
                      <option key={id} value={id}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label="Subir passo"
                    disabled={i === 0}
                    onClick={() => trocar(i, -1)}
                  >
                    <ArrowUp className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label="Descer passo"
                    disabled={i === acoes.length - 1}
                    onClick={() => trocar(i, 1)}
                  >
                    <ArrowDown className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label="Apagar passo"
                    onClick={() => setAcoes((l) => l.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                {a.tipo === "mensagem" && (
                  <>
                    <Textarea
                      aria-label={`Mensagem do passo ${i + 1}`}
                      rows={3}
                      maxLength={4000}
                      value={a.texto}
                      onChange={(e) => mudar(i, { ...a, texto: e.target.value })}
                    />
                    <p className="text-xs text-muted-foreground">
                      Pode usar {"{{cliente}}"}
                      {gatilho === "order_status" && ", {{pedido}}, {{total}} e {{rastreio}}"}.
                    </p>
                  </>
                )}
                {a.tipo === "esperar" && (
                  <div className="flex items-center gap-2 text-sm">
                    <Input
                      type="number"
                      aria-label="Minutos de espera"
                      min={1}
                      className="w-28"
                      value={a.minutos || ""}
                      onChange={(e) => mudar(i, { ...a, minutos: Number(e.target.value) })}
                    />
                    minutos
                  </div>
                )}
                {a.tipo === "etapa" &&
                  escolherEtapa(
                    a.stage_id,
                    (v) => mudar(i, { ...a, stage_id: v }),
                    `Etapa do passo ${i + 1}`,
                  )}
                {a.tipo === "bot" && (
                  <select
                    aria-label="Robô"
                    className={seletor}
                    value={a.ligado ? "sim" : "nao"}
                    onChange={(e) => mudar(i, { ...a, ligado: e.target.value === "sim" })}
                  >
                    <option value="nao">Pausar o robô</option>
                    <option value="sim">Ligar o robô</option>
                  </select>
                )}
              </div>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAcoes([...acoes, novaAcao("mensagem")])}
            >
              <Plus className="mr-1.5 size-4" /> Novo passo
            </Button>
          </div>
        </div>
        <DialogFooter className="gap-2">
          {regra && (
            <Button
              variant={apagando ? "destructive" : "ghost"}
              disabled={apagar.isPending}
              onClick={() => (apagando ? apagar.mutate() : setApagando(true))}
            >
              {apagando ? "Confirmar: apagar" : "Apagar"}
            </Button>
          )}
          <Button disabled={salvar.isPending} onClick={() => salvar.mutate()}>
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
