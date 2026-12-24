// Telas da coordenação por escopo (#540, PR 5): a entrada `/coordenacao` abre o seletor para quem tem
// duas ou mais telas e leva direto à tela de quem tem uma só; cada tela mostra só os comandos daquele
// escopo. Só conforto (R15): cada comando continua perguntando ao banco o que a pessoa pode fazer.
import type { CoordinationScope, CoordinationScopeKind } from "./coordination-scopes";

/** Escopos que têm tela: a do gestor, a da monitoria (#540, PR 6) e a da coordenação da casa (PR 7b). */
const KINDS_WITH_SCREEN: ReadonlySet<CoordinationScopeKind> = new Set(["national", "state", "region", "monitoring", "house"]);

/** As telas que a pessoa abre hoje, na ordem dos escopos (do maior para o menor). Falha na leitura: nenhuma. */
export function screenScopes(scopes: readonly CoordinationScope[] | null): CoordinationScope[] {
  return (scopes ?? []).filter((scope) => KINDS_WITH_SCREEN.has(scope.kind));
}

export type CoordinationEntry =
  | { readonly kind: "none" }
  | { readonly kind: "direct"; readonly href: string }
  | { readonly kind: "picker"; readonly scopes: readonly CoordinationScope[] };

/** O que a `/coordenacao` faz: nada a mostrar, a tela do único escopo ou o seletor. */
export function coordinationEntry(scopes: readonly CoordinationScope[] | null): CoordinationEntry {
  const screens = screenScopes(scopes);
  if (screens.length === 0) return { kind: "none" };
  if (screens.length === 1) return { kind: "direct", href: screens[0]!.href };
  return { kind: "picker", scopes: screens };
}

/** A tela pedida pelo endereço, se é um escopo da pessoa; fora dele, `null` (a página responde 404). */
export function screenAt(scopes: readonly CoordinationScope[] | null, href: string): CoordinationScope | null {
  return screenScopes(scopes).find((scope) => scope.href === href) ?? null;
}

/** Endereço de uma tela de escopo (a nacional, a de uma UF, a de uma região, a da monitoria ou a da casa), com ou sem barra no fim. */
export function isScopeScreenPath(pathname: string): boolean {
  return /^\/coordenacao\/(nacional|estadual\/[^/?#]+|regional\/[^/?#]+|monitoria\/[^/?#]+|casa\/[^/?#]+\/[^/?#]+)\/?(?:[?#].*)?$/.test(pathname);
}

/** Os comandos de uma tela, na ordem em que aparecem. */
export const coordinationCommands = [
  "waitlist",
  "memberBlock",
  "messageReports",
  "roles",
  "states",
  "regions",
  "allowlist",
  "news",
  "peopleSearch",
  "houseMembers",
  "memberMap",
  "teams",
  "missions",
  "badges",
  "activities",
  "results",
  "queue",
  "delegations",
  "window",
  "academy",
  "skillsQueue",
  "skillsCatalog",
  "nationalSeries",
] as const;
export type CoordinationCommand = (typeof coordinationCommands)[number];

/** Os de todo gestor, em qualquer escopo: o banco recorta cada um à unidade e às de baixo. */
const MANAGER: ReadonlySet<CoordinationCommand> = new Set(["waitlist", "memberBlock", "messageReports", "roles", "news", "peopleSearch", "memberMap", "teams", "missions", "badges"]);
/** O monitor (#28, #29, #35, #24): equipes, medalhas e o mapa, no escopo dele. O resto é de gestor e o banco recusa. */
const MONITOR: ReadonlySet<CoordinationCommand> = new Set(["memberMap", "teams", "missions", "badges"]);
/**
 * O coordenador de casa (#540, PR 7b): a busca por habilidade e coorte, que o banco recorta à casa no território
 * (`search_people_by_skills`, `academy_cohort_candidates`), a lista dos membros (`house_members_in`) e as novidades da
 * própria casa (ADR 0022, `publish_news` com `p_house`). O resto o banco recusa.
 */
const HOUSE: ReadonlySet<CoordinationCommand> = new Set(["news", "peopleSearch", "houseMembers", "activities"]);
/** Só a nacional: coordenação estadual (#541), lista de autorizados, participação no programa, habilidades e as séries que ela confere (#823). */
const NATIONAL_ONLY: ReadonlySet<CoordinationCommand> = new Set(["states", "allowlist", "academy", "skillsQueue", "skillsCatalog", "nationalSeries"]);
/** Questionário (ADR 0014): resultados e fila para a nacional ou um delegado; delegar e a janela, só a nacional. */
const QUESTIONNAIRE_READ: ReadonlySet<CoordinationCommand> = new Set(["results", "queue"]);
const QUESTIONNAIRE_NATIONAL: ReadonlySet<CoordinationCommand> = new Set(["delegations", "window"]);

export type ScreenAccess = {
  /** O banco diz que a pessoa é a coordenação nacional do questionário (`readCoordinationAccess`). */
  readonly questionnaireNational: boolean;
};

/**
 * Os comandos da tela de `scope`. Na nacional, os do questionário seguem a permissão que o banco informa;
 * nas outras, uma delegação amarrada a este papel (o delegado de SP vê os resultados na tela de SP, não
 * na da região). Regiões (#528): gestor de estado ou da nacional.
 */
export function screenCommands(scope: Pick<CoordinationScope, "kind" | "hasQuestionnaireDelegation">, access: ScreenAccess): CoordinationCommand[] {
  if (scope.kind === "monitoring") return coordinationCommands.filter((command) => MONITOR.has(command));
  if (scope.kind === "house") return coordinationCommands.filter((command) => HOUSE.has(command));
  const national = scope.kind === "national";
  const readsQuestionnaire = national ? access.questionnaireNational : scope.hasQuestionnaireDelegation;
  return coordinationCommands.filter(
    (command) =>
      MANAGER.has(command) ||
      (command === "regions" && (national || scope.kind === "state")) ||
      // Atividades (#527, #704): nacional, estado e região publicam, cada um na própria unidade.
      (command === "activities" && (national || scope.kind === "state" || scope.kind === "region")) ||
      (NATIONAL_ONLY.has(command) && national) ||
      (QUESTIONNAIRE_READ.has(command) && readsQuestionnaire) ||
      (QUESTIONNAIRE_NATIONAL.has(command) && national && access.questionnaireNational),
  );
}
