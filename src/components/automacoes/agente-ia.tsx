import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { db } from "@/lib/crm";
import { chamarFuncao } from "@/lib/funcao";
import { seletor, useChaveIA, useSalvarBot, type Chatbot, type ConfigIA } from "./comum";

const MODELOS = [
  { id: "claude-opus-5-6", label: "Claude Opus: o mais capaz, custo maior" },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet: metade do custo do Opus" },
  { id: "claude-haiku-5-5", label: "Claude Haiku: o mais barato e rápido" },
];
type Fala = { role: "user" | "assistant"; content: string };

export function AgenteIA({ inicial, emUso }: { inicial: ConfigIA; emUso: Chatbot["modo"] }) {
  const qc = useQueryClient();
  const salvar = useSalvarBot("ia");
  const { data: final } = useChaveIA();
  const [chave, setChave] = useState("");
  const [modelo, setModelo] = useState(inicial.modelo ?? "claude-opus-5-6");
  const [instrucoes, setInstrucoes] = useState(inicial.instrucoes ?? "");
  const [conversa, setConversa] = useState<Fala[]>([]);
  const [fala, setFala] = useState("");

  const salvarChave = useMutation({
    mutationFn: async (valor: string) => {
      const { error } = await db.rpc("save_crm_ai_key", { p_key: valor });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Chave salva");
      setChave("");
      void qc.invalidateQueries({ queryKey: ["crm-chave-ia"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const testar = useMutation({
    mutationFn: async (texto: string) => {
      const nova: Fala[] = [...conversa, { role: "user", content: texto }];
      setConversa(nova);
      setFala("");
      const r = await chamarFuncao<{ texto: string; atendente: boolean }>("crm", {
        acao: "testar_ia",
        conversa: nova,
      });
      setConversa([
        ...nova,
        {
          role: "assistant",
          content: `${r.texto}${r.atendente ? "\n\n[aqui a conversa iria para um atendente]" : ""}`,
        },
      ]);
    },
    onError: (e: Error, texto) => {
      toast.error(e.message);
      setConversa(conversa);
      setFala(texto);
    },
  });

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="panel space-y-5 p-4">
        <p className="text-sm text-muted-foreground">
          O agente consulta produtos, preços e os pedidos do próprio cliente. Para fechar a compra
          ele chama um atendente.{" "}
          {emUso === "ia"
            ? "Está ligado no Chatbot."
            : "Para usar, escolha Agente de IA na aba Chatbot."}
        </p>
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            salvarChave.mutate(chave);
          }}
        >
          <Label htmlFor="ia-chave" className="flex items-center gap-2">
            Chave da API da Anthropic
            {final && <Badge variant="secondary">salva, termina em {final}</Badge>}
          </Label>
          <div className="flex gap-2">
            <Input
              id="ia-chave"
              type="password"
              autoComplete="off"
              placeholder={final ? "Colar outra para trocar" : "sk-ant-…"}
              value={chave}
              onChange={(e) => setChave(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              disabled={!chave.trim() || salvarChave.isPending}
            >
              Salvar chave
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Criada em platform.claude.com. O uso é cobrado nessa conta, por mensagem.
          </p>
        </form>
        <div className="space-y-1.5">
          <Label htmlFor="ia-modelo">Modelo</Label>
          <select
            id="ia-modelo"
            className={`${seletor} w-full`}
            value={modelo}
            onChange={(e) => setModelo(e.target.value)}
          >
            {MODELOS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ia-instrucoes">O que ele precisa saber da loja</Label>
          <Textarea
            id="ia-instrucoes"
            rows={10}
            maxLength={12000}
            placeholder={
              "Horário de funcionamento, bairros e taxa de entrega, formas de pagamento, política de troca, jeito de falar…"
            }
            value={instrucoes}
            onChange={(e) => setInstrucoes(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            O que não estiver aqui ele não inventa: chama um atendente.
          </p>
        </div>
        <Button
          disabled={salvar.isPending}
          onClick={() => salvar.mutate({ modelo, instrucoes: instrucoes.trim() })}
        >
          Salvar agente
        </Button>
      </div>

      <div className="panel flex h-[32rem] flex-col p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-medium">Testar aqui</p>
          <Button
            variant="ghost"
            size="sm"
            disabled={!conversa.length || testar.isPending}
            onClick={() => setConversa([])}
          >
            Limpar
          </Button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto rounded-lg bg-muted/40 p-3">
          {conversa.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Escreva como se fosse um cliente. Nada vai para o WhatsApp. O teste usa a versão salva
              e gasta da conta da IA.
            </p>
          )}
          {conversa.map((f, i) => (
            <p
              key={i}
              className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm ${f.role === "user" ? "bg-card" : "ml-auto bg-primary text-primary-foreground"}`}
            >
              {f.content}
            </p>
          ))}
          {testar.isPending && (
            <p className="text-right text-xs text-muted-foreground">Escrevendo…</p>
          )}
        </div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (fala.trim() && !testar.isPending) testar.mutate(fala.trim());
          }}
        >
          <Input
            aria-label="Mensagem de teste"
            placeholder={final ? "Tem Asad?" : "Salve a chave para testar"}
            disabled={!final}
            maxLength={2000}
            value={fala}
            onChange={(e) => setFala(e.target.value)}
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Enviar teste"
            disabled={!fala.trim() || testar.isPending}
          >
            <Send className="size-4" />
          </Button>
        </form>
      </div>
    </div>
  );
}
