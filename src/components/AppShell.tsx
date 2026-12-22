import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { LogOut, Menu as MenuIcon, Store } from "lucide-react";
import { useAuth, ROLE_LABEL } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { acessoDaRota, Menu, type Acesso } from "@/components/menu";
import logoUrl from "@/assets/logo-vieira.png";

// a única rota que um entregador puro alcança
const COURIER_HOME = "/entregador";

export function Logo({ size = "size-9" }: { size?: string }) {
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <span
        className={`grid ${size} place-items-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground`}
      >
        <Store className="size-5" />
      </span>
    );
  }

  return (
    <img
      src={logoUrl}
      alt="Vieira Perfumes"
      className={`${size} shrink-0 rounded-lg object-contain`}
      onError={() => setBroken(true)}
    />
  );
}

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { user, loading, role, roles, isAdmin, isStaff, isCourier, fullName, signOut } = useAuth();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [menuAberto, setMenuAberto] = useState(false);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate({ to: "/auth" });
      return;
    }
    // entregador sem papel de equipe não sai da própria rota
    if (isCourier && !isStaff && pathname !== COURIER_HOME) {
      navigate({ to: COURIER_HOME });
    }
  }, [loading, user, isCourier, isStaff, pathname, navigate]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Carregando...
      </div>
    );
  }

  // usuário autenticado mas sem papel nenhum: sem isso a pessoa veria
  // telas vazias sem entender por quê
  if (roles.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-display text-lg font-semibold">Acesso ainda não liberado</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Sua conta foi criada, mas nenhum papel foi atribuído a ela. Peça a um administrador para
          liberar seu acesso.
        </p>
        <Button variant="outline" size="sm" onClick={() => signOut()}>
          <LogOut className="mr-2 size-4" /> Sair
        </Button>
      </div>
    );
  }

  const pode = (acesso: Acesso) =>
    acesso === "admin" ? isAdmin : acesso === "staff" ? isStaff : isCourier || isAdmin;

  // esconder do menu não basta: quem digitar o endereço também não entra
  const acesso = acessoDaRota(pathname);
  if (acesso && !pode(acesso)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="font-display text-lg font-semibold">Área restrita</p>
        <p className="max-w-sm text-sm text-muted-foreground">
          Seu acesso não inclui esta tela. Fale com um administrador se precisar dela.
        </p>
        <Button variant="outline" size="sm" asChild>
          <Link to="/">Voltar ao painel</Link>
        </Button>
      </div>
    );
  }

  const logout = async () => {
    await signOut();
    navigate({ to: "/auth" });
  };

  return (
    <div className="flex min-h-screen w-full bg-background">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-sidebar px-3 py-5 text-sidebar-foreground md:flex">
        <div className="mb-7 flex items-center gap-2.5 px-2">
          <Logo />
          <span className="font-display text-lg font-semibold">Vieira Perfumes</span>
        </div>
        <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto [scrollbar-color:var(--sidebar-accent)_transparent] [scrollbar-width:thin]">
          <Menu pathname={pathname} pode={pode} />
        </nav>
        <div className="mt-4 rounded-lg bg-sidebar-accent/50 p-3">
          <p className="truncate text-sm font-medium">{fullName || user.email}</p>
          <p className="mt-0.5 text-xs text-sidebar-foreground/60">
            {role ? ROLE_LABEL[role] : ""}
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 w-full justify-start px-2 text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            onClick={logout}
          >
            <LogOut className="mr-2 size-4" /> Sair
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* no celular a barra lateral some, então quem está logado e o botão
            de sair vão para uma faixa no topo */}
        <div className="flex items-center gap-2 border-b border-border bg-sidebar px-4 py-2 text-sidebar-foreground md:hidden">
          <Sheet open={menuAberto} onOpenChange={setMenuAberto}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Abrir menu"
                className="shrink-0 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <MenuIcon className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="left"
              aria-describedby={undefined}
              className="flex w-72 flex-col border-sidebar-border bg-sidebar px-3 py-5 text-sidebar-foreground"
            >
              <SheetTitle className="flex items-center gap-2.5 px-2 text-sidebar-foreground">
                <Logo /> Vieira Perfumes
              </SheetTitle>
              <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto [scrollbar-color:var(--sidebar-accent)_transparent] [scrollbar-width:thin]">
                <Menu pathname={pathname} pode={pode} onNavigate={() => setMenuAberto(false)} />
              </nav>
            </SheetContent>
          </Sheet>
          <Logo size="size-7" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{fullName || user.email}</p>
            {role && <p className="text-[11px] text-sidebar-foreground/60">{ROLE_LABEL[role]}</p>}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            onClick={logout}
          >
            <LogOut className="mr-1.5 size-4" /> Sair
          </Button>
        </div>

        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-5 py-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-foreground">{title}</h1>
            {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2">{actions}</div>
        </header>

        <main className="flex-1 p-5">{children}</main>
      </div>
    </div>
  );
}

export function Metric({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "accent" | "warning";
}) {
  return (
    <div className="panel p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={`mt-2 font-display text-2xl font-semibold ${
          tone === "warning"
            ? "text-warning"
            : tone === "accent"
              ? "text-accent"
              : "text-foreground"
        }`}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function StockBadge({ stock, min }: { stock: number; min: number }) {
  if (stock <= 0) return <Badge variant="destructive">Sem estoque</Badge>;
  if (stock <= min)
    return (
      <Badge className="border-transparent bg-warning text-warning-foreground">Estoque baixo</Badge>
    );
  return <Badge variant="secondary">Ok</Badge>;
}
