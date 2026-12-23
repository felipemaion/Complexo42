// Abas fixas do cabeçalho (#540, proposta aprovada em 11/12): sempre visíveis, também no celular. Esconder a
// aba de Coordenação é só conforto (R15): cada tela da coordenação continua perguntando ao banco.
import type { CoordinationScope } from "./coordination-scopes";
import { screenScopes } from "./coordination-screens";

export const tabKeys = ["home", "tasks", "messages", "house", "coordination", "account"] as const;
export type TabKey = (typeof tabKeys)[number];
export type Tab = { readonly key: TabKey; readonly href: string };

/** A entrada de cada área. */
const TAB_HREF: Readonly<Record<TabKey, string>> = {
  home: "/inicio",
  tasks: "/tarefas",
  messages: "/mensagens",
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
  ["/pontos", "home"],
  ["/participacao", "home"],
  ["/tarefas", "tasks"],
  ["/mensagens", "messages"],
  ["/casa", "house"],
  ["/coordenacao", "coordination"],
  ["/conta", "account"],
];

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
  return screenScopes(scopes).length > 0;
}

/** As abas na ordem fixa; a de Coordenação só com `hasCoordination` e a de Mensagens só com elas ligadas (ADR 0023). */
export function visibleTabs({ hasCoordination, hasMessages = false }: { readonly hasCoordination: boolean; readonly hasMessages?: boolean }): Tab[] {
  const shown: Partial<Record<TabKey, boolean>> = { coordination: hasCoordination, messages: hasMessages };
  return tabKeys.filter((key) => shown[key] ?? true).map((key) => ({ key, href: TAB_HREF[key] }));
}
