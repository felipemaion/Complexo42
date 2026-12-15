import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { ALLOWLIST_UPLOAD_PATH, COORDINATION_PATH, MEMBER_BLOCK_PATH, ROLE_GRANTS_PATH, WAITLIST_QUEUE_PATH } from "@/modules/access";
import { readCoordinationLinks } from "@/modules/houses";
import { coordinationEntry, screenAt, screenCommands, type CoordinationCommand } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { REGIONS_PATH, STATES_PATH } from "@/modules/regions";
import { buttonClass, cardClass, PageShell, textLinkClass } from "@/modules/ui";
import { ACTIVITIES_PATH } from "@/server/auth/routes";
import type { CurrentUser } from "@/server/auth/session";
import type { ScopesClient } from "@/modules/navigation/server";

const big = buttonClass("secondary", "lg");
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
  activities: { href: ACTIVITIES_PATH, label: instance.activities.menuLink },
  results: { href: "/coordenacao/casas/resultados", label: questionnaire.linkResults },
  queue: { href: "/coordenacao/casas/analise", label: questionnaire.linkQueue },
  delegations: { href: "/coordenacao/casas/delegacoes", label: questionnaire.linkDelegations },
  window: { href: "/coordenacao/ciclos", label: instance.cycles.menuLink },
  academy: { href: "/coordenacao/participacao", label: instance.academy.queue.menuLink },
  skillsQueue: { href: "/coordenacao/habilidades", label: instance.skills.queue.menuLink },
  skillsCatalog: { href: "/coordenacao/habilidades/catalogo", label: instance.skills.catalog.menuLink },
};

// Tela da coordenação de um escopo (#540, PR 5): só os comandos daquele papel naquele escopo. Endereço que
// não é escopo da pessoa responde 404, como uma página que não existe. Cada comando continua perguntando
// ao banco, com o JWT da pessoa (R15). A página faz o `requireUserClient` e passa a sessão.
export async function CoordinationScopeScreen({ href, user, client }: Readonly<{ href: string; user: CurrentUser; client: ScopesClient }>) {
  const scopes = await readCoordinationScopes(client, user.id);
  const scope = screenAt(scopes, href);
  if (!scope) notFound();
  const questionnaireNational = scope.kind === "national" && (await readCoordinationLinks()).national;
  const commands = screenCommands(scope, { questionnaireNational }).filter((command) => command !== "messageReports" || instance.messages.enabled);
  const hasPicker = coordinationEntry(scopes).kind === "picker";
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{scope.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{instance.coordination.intro}</p>
      {/* Atalhos em grade no computador (#324). */}
      <div className={`${cardClass()} sm:grid sm:grid-cols-2`}>
        {commands.map((command) => (
          <Link key={command} href={command === "houseMembers" ? `${scope.href}/membros` : COMMAND[command].href} className={big}>
            {COMMAND[command].label}
          </Link>
        ))}
      </div>
      {hasPicker && (
        <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
          {instance.coordination.switchLink}
        </Link>
      )}
    </PageShell>
  );
}
