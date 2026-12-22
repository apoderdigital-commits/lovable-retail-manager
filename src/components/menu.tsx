import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  BarChart3,
  Bike,
  Bot,
  ChevronDown,
  Columns3,
  Gauge,
  Headset,
  History,
  LayoutDashboard,
  LineChart,
  Megaphone,
  MessagesSquare,
  Package,
  Plug,
  Radio,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  TriangleAlert,
  Truck,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useNaoLidas } from "@/lib/crm";

export type Acesso = "staff" | "admin" | "courier";
type Item = { to: string; label: string; icon: LucideIcon; access: Acesso };
type Grupo = { id: string; label: string; icon: LucideIcon; itens: Item[] };

const PAINEL: Item = { to: "/", label: "Painel", icon: LayoutDashboard, access: "staff" };
const NOVA_VENDA: Item = { to: "/pdv", label: "Nova venda", icon: ShoppingCart, access: "staff" };

const GRUPOS: Grupo[] = [
  {
    id: "comercial",
    label: "Comercial",
    icon: ShoppingBag,
    itens: [
      { to: "/pedidos", label: "Pedidos", icon: Receipt, access: "staff" },
      { to: "/vendas", label: "Histórico de vendas", icon: History, access: "staff" },
      { to: "/produtos", label: "Produtos", icon: Package, access: "staff" },
    ],
  },
  {
    id: "atendimento",
    label: "Atendimento",
    icon: Headset,
    itens: [
      { to: "/chat", label: "Chat", icon: MessagesSquare, access: "staff" },
      { to: "/pipeline", label: "Pipeline", icon: Columns3, access: "staff" },
      { to: "/clientes", label: "Clientes", icon: Users, access: "staff" },
    ],
  },
  {
    id: "entregas",
    label: "Entregas",
    icon: Truck,
    itens: [
      { to: "/entregas", label: "Fila de entregas", icon: Truck, access: "staff" },
      { to: "/rastreio", label: "Rastreio", icon: Radio, access: "staff" },
      { to: "/entregador", label: "Minha rota", icon: Bike, access: "courier" },
      { to: "/entregas-dashboard", label: "Desempenho", icon: Gauge, access: "staff" },
    ],
  },
  // números da loja: só admin (vendedor não vê faturamento, gasto nem lucro)
  {
    id: "gestao",
    label: "Gestão",
    icon: LineChart,
    itens: [
      { to: "/financeiro", label: "Financeiro", icon: Wallet, access: "admin" },
      { to: "/marketing", label: "Marketing", icon: Megaphone, access: "admin" },
      { to: "/relatorios", label: "Relatórios", icon: BarChart3, access: "admin" },
    ],
  },
  {
    id: "administracao",
    label: "Administração",
    icon: Wrench,
    itens: [
      { to: "/usuarios", label: "Usuários", icon: ShieldCheck, access: "admin" },
      { to: "/automacoes", label: "Automações", icon: Bot, access: "admin" },
      { to: "/integracoes", label: "Integrações", icon: Plug, access: "admin" },
      { to: "/configuracoes", label: "Configurações", icon: Settings, access: "admin" },
      { to: "/log-de-erros", label: "Log de erros", icon: TriangleAlert, access: "admin" },
    ],
  },
];

const TODOS = [PAINEL, NOVA_VENDA, ...GRUPOS.flatMap((g) => g.itens)];

/** Quem pode abrir a tela; undefined = rota fora do menu. */
export const acessoDaRota = (pathname: string) => TODOS.find((i) => i.to === pathname)?.access;

const CHAVE = "vieira-menu-abertos";
function lerAbertos(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function Menu({
  pathname,
  pode,
  onNavigate,
}: {
  pathname: string;
  pode: (acesso: Acesso) => boolean;
  onNavigate?: () => void;
}) {
  const grupos = GRUPOS.map((g) => ({ ...g, itens: g.itens.filter((i) => pode(i.access)) })).filter(
    (g) => g.itens.length > 0,
  );
  const [abertos, setAbertos] = useState(() => {
    const atual = GRUPOS.find((g) => g.itens.some((i) => i.to === pathname))?.id;
    return new Set([...lerAbertos(), ...(atual ? [atual] : [])]);
  });

  const naoLidas = useNaoLidas(pode("staff"));
  const aviso = naoLidas > 0 && (
    <span
      title="Conversas esperando resposta"
      className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-success px-1.5 text-xs font-semibold text-success-foreground"
    >
      {naoLidas > 99 ? "99+" : naoLidas}
    </span>
  );

  const alternar = (id: string) => {
    const novo = new Set(abertos);
    if (!novo.delete(id)) novo.add(id);
    setAbertos(novo);
    try {
      localStorage.setItem(CHAVE, JSON.stringify([...novo]));
    } catch {
      // sem armazenamento: só não lembra na próxima visita
    }
  };

  const link = (item: Item, dentro = false) => {
    const active = pathname === item.to;
    return (
      <Link
        key={item.to}
        to={item.to}
        onClick={onNavigate}
        className={`flex items-center gap-2.5 rounded-lg py-2 text-sm transition-colors ${
          dentro ? "pl-9 pr-3" : "px-3"
        } ${
          active
            ? "bg-sidebar-accent font-semibold text-sidebar-accent-foreground"
            : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60"
        }`}
      >
        {!dentro && <item.icon className="size-4" />}
        {item.label}
        {item.to === "/chat" && aviso}
      </Link>
    );
  };

  // entregador puro tem uma tela só: grupo ali seria um clique à toa
  if (!pode("staff")) return <>{grupos.flatMap((g) => g.itens).map((i) => link(i))}</>;

  return (
    <>
      <Link
        to={NOVA_VENDA.to}
        onClick={onNavigate}
        className="mb-2 flex items-center justify-center gap-2 rounded-lg bg-sidebar-primary px-3 py-2.5 text-sm font-semibold text-sidebar-primary-foreground transition-opacity hover:opacity-90"
      >
        <NOVA_VENDA.icon className="size-4" /> {NOVA_VENDA.label}
      </Link>
      {link(PAINEL)}
      {grupos.map((g) => {
        const aberto = abertos.has(g.id);
        return (
          <div key={g.id}>
            <button
              type="button"
              aria-expanded={aberto}
              onClick={() => alternar(g.id)}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/60"
            >
              <g.icon className="size-4" />
              <span className="flex-1">{g.label}</span>
              {g.id === "atendimento" && !aberto && aviso}
              <ChevronDown
                className={`size-4 opacity-60 transition-transform ${aberto ? "rotate-180" : ""}`}
              />
            </button>
            {aberto && (
              <div className="mt-0.5 flex flex-col gap-0.5">
                {g.itens.map((i) => link(i, true))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
