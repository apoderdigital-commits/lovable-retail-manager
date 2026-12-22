import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useEtapas } from "@/lib/crm";
import { seletor, useChaveIA, useSalvarBot, type Chatbot, type Opcao } from "./comum";

const MODOS = [
  { id: "desligado", titulo: "Desligado", texto: "Só a equipe responde." },
  { id: "menu", titulo: "Menu de opções", texto: "O cliente escolhe um número e o robô segue." },
  { id: "ia", titulo: "Agente de IA", texto: "A IA conversa e consulta produtos e pedidos." },
] as const;
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

export function ChatbotConfig({ inicial }: { inicial: Chatbot }) {
  const { data: etapas = [] } = useEtapas();
  const { data: chave } = useChaveIA();
  const salvar = useSalvarBot("chatbot");
  const [c, setC] = useState<Required<Chatbot>>({
    modo: inicial.modo ?? "desligado",
    quando: inicial.quando ?? "sempre",
    abre: inicial.abre ?? "08:00",
    fecha: inicial.fecha ?? "18:00",
    dias: inicial.dias ?? [1, 2, 3, 4, 5, 6],
    saudacao:
      inicial.saudacao ?? "Oi, {{cliente}}! Bem-vindo à Vieira Perfumes. Como posso ajudar?",
    opcoes: inicial.opcoes ?? [
      {
        titulo: "Falar com um atendente",
        resposta: "Certo! Já vou chamar alguém.",
        acao: "atendente",
      },
    ],
    nao_entendi: inicial.nao_entendi ?? "Não entendi. Responda com o número de uma das opções:",
    pausa_horas: inicial.pausa_horas ?? 12,
  });
  const mudar = (x: Partial<Chatbot>) => setC((v) => ({ ...v, ...x }) as Required<Chatbot>);
  const opcao = (i: number, x: Partial<Opcao>) =>
    mudar({ opcoes: c.opcoes.map((o, j) => (j === i ? { ...o, ...x } : o)) });

  const gravar = () => {
    const usaIA = c.modo === "ia" || (c.modo === "menu" && c.opcoes.some((o) => o.acao === "ia"));
    const erro =
      usaIA && !chave
        ? "Antes de usar a IA, salve a chave na aba Agente de IA."
        : c.modo === "menu" && !c.opcoes.length
          ? "O menu precisa de pelo menos uma opção."
          : c.modo === "menu" && c.opcoes.some((o) => !o.titulo.trim())
            ? "Toda opção precisa de um nome."
            : c.modo === "menu" && c.opcoes.some((o) => o.acao === "etapa" && !o.stage_id)
              ? "Escolha a etapa das opções que movem o card."
              : c.quando === "fora" && (!c.abre || !c.fecha || c.abre >= c.fecha)
                ? "Confira o horário da loja."
                : null;
    if (erro) return void toast.error(erro);
    salvar.mutate(c);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <div className="panel space-y-5 p-4">
        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-medium">Quem responde o cliente</legend>
          {MODOS.map((m) => (
            <label
              key={m.id}
              className={`cursor-pointer rounded-lg border p-3 ${c.modo === m.id ? "border-primary bg-muted/50" : "border-border"}`}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="radio"
                  name="modo"
                  checked={c.modo === m.id}
                  onChange={() => mudar({ modo: m.id })}
                />
                {m.titulo}
              </span>
              <span className="mt-1 block text-xs text-muted-foreground">{m.texto}</span>
            </label>
          ))}
        </fieldset>

        {c.modo !== "desligado" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="bot-quando">Quando o robô responde</Label>
              <select
                id="bot-quando"
                className={`${seletor} block`}
                value={c.quando}
                onChange={(e) => mudar({ quando: e.target.value as "sempre" | "fora" })}
              >
                <option value="sempre">O tempo todo</option>
                <option value="fora">Só com a loja fechada</option>
              </select>
              {c.quando === "fora" && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  A loja abre
                  <Input
                    type="time"
                    aria-label="Abre"
                    className="w-28"
                    value={c.abre}
                    onChange={(e) => mudar({ abre: e.target.value })}
                  />
                  e fecha
                  <Input
                    type="time"
                    aria-label="Fecha"
                    className="w-28"
                    value={c.fecha}
                    onChange={(e) => mudar({ fecha: e.target.value })}
                  />
                  <span className="flex flex-wrap gap-1">
                    {DIAS.map((d, i) => (
                      <Button
                        key={d}
                        type="button"
                        size="sm"
                        className="h-8 px-2.5"
                        aria-pressed={c.dias.includes(i)}
                        variant={c.dias.includes(i) ? "default" : "outline"}
                        onClick={() =>
                          mudar({
                            dias: c.dias.includes(i)
                              ? c.dias.filter((x) => x !== i)
                              : [...c.dias, i],
                          })
                        }
                      >
                        {d}
                      </Button>
                    ))}
                  </span>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-pausa">
                Quando alguém da equipe responder, o robô se cala por (horas)
              </Label>
              <Input
                id="bot-pausa"
                type="number"
                min={1}
                max={168}
                className="w-24"
                value={c.pausa_horas}
                onChange={(e) => mudar({ pausa_horas: Number(e.target.value) || 12 })}
              />
            </div>
          </>
        )}

        {c.modo === "menu" && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="bot-saudacao">Mensagem de boas-vindas</Label>
              <Textarea
                id="bot-saudacao"
                rows={3}
                value={c.saudacao}
                onChange={(e) => mudar({ saudacao: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                {"{{cliente}}"} vira o primeiro nome do cliente.
              </p>
            </div>
            <div className="space-y-3">
              <p className="text-sm font-medium">Opções do menu</p>
              {c.opcoes.map((o, i) => (
                <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex items-center gap-2">
                    <span className="w-5 text-sm font-semibold">{i + 1}</span>
                    <Input
                      aria-label={`Nome da opção ${i + 1}`}
                      placeholder="Ex.: Ver preços"
                      maxLength={60}
                      value={o.titulo}
                      onChange={(e) => opcao(i, { titulo: e.target.value })}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      aria-label={`Apagar opção ${i + 1}`}
                      onClick={() => mudar({ opcoes: c.opcoes.filter((_, j) => j !== i) })}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                  <Textarea
                    aria-label={`Resposta da opção ${i + 1}`}
                    rows={2}
                    placeholder="O que o robô responde"
                    value={o.resposta}
                    onChange={(e) => opcao(i, { resposta: e.target.value })}
                  />
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    Depois:
                    <select
                      aria-label={`Depois da opção ${i + 1}`}
                      className={seletor}
                      value={o.acao}
                      onChange={(e) => opcao(i, { acao: e.target.value as Opcao["acao"] })}
                    >
                      <option value="nada">Continua no menu</option>
                      <option value="atendente">Chama um atendente</option>
                      <option value="ia">Passa para o agente de IA</option>
                      <option value="etapa">Move o card na pipeline</option>
                    </select>
                    {o.acao === "etapa" && (
                      <select
                        aria-label={`Etapa da opção ${i + 1}`}
                        className={seletor}
                        value={o.stage_id ?? ""}
                        onChange={(e) => opcao(i, { stage_id: e.target.value })}
                      >
                        <option value="">Escolha a etapa</option>
                        {etapas.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              ))}
              {c.opcoes.length < 9 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    mudar({ opcoes: [...c.opcoes, { titulo: "", resposta: "", acao: "nada" }] })
                  }
                >
                  <Plus className="mr-1.5 size-4" /> Nova opção
                </Button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-nao">Quando não entender</Label>
              <Input
                id="bot-nao"
                value={c.nao_entendi}
                onChange={(e) => mudar({ nao_entendi: e.target.value })}
              />
              <p className="text-xs text-muted-foreground">
                Na segunda vez seguida, o robô chama um atendente.
              </p>
            </div>
          </>
        )}
        <Button disabled={salvar.isPending} onClick={gravar}>
          Salvar chatbot
        </Button>
      </div>

      {c.modo === "menu" && (
        <div className="panel h-fit p-4">
          <p className="mb-2 text-sm font-medium">Como o cliente vê</p>
          <div className="whitespace-pre-wrap break-words rounded-xl bg-muted px-3 py-2 text-sm">
            {c.saudacao.replaceAll("{{cliente}}", "Maria")}
            {"\n\n"}
            {c.opcoes.map((o, i) => (
              <span key={i} className="block">
                <strong>{i + 1}</strong> - {o.titulo || "…"}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
