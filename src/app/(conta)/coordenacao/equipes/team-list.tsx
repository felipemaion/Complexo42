// Lista de equipes da coordenação (#675): uma linha por equipe, com busca e o que está pendente. Sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { scopedHref } from "@/modules/navigation";
import type { TeamOverview } from "@/modules/team-work";
import { textLinkClass } from "@/modules/ui";
import { teamWorkPath } from "@/server/auth/routes";
import { ListPager, ListSearch } from "../list-parts";

const TEAMS_PATH = "/coordenacao/equipes";
const text = instance.teams;

/** No computador, colunas; no celular, a linha empilha e cada número leva o próprio rótulo. */
const columns = "md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_7rem_7rem_6rem_6rem] md:items-center md:gap-3";

/** Um número da linha: o rótulo aparece no celular e, no computador, fica só para o leitor de tela (há cabeçalho). */
function Count({ label, value }: Readonly<{ label: string; value: number }>) {
  return (
    <span className={`block text-base ${value > 0 ? "font-semibold text-ink" : "text-ink-muted"}`}>
      <span className="md:sr-only">{label}: </span>
      {value}
    </span>
  );
}

export function TeamSearch({ query, found, escopo }: Readonly<{ query: string; found: number; escopo: string | null }>) {
  const result = found === 0 ? text.searchEmpty : text.searchCount.replace("{count}", String(found));
  return <ListSearch id="team-search" path={TEAMS_PATH} label={text.searchLabel} query={query} result={result} clearHref={scopedHref(TEAMS_PATH, escopo)} keep={escopo ? { escopo } : {}} />;
}

/**
 * Nome acessível de um link da linha: com a unidade, porque há equipes de nome igual em unidades diferentes e o leitor
 * de tela ouviria "Abrir: Equipe 1" várias vezes (relatório de UX 2026-12-16, A13).
 */
export function teamLinkLabel(action: string, team: Readonly<{ name: string; parentName: string | null }>): string {
  return team.parentName ? `${action}: ${team.name}, ${team.parentName}` : `${action}: ${team.name}`;
}

/** `counts` falso quando a leitura das missões falhou: a lista continua, sem números que pareceriam zero. */
export function TeamList({ teams, counts }: Readonly<{ teams: readonly TeamOverview[]; counts: boolean }>) {
  return (
    <div className="rounded-card border border-line bg-surface px-4 shadow-card">
      <div aria-hidden="true" className={`hidden border-b border-line py-2 text-sm font-bold text-ink-muted uppercase ${columns}`}>
        <span>{text.colTeam}</span>
        <span>{text.colUnit}</span>
        <span>{counts && text.colMissions}</span>
        <span>{counts && text.colPending}</span>
        <span>{counts && text.colApprove}</span>
      </div>
      <ul>
        {teams.map((team) => (
          <li key={team.id} className={`border-b border-line py-2 last:border-b-0 ${columns}`} data-testid="team-item">
            <Link href={`${TEAMS_PATH}/${team.id}`} className={`${textLinkClass()} inline-flex min-h-11 items-center justify-self-start font-bold break-words`} aria-label={teamLinkLabel(text.openLink, team)}>
              {team.name}
            </Link>
            <span className="block text-base break-words text-ink-muted">{team.parentName}</span>
            {/* No celular os três números dividem a faixa; no computador, cada um é uma coluna. */}
            <span className="flex flex-wrap gap-x-4 md:contents">
              {counts ? (
                <>
                  <Count label={text.colMissions} value={team.missions} />
                  <Count label={text.colPending} value={team.tasks} />
                  <Count label={text.colApprove} value={team.toApprove} />
                </>
              ) : (
                <>
                  <span />
                  <span />
                  <span />
                </>
              )}
            </span>
            <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} inline-flex min-h-11 items-center justify-self-start`} aria-label={teamLinkLabel(instance.teamWork.teamLink, team)}>
              {text.workLink}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** As páginas da lista, guardando a busca e o recorte. */
export function TeamPager({ label, page, pages, query, escopo }: Readonly<{ label: string; page: number; pages: number; query: string; escopo: string | null }>) {
  return <ListPager label={label} page={page} pages={pages} href={(to) => scopedHref(TEAMS_PATH, escopo, { ...(query && { q: query }), ...(to > 1 && { pagina: String(to) }) })} />;
}
