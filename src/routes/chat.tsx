import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Info,
  MessageSquarePlus,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { BuscaCliente } from "@/components/crm-busca-cliente";
import { customerPayload, emptyCustomerForm } from "@/components/customer-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import {
  abrirConversa,
  CONVERSA,
  db,
  haQuanto,
  nomeDaConversa,
  roboParado,
  telefone,
  useEstadoWhatsapp,
  useEtapas,
  type Conversa,
} from "@/lib/crm";
import { brl, dateBr, dateShort, timeShort } from "@/lib/format";
import { chamarFuncao } from "@/lib/funcao";

export const Route = createFileRoute("/chat")({
  validateSearch: (s: Record<string, unknown>): { c?: string } =>
    typeof s["c"] === "string" ? { c: s["c"] } : {},
  head: () => ({
    meta: [
      { title: "Chat — Vieira Perfumes" },
      { name: "description", content: "Conversas do WhatsApp da loja." },
    ],
  }),
  component: ChatPage,
});

type Mensagem = {
  id: number;
  from_me: boolean;
  author: "customer" | "person" | "phone" | "bot" | "ai" | "automation";
  sent_by: string | null;
  kind: "text" | "image" | "audio" | "video" | "document" | "sticker" | "other";
  body: string | null;
  media_path: string | null;
  file_name: string | null;
  status: "received" | "sending" | "sent" | "delivered" | "read" | "failed";
  error: string | null;
  created_at: string;
};
type Filtro = "todas" | "esperando" | "encerradas";

const MAX_ARQUIVO = 16 * 1024 * 1024;
const FILTROS: { id: Filtro; label: string }[] = [
  { id: "todas", label: "Todas" },
  { id: "esperando", label: "Esperando" },
  { id: "encerradas", label: "Encerradas" },
];
const SITUACAO: Record<string, string> = {
  new: "Novo",
  picked: "Separado",
  scheduled: "Agendado",
  on_route: "Em rota",
  delivered: "Entregue",
  not_delivered: "Não entregue",
  cancelled: "Cancelado",
};

function ChatPage() {
  const { c: aberta } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { isAdmin } = useAuth();
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [busca, setBusca] = useState("");
  const [nova, setNova] = useState(false);
  const { data: estado } = useEstadoWhatsapp();

  const {
    data: conversas = [],
    error,
    isLoading,
  } = useQuery({
    queryKey: ["crm-conversas"],
    refetchInterval: 6000,
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_chats")
        .select(CONVERSA)
        .not("last_at", "is", null)
        .order("last_at", { ascending: false })
        .limit(400);
      if (error) throw error;
      return data as unknown as Conversa[];
    },
  });

  // conversa aberta por link pode ser nova (sem mensagem) e não estar na lista
  const { data: atual } = useQuery({
    queryKey: ["crm-conversa", aberta],
    enabled: !!aberta,
    refetchInterval: 6000,
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_chats")
        .select(CONVERSA)
        .eq("id", aberta!)
        .maybeSingle();
      if (error) throw error;
      return data as unknown as Conversa | null;
    },
  });

  const abrir = (c?: string) => void navigate({ search: c ? { c } : {} });
  const termo = busca.trim().toLowerCase();
  const digitos = termo.replace(/\D/g, "");
  const lista = conversas.filter((c) => {
    if (termo) {
      return (
        nomeDaConversa(c).toLowerCase().includes(termo) ||
        (digitos.length >= 4 && c.phone.includes(digitos))
      );
    }
    if (filtro === "encerradas") return c.status === "closed";
    if (filtro === "esperando") return c.unread > 0 || c.needs_human;
    return c.status === "open";
  });

  return (
    <AppShell
      title="Chat"
      subtitle="Conversas do WhatsApp da loja"
      actions={
        <Button size="sm" onClick={() => setNova(true)}>
          <MessageSquarePlus className="mr-1.5 size-4" /> Nova conversa
        </Button>
      }
    >
      {estado && !estado.conectado && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-warning bg-warning/10 px-4 py-2.5 text-sm">
          <AlertTriangle className="size-4 shrink-0" />
          <span>O WhatsApp da loja está desconectado: nada chega nem sai por aqui.</span>
          {isAdmin && (
            <Link to="/integracoes" className="font-medium underline">
              Conectar
            </Link>
          )}
        </div>
      )}
      <div className="panel flex h-[calc(100dvh-13.5rem)] min-h-[26rem] overflow-hidden md:h-[calc(100dvh-9rem)]">
        <aside
          className={`w-full shrink-0 flex-col border-border md:w-72 md:border-r xl:w-80 ${aberta ? "hidden md:flex" : "flex"}`}
        >
          <div className="space-y-2 border-b border-border p-3">
            <Input
              aria-label="Buscar conversa"
              placeholder="Buscar nome ou telefone"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            <div className="flex gap-1">
              {FILTROS.map((f) => (
                <Button
                  key={f.id}
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  variant={filtro === f.id ? "default" : "ghost"}
                  onClick={() => setFiltro(f.id)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {lista.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => abrir(c.id)}
                className={`block w-full border-b border-border px-3 py-2.5 text-left ${c.id === aberta ? "bg-muted" : "hover:bg-muted/50"}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${c.unread ? "font-bold" : "font-medium"}`}>
                    {nomeDaConversa(c)}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {c.last_at && haQuanto(c.last_at)}
                  </span>
                </span>
                <span className="mt-0.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-muted-foreground">
                    {c.last_from_me && "Você: "}
                    {c.last_text}
                  </span>
                  {c.unread > 0 && (
                    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-success px-1.5 text-xs font-semibold text-success-foreground">
                      {c.unread}
                    </span>
                  )}
                </span>
                {c.needs_human && (
                  <Badge className="mt-1 border-transparent bg-warning text-warning-foreground">
                    Precisa de atendente
                  </Badge>
                )}
              </button>
            ))}
            {lista.length === 0 && (
              <p className="p-6 text-center text-sm text-muted-foreground">
                {error
                  ? `Não foi possível carregar: ${(error as Error).message}`
                  : isLoading
                    ? "Carregando…"
                    : "Nenhuma conversa aqui."}
              </p>
            )}
          </div>
        </aside>
        {aberta && atual ? (
          <Janela key={atual.id} conversa={atual} robo={!!estado?.robo} onVoltar={() => abrir()} />
        ) : (
          <div className="hidden flex-1 items-center justify-center text-sm text-muted-foreground md:flex">
            {aberta && atual === null ? "Conversa não encontrada." : "Escolha uma conversa."}
          </div>
        )}
      </div>
      {nova && (
        <NovaConversa
          onClose={() => setNova(false)}
          onAbrir={(id) => {
            setNova(false);
            abrir(id);
          }}
        />
      )}
    </AppShell>
  );
}

function Janela({
  conversa,
  robo,
  onVoltar,
}: {
  conversa: Conversa;
  robo: boolean;
  onVoltar: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [texto, setTexto] = useState("");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [dados, setDados] = useState(false);
  const fim = useRef<HTMLDivElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const seletorArquivo = useRef<HTMLInputElement>(null);

  const { data: mensagens = [], isLoading } = useQuery({
    queryKey: ["crm-mensagens", conversa.id],
    refetchInterval: 4000,
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_messages")
        .select(
          "id, from_me, author, sent_by, kind, body, media_path, file_name, status, error, created_at",
        )
        .eq("chat_id", conversa.id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data as Mensagem[]).reverse();
    },
  });
  const { data: equipe } = useQuery({
    queryKey: ["crm-equipe"],
    staleTime: 600_000,
    queryFn: async () => {
      const { data, error } = await db.from("profiles").select("id, full_name");
      if (error) throw error;
      return new Map((data as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
    },
  });

  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: ["crm-mensagens", conversa.id] });
    void qc.invalidateQueries({ queryKey: ["crm-conversas"] });
    void qc.invalidateQueries({ queryKey: ["crm-conversa", conversa.id] });
    void qc.invalidateQueries({ queryKey: ["crm-nao-lidas"] });
  };
  const mudar = useMutation({
    mutationFn: async (campos: Partial<Conversa>) => {
      const { error } = await db.from("crm_chats").update(campos).eq("id", conversa.id);
      if (error) throw error;
    },
    onSuccess: recarregar,
    onError: (e: Error) => toast.error(e.message),
  });

  // aberta na tela = lida
  const { unread } = conversa;
  const lida = mudar.mutate;
  useEffect(() => {
    if (unread > 0 && !document.hidden) lida({ unread: 0 });
  }, [unread, lida]);

  // desce quando chega mensagem, sem puxar quem está lendo o começo
  const ultima = mensagens.at(-1)?.id;
  const primeira = useRef(true);
  useEffect(() => {
    const el = caixa.current;
    if (!ultima || !el) return;
    const perto = el.scrollHeight - el.scrollTop - el.clientHeight < 240;
    if (primeira.current || perto) fim.current?.scrollIntoView({ block: "end" });
    primeira.current = false;
  }, [ultima]);
  // abrir os dados estreita a conversa e a empurrava para cima
  useEffect(() => {
    fim.current?.scrollIntoView({ block: "end" });
  }, [dados]);

  const enviar = useMutation({
    mutationFn: async () => {
      let midia: { path: string; nome: string } | undefined;
      if (arquivo) {
        const path = `envio/${user!.id}/${crypto.randomUUID()}`;
        const { error } = await db.storage
          .from("crm-media")
          .upload(path, arquivo, { contentType: arquivo.type || "application/octet-stream" });
        if (error) throw new Error("Não foi possível anexar o arquivo.");
        midia = { path, nome: arquivo.name };
      }
      await chamarFuncao("crm", { acao: "enviar", chat_id: conversa.id, texto, midia });
    },
    onSuccess: () => {
      setTexto("");
      setArquivo(null);
      primeira.current = true;
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: recarregar,
  });
  const podeEnviar = !enviar.isPending && (!!texto.trim() || !!arquivo);
  const anexar = (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_ARQUIVO) return void toast.error("O arquivo passa de 16 MB.");
    setArquivo(f);
  };
  const parado = roboParado(conversa);
  const nome = nomeDaConversa(conversa);

  return (
    <>
      <section className={`min-w-0 flex-1 flex-col ${dados ? "hidden lg:flex" : "flex"}`}>
        <header className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-8 md:hidden"
            aria-label="Voltar"
            onClick={onVoltar}
          >
            <ArrowLeft className="size-4" />
          </Button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{nome}</p>
            <p className="truncate text-xs text-muted-foreground">{telefone(conversa.phone)}</p>
          </div>
          {robo && (
            <Button
              variant="outline"
              size="sm"
              disabled={mudar.isPending}
              title={parado ? "O robô não responde nesta conversa" : "O robô está respondendo"}
              onClick={() =>
                mudar.mutate({ bot_off_until: parado ? null : "2999-01-01T00:00:00Z" })
              }
            >
              <Bot className="mr-1.5 size-4" /> {parado ? "Ligar robô" : "Pausar robô"}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="hidden sm:inline-flex"
            disabled={mudar.isPending}
            onClick={() =>
              mudar.mutate(
                conversa.status === "open"
                  ? { status: "closed", needs_human: false }
                  : { status: "open" },
              )
            }
          >
            {conversa.status === "open" ? "Encerrar" : "Reabrir"}
          </Button>
          <Button
            variant={dados ? "secondary" : "ghost"}
            size="icon"
            className="size-8"
            aria-label="Dados do cliente"
            aria-pressed={dados}
            onClick={() => setDados(!dados)}
          >
            <Info className="size-4" />
          </Button>
        </header>
        <div
          ref={caixa}
          className="min-h-0 flex-1 space-y-1.5 overflow-y-auto bg-muted/30 px-4 py-3"
        >
          {mensagens.map((m, i) => {
            const dia = dateBr(m.created_at);
            const antes = mensagens[i - 1];
            return (
              <div key={m.id}>
                {(!antes || dateBr(antes.created_at) !== dia) && (
                  <p className="my-3 text-center text-xs text-muted-foreground">{dia}</p>
                )}
                <Balao m={m} quem={autor(m, equipe)} />
              </div>
            );
          })}
          {mensagens.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {isLoading ? "Carregando…" : "Nenhuma mensagem ainda."}
            </p>
          )}
          <div ref={fim} />
        </div>
        <form
          className="border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (podeEnviar) enviar.mutate();
          }}
        >
          {arquivo && (
            <p className="mb-2 flex items-center gap-2 text-sm">
              <FileText className="size-4 shrink-0" />
              <span className="truncate">{arquivo.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label="Tirar arquivo"
                onClick={() => setArquivo(null)}
              >
                <X className="size-3.5" />
              </Button>
            </p>
          )}
          <div className="flex items-end gap-2">
            <input
              ref={seletorArquivo}
              type="file"
              className="hidden"
              aria-label="Arquivo"
              accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf"
              onChange={(e) => {
                anexar(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Anexar arquivo"
              onClick={() => seletorArquivo.current?.click()}
            >
              <Paperclip className="size-4" />
            </Button>
            <Textarea
              aria-label="Mensagem"
              className="max-h-40 min-h-10 flex-1 resize-none"
              rows={1}
              maxLength={4000}
              placeholder="Escreva uma mensagem"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (podeEnviar) enviar.mutate();
              }}
            />
            <Button type="submit" size="icon" aria-label="Enviar" disabled={!podeEnviar}>
              <Send className="size-4" />
            </Button>
          </div>
        </form>
      </section>
      {dados && <Dados conversa={conversa} onFechar={() => setDados(false)} />}
    </>
  );
}

function autor(m: Mensagem, equipe?: Map<string, string>) {
  if (!m.from_me) return null;
  if (m.author === "bot") return "Chatbot";
  if (m.author === "ai") return "Agente de IA";
  if (m.author === "automation") return "Automação";
  if (m.author === "phone") return "Pelo celular";
  return (m.sent_by && equipe?.get(m.sent_by)) || "Equipe";
}

function Balao({ m, quem }: { m: Mensagem; quem: string | null }) {
  const Icone =
    m.status === "sending"
      ? Clock
      : m.status === "failed"
        ? AlertTriangle
        : m.status === "sent"
          ? Check
          : CheckCheck;
  return (
    <div className={`flex ${m.from_me ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm sm:max-w-[70%] ${
          m.from_me ? "bg-primary text-primary-foreground" : "bg-card"
        }`}
      >
        {quem && <p className="mb-0.5 text-xs opacity-70">{quem}</p>}
        {m.kind !== "text" && <Midia m={m} />}
        {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
        <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] opacity-70">
          {timeShort(m.created_at)}
          {m.from_me && (
            <Icone
              className={`size-3.5 ${m.status === "read" ? "text-sky-300 opacity-100" : ""}`}
              aria-label={m.status === "failed" ? "Não enviada" : m.status}
            />
          )}
        </p>
        {m.status === "failed" && (
          <p className="mt-1 text-xs font-medium">Não enviada. {m.error}</p>
        )}
      </div>
    </div>
  );
}

const TIPO: Record<string, string> = {
  image: "Foto",
  audio: "Áudio",
  video: "Vídeo",
  document: "Arquivo",
  sticker: "Figurinha",
  other: "Mensagem que só aparece no celular",
};

function Midia({ m }: { m: Mensagem }) {
  const { data: url } = useQuery({
    queryKey: ["crm-midia", m.media_path],
    enabled: !!m.media_path,
    // o link vale 1 hora; renova antes
    staleTime: 50 * 60_000,
    refetchInterval: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await db.storage
        .from("crm-media")
        .createSignedUrl(m.media_path!, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  if (!url) return <p className="italic opacity-80">{m.file_name || TIPO[m.kind]}</p>;
  if (m.kind === "image" || m.kind === "sticker") {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img
          src={url}
          alt={TIPO[m.kind]}
          className={`mb-1 rounded-lg object-contain ${m.kind === "sticker" ? "max-h-28" : "max-h-72"}`}
        />
      </a>
    );
  }
  if (m.kind === "audio") return <audio controls src={url} className="mb-1 h-10 w-60 max-w-full" />;
  if (m.kind === "video") return <video controls src={url} className="mb-1 max-h-72 rounded-lg" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 underline">
      <FileText className="size-4 shrink-0" /> {m.file_name || TIPO[m.kind]}
    </a>
  );
}

function Dados({ conversa, onFechar }: { conversa: Conversa; onFechar: () => void }) {
  const qc = useQueryClient();
  const { data: etapas = [] } = useEtapas();
  const cliente = conversa.customers;
  const [nome, setNome] = useState(conversa.name ?? "");

  const { data: negocio } = useQuery({
    queryKey: ["crm-negocio-chat", conversa.id],
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data, error } = await db
        .from("crm_deals")
        .select("id, stage_id, value")
        .eq("chat_id", conversa.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data as { id: string; stage_id: string; value: number } | null;
    },
  });
  const { data: pedidos = [] } = useQuery({
    queryKey: ["crm-pedidos", cliente?.id],
    enabled: !!cliente,
    queryFn: async () => {
      const { data, error } = await db
        .from("sales")
        .select("id, sale_number, status, total, created_at")
        .eq("customer_id", cliente!.id)
        .order("created_at", { ascending: false })
        .limit(8);
      if (error) throw error;
      return data as {
        id: string;
        sale_number: number;
        status: string;
        total: number;
        created_at: string;
      }[];
    },
  });

  const pronto = () => {
    for (const k of ["crm-conversa", "crm-conversas", "crm-negocio-chat", "crm-negocios"]) {
      void qc.invalidateQueries({ queryKey: [k] });
    }
  };
  const falha = (e: Error) => void toast.error(e.message);
  const ligar = useMutation({
    mutationFn: async (id: string | null) => {
      const { error } = await db
        .from("crm_chats")
        .update({ customer_id: id })
        .eq("id", conversa.id);
      if (error) throw error;
      const { error: e2 } = await db
        .from("crm_deals")
        .update({ customer_id: id })
        .eq("chat_id", conversa.id);
      if (e2) throw e2;
    },
    onSuccess: pronto,
    onError: falha,
  });
  const cadastrar = useMutation({
    mutationFn: async () => {
      if (nome.trim().length < 2) throw new Error("Escreva o nome do cliente.");
      const { data, error } = await db
        .from("customers")
        .insert(
          customerPayload({
            ...emptyCustomerForm,
            name: nome.trim(),
            phone: telefone(conversa.phone),
          }),
        )
        .select("id")
        .single();
      if (error) throw error;
      await ligar.mutateAsync((data as { id: string }).id);
    },
    onSuccess: () => {
      toast.success("Cliente cadastrado");
      void qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: falha,
  });
  const mover = useMutation({
    mutationFn: async (etapa: string) => {
      const { error } = negocio
        ? await db.from("crm_deals").update({ stage_id: etapa }).eq("id", negocio.id)
        : await db
            .from("crm_deals")
            .insert({ chat_id: conversa.id, customer_id: cliente?.id ?? null, stage_id: etapa });
      if (error) throw error;
    },
    onSuccess: pronto,
    onError: falha,
  });

  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 lg:w-72">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Dados do cliente</h2>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label="Fechar dados"
          onClick={onFechar}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="chat-etapa">Etapa na pipeline</Label>
        <select
          id="chat-etapa"
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          value={negocio?.stage_id ?? ""}
          disabled={mover.isPending}
          onChange={(e) => e.target.value && mover.mutate(e.target.value)}
        >
          {!negocio && <option value="">Fora da pipeline</option>}
          {etapas.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      </div>
      {cliente ? (
        <>
          <div>
            <p className="text-sm font-medium">{cliente.name}</p>
            <p className="text-sm text-muted-foreground">{telefone(cliente.phone)}</p>
            <button
              type="button"
              className="mt-1 text-xs text-muted-foreground underline"
              onClick={() => ligar.mutate(null)}
            >
              Não é este cliente
            </button>
          </div>
          <Button size="sm" asChild>
            <Link to="/pdv" search={{ cliente: cliente.id }}>
              Lançar venda
            </Link>
          </Button>
          <div>
            <p className="mb-1.5 text-sm font-medium">Últimos pedidos</p>
            <div className="space-y-2">
              {pedidos.map((p) => (
                <div key={p.id} className="rounded-md border border-border px-3 py-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span>#{p.sale_number}</span>
                    <span className="font-medium">{brl(Number(p.total))}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {SITUACAO[p.status] ?? p.status} · {dateShort(p.created_at)}
                  </p>
                </div>
              ))}
              {pedidos.length === 0 && (
                <p className="text-sm text-muted-foreground">Nenhum pedido ainda.</p>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <Label>Ligar a um cliente cadastrado</Label>
            <BuscaCliente value={null} onChange={(c) => c && ligar.mutate(c.id)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="chat-novo-cliente">Ou cadastrar agora</Label>
            <Input
              id="chat-novo-cliente"
              placeholder="Nome do cliente"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={cadastrar.isPending}
              onClick={() => cadastrar.mutate()}
            >
              Cadastrar cliente
            </Button>
          </div>
        </>
      )}
    </aside>
  );
}

function NovaConversa({
  onClose,
  onAbrir,
}: {
  onClose: () => void;
  onAbrir: (id: string) => void;
}) {
  const [numero, setNumero] = useState("");
  const abrir = useMutation({
    mutationFn: abrirConversa,
    onSuccess: onAbrir,
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nova conversa</DialogTitle>
          <DialogDescription>Nada é enviado até você escrever a mensagem.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label>Cliente cadastrado</Label>
          <BuscaCliente value={null} onChange={(c) => c && abrir.mutate({ cliente: c.id })} />
        </div>
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            abrir.mutate({ numero });
          }}
        >
          <Label htmlFor="nova-numero">Ou um número com DDD</Label>
          <div className="flex gap-2">
            <Input
              id="nova-numero"
              inputMode="tel"
              placeholder="(81) 99999-8888"
              value={numero}
              onChange={(e) => setNumero(e.target.value)}
            />
            <Button type="submit" disabled={!numero.trim() || abrir.isPending}>
              Abrir
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
