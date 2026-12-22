import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db, telefone, type ClienteCurto } from "@/lib/crm";

/** Acha um cliente cadastrado por nome ou telefone, buscando no banco. */
export function BuscaCliente({
  value,
  onChange,
}: {
  value: ClienteCurto | null;
  onChange: (c: ClienteCurto | null) => void;
}) {
  const [texto, setTexto] = useState("");
  const [termo, setTermo] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTermo(texto.trim()), 300);
    return () => clearTimeout(t);
  }, [texto]);

  const { data: achados = [], isFetching } = useQuery({
    queryKey: ["crm-busca-cliente", termo],
    enabled: termo.length >= 2,
    queryFn: async () => {
      const digitos = termo.replace(/\D/g, "");
      const q = db.from("customers").select("id, name, phone").order("name").limit(8);
      // telefone é gravado de vários jeitos: casa os dígitos com o que houver no meio
      const { data, error } = await (digitos.length >= 4
        ? q.ilike("phone", `%${digitos.split("").join("%")}%`)
        : q.ilike("name", `%${termo.replace(/[%_\\]/g, "")}%`));
      if (error) throw error;
      return data as ClienteCurto[];
    },
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-input px-3 py-2 text-sm">
        <span className="min-w-0 truncate">
          {value.name}
          <span className="ml-2 text-muted-foreground">{telefone(value.phone)}</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-6"
          aria-label="Trocar cliente"
          onClick={() => onChange(null)}
        >
          <X className="size-3.5" />
        </Button>
      </div>
    );
  }
  return (
    <div>
      <Input
        aria-label="Buscar cliente"
        placeholder="Nome ou telefone do cliente"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
      />
      {termo.length >= 2 && (
        <div className="mt-1 max-h-52 overflow-y-auto rounded-md border border-border">
          {achados.map((c) => (
            <button
              key={c.id}
              type="button"
              className="flex w-full justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
              onClick={() => {
                onChange(c);
                setTexto("");
              }}
            >
              <span className="truncate">{c.name}</span>
              <span className="shrink-0 text-muted-foreground">{telefone(c.phone)}</span>
            </button>
          ))}
          {achados.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">
              {isFetching ? "Buscando…" : "Nenhum cliente encontrado."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
