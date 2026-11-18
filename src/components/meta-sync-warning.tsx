import { Link } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MetaSyncResult } from "@/lib/meta-sync";

export function MetaSyncWarning({ failure }: { failure: Extract<MetaSyncResult, { ok: false }> | null }) {
  if (!failure) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 border-l-2 border-warning bg-warning/10 p-3 text-sm">
      <TriangleAlert className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1">{failure.message}</p>
      {failure.needsReconnect && <Button asChild variant="outline" size="sm"><Link to="/configuracoes">Configurações Meta</Link></Button>}
    </div>
  );
}