// Abas fixas do cabeçalho (#540, proposta aprovada em 11/12): sempre visíveis, também no celular. Esconder a
// aba de Coordenação é só conforto (R15): cada tela da coordenação continua perguntando ao banco.
import type { CoordinationScope, CoordinationScopeKind } from "./coordination-scopes";

export const tabKeys = ["home", "tasks", "house", "coordination", "account"] as const;
export type TabKey = (typeof tabKeys)[number];
export type Tab = { readonly key: TabKey; readonly href: string };

/** A entrada de cada área. */
const TAB_HREF: Readonly<Record<TabKey, string>> = {
  home: "/inicio",
  tasks: "/tarefas",
  house: "/casa",
  coordination: "/coordenacao",
  account: "/conta",
};

/**
 * As seções de cada aba: a rota e as páginas abaixo dela marcam a aba. Medalhas e participação não são
 * configuração da conta: ficam no Início, que tem os atalhos para elas.
 */
const SECTIONS: ReadonlyArray<readonly [string, TabKey]> = [
  ["/inicio", "home"],
  ["/medalhas", "home"],
  ["/participacao", "home"],
  ["/tarefas", "tasks"],
  ["/casa", "house"],
  ["/coordenacao", "coordination"],
  ["/conta", "account"],
];

/**
 * Papéis cuja tela a `/coordenacao` de hoje abre (a do gestor). Monitor e coordenador de casa entram
 * quando ganharem tela (#540, PRs 6 e 7b); até lá a aba os levaria de volta ao início.
 */
const KINDS_WITH_SCREEN: ReadonlySet<CoordinationScopeKind> = new Set(["national", "state", "region"]);

function normalize(pathname: string): string {
  return pathname.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
}

/** A aba da área em que `pathname` está, ou `null` fora das abas (ex.: o perfil de outra pessoa). */
export function activeTab(pathname: string): TabKey | null {
  const path = normalize(pathname);
  const section = SECTIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return section?.[1] ?? null;
}

/** A aba de Coordenação aparece só para quem tem um papel com tela. Falha na leitura (`null`) esconde. */
export function hasCoordinationTab(scopes: readonly CoordinationScope[] | null): boolean {
  return scopes?.some((scope) => KINDS_WITH_SCREEN.has(scope.kind)) ?? false;
}

/** As abas na ordem fixa; a de Coordenação só com `hasCoordination`. */
export function visibleTabs({ hasCoordination }: { readonly hasCoordination: boolean }): Tab[] {
  return tabKeys.filter((key) => key !== "coordination" || hasCoordination).map((key) => ({ key, href: TAB_HREF[key] }));
}
