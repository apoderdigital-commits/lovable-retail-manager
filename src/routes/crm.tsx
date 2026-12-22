import { createFileRoute, redirect } from "@tanstack/react-router";

// o antigo CRM virou a Pipeline; favorito salvo continua abrindo
export const Route = createFileRoute("/crm")({
  beforeLoad: () => {
    throw redirect({ to: "/pipeline" });
  },
});
