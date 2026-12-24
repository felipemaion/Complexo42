import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { ALLOWLIST_UPLOAD_PATH, MEMBER_BLOCK_PATH, ROLE_GRANTS_PATH, WAITLIST_QUEUE_PATH } from "@/modules/access";
import { hasOpenCases, readCoordinationLinks, sessionHouseClient } from "@/modules/houses";
import { groupCommands, pendingCards, scopedHref, scopeParam, screenAt, screenScopes, screenCommands, type CommandGroup, type CoordinationCommand } from "@/modules/navigation";
import { readCoordinationScopes, readPending } from "@/modules/navigation/server";
import { REGIONS_PATH, STATES_PATH } from "@/modules/regions";
import { PageShell } from "@/modules/ui";
import { ACTIVITIES_PATH } from "@/server/auth/routes";
import { PendingSection } from "./pending-section";
import type { CurrentUser } from "@/server/auth/session";
import type { ScopesClient } from "@/modules/navigation/server";

const questionnaire = instance.questionnaireCoordination;

/** Endereço e nome de cada comando; a regra de qual tela mostra qual fica em `screenCommands`. */
const COMMAND: Readonly<Record<CoordinationCommand, { href: string; label: string }>> = {
  waitlist: { href: WAITLIST_QUEUE_PATH, label: instance.coordination.waitlist.menuLink },
  memberBlock: { href: MEMBER_BLOCK_PATH, label: instance.coordination.memberBlock.menuLink },
  messageReports: { href: "/coordenacao/denuncias", label: instance.messages.review.menuLink },
  roles: { href: ROLE_GRANTS_PATH, label: instance.coordination.roles.menuLink },
  states: { href: STATES_PATH, label: instance.coordination.states.menuLink },
  regions: { href: REGIONS_PATH, label: instance.coordination.regions.menuLink },
  allowlist: { href: ALLOWLIST_UPLOAD_PATH, label: instance.coordination.allowlist.menuLink },
  news: { href: "/coordenacao/novidades", label: instance.news.admin.menuLink },
  peopleSearch: { href: "/coordenacao/pessoas", label: instance.skills.search.menuLink },
  // Relativo à tela da casa: `${scope.href}/membros` (abaixo).
  houseMembers: { href: "membros", label: instance.coordination.houseMembers.menuLink },
  memberMap: { href: "/coordenacao/mapa", label: instance.memberMap.menuLink },
  teams: { href: "/coordenacao/equipes", label: instance.teams.menuLink },
  badges: { href: "/coordenacao/medalhas", label: instance.badgesAdmin.menuLink },
  missions: { href: "/coordenacao/missoes", label: instance.coordination.missions.menuLink },
  activities: { href: ACTIVITIES_PATH, label: instance.activities.menuLink },
  results: { href: "/coordenacao/casas/resultados", label: questionnaire.linkResults },
  queue: { href: "/coordenacao/casas/analise", label: questionnaire.linkQueue },
  delegations: { href: "/coordenacao/casas/delegacoes", label: questionnaire.linkDelegations },
  window: { href: "/coordenacao/ciclos", label: instance.cycles.menuLink },
  academy: { href: "/coordenacao/participacao", label: instance.academy.queue.menuLink },
  skillsQueue: { href: "/coordenacao/habilidades", label: instance.skills.queue.menuLink },
  skillsCatalog: { href: "/coordenacao/habilidades/catalogo", label: instance.skills.catalog.menuLink },
  leaderSeries: { href: "/coordenacao/series", label: instance.series.leaders.menuLink },
};

/** Colunas da grade pelo número de grupos: 1 no celular, até 4 no computador (#667). Classes inteiras, para o Tailwind achá-las. */
const COLUMNS: Readonly<Record<number, string>> = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 xl:grid-cols-4" };

const linkClass = "flex min-h-11 items-center gap-2 py-2 font-semibold text-ink no-underline hover:text-primary-ink";

/** A seta "›" das linhas (#671): desenho, não texto, para não entrar no nome nem no conteúdo do link. */
const Chevron = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" className="ms-auto size-4 shrink-0 text-ink-muted" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="m6 3 5 5-5 5" />
  </svg>
);

// Tela da coordenação de um escopo (#540, PR 5): só os comandos daquele papel naquele escopo, agrupados por tema em
// listas curtas (#667). Endereço que não é escopo da pessoa responde 404, como uma página que não existe. Cada comando
// continua perguntando ao banco, com o JWT da pessoa (R15). A página faz o `requireUserClient` e passa a sessão.
export async function CoordinationScopeScreen({ href, user, client }: Readonly<{ href: string; user: CurrentUser; client: ScopesClient }>) {
  const scopes = await readCoordinationScopes(client, user.id);
  const scope = screenAt(scopes, href);
  if (!scope) notFound();
  const questionnaireNational = scope.kind === "national" && (await readCoordinationLinks()).national;
  const allowed = screenCommands(scope, { questionnaireNational })
    .filter((command) => command !== "messageReports" || instance.messages.enabled)
    // Só há série de líder para mudar se alguma casa tem séries (#823).
    .filter((command) => command !== "leaderSeries" || instance.series.houses.length > 0);
  // A fila de casos do questionário só entra no menu quando há caso (a tela continua abrindo pelo endereço).
  const casesClient = allowed.includes("queue") ? await sessionHouseClient() : null;
  const cases = casesClient !== null && (await hasOpenCases(casesClient));
  const commands = allowed.filter((command) => command !== "queue" || cases);
  const groups = groupCommands(commands);
  // A contagem é da pessoa (soma os papéis dela); a tela mostra só as filas dos comandos que tem (#678).
  // Tela sem fila (a da casa) nem consulta o banco.
  const houseClient = pendingCards(new Map(), commands) ? await sessionHouseClient() : null;
  const totals = houseClient ? await readPending(houseClient) : null;
  const cards = pendingCards(totals ?? new Map(), commands);
  /** O endereço e o nome de cada comando nesta tela: os membros são relativos à casa; as regiões, na nacional, pedem o estado. */
  const several = screenScopes(scopes).length > 1;
  const link = (command: CoordinationCommand) => ({
    // Com duas ou mais coordenações, a tela que recorta abre no escopo de onde a pessoa veio (#661).
    href: command === "houseMembers" ? `${scope.href}/membros` : scopedHref(COMMAND[command].href, several ? scopeParam(scope.href) : null),
    label: command === "regions" && scope.kind === "national" ? instance.coordination.regions.menuLinkNational : COMMAND[command].label,
  });
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{scope.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{instance.coordination.intro}</p>
      {cards && <PendingSection cards={totals ? cards : null} />}
      <div className={`grid items-start gap-4 ${COLUMNS[groups.length] ?? COLUMNS[4]}`} data-testid="command-groups">
        {groups.map((group) => (
          <CommandGroupCard key={group.key} group={group} link={link} />
        ))}
      </div>
    </PageShell>
  );
}

function CommandGroupCard({ group, link }: Readonly<{ group: CommandGroup; link: (command: CoordinationCommand) => { href: string; label: string } }>) {
  const titleId = `grupo-${group.key}`;
  return (
    <section aria-labelledby={titleId} className="rounded-card border border-line bg-surface px-4 py-3 shadow-card sm:px-5" data-testid={`group-${group.key}`}>
      <h2 id={titleId} className="pb-1 text-sm font-bold tracking-wide text-primary-ink uppercase">
        {instance.coordination.commandGroups[group.key]}
      </h2>
      <ul>
        {group.commands.map((command) => {
          const { href, label } = link(command);
          return (
            <li key={command} className="border-t border-line first:border-t-0">
              <Link href={href} className={linkClass}>
                {label}
                <Chevron />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
