import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { readManagedTeams } from "@/modules/teams";
import { findPersonByEmail, listMunicipalities, listSearchSkills, listTeams, maxSearchSkills, parsePeopleQuery, parseSearchParams, searchPeople, searchPeopleByName, searchQueryString, SkillChips, SkillSearchPicker, type ParsedSearch, type PersonResult, type SearchError } from "@/modules/skills";
import type { HouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { addMembersAction } from "../equipes/actions";

export const metadata: Metadata = { title: instance.skills.search.title };

const field = fieldClass();
const button = buttonClass("secondary", "lg");

type Found = { ok: true; people: PersonResult[]; total?: number; nextQuery: string | null } | { ok: false; error: SearchError };

/** Um campo só (#420): com `@`, e-mail exato; sem, nome (combina com os filtros); vazio, a busca por habilidade. Nulo: nada a buscar. */
async function search(client: HouseClient, parsed: ParsedSearch): Promise<Found | null> {
  const { after, page, q, ...filters } = parsed;
  const query = parsePeopleQuery(q);
  if (query.kind === "invalid") return { ok: false, error: "invalid" };
  if (query.kind === "email") {
    const found = await findPersonByEmail(client, query.email, decryptField);
    return found.ok ? { ok: true, people: found.people, nextQuery: null } : found;
  }
  if (query.kind === "name") {
    const found = await searchPeopleByName(client, { ...filters, term: query.term, ...(page && { page }) }, decryptField);
    if (!found.ok) return found;
    return { ok: true, people: found.people, total: found.total, nextQuery: found.nextPage ? searchQueryString({ ...filters, q }, undefined, found.nextPage) : null };
  }
  if (filters.skillIds.length === 0) return null;
  const found = await searchPeople(client, { ...filters, ...(after && { after }) }, decryptField);
  return found.ok ? { ok: true, people: found.people, nextQuery: found.next ? searchQueryString(filters, found.next) : null } : found;
}

// Busca de pessoas (#23, #420): o gestor, principalmente o nacional, acha quem tem as habilidades (todas ou
// qualquer uma), por nome ou e-mail, por UF e equipe, só dentro do escopo dele (o banco decide). Filtros na URL. A lista mostra nome, equipe,
// município e as habilidades (as buscadas em destaque); nunca contato (#48). Quem não é gestor recebe 404.
export default async function PeopleSearchPage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const { user, client: authClient } = await requireUserClient();
  const menu = await readCoordinationMenu(authClient, user.id);
  if (!menu.waitlist) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const text = instance.skills.search;
  const teamsText = instance.teams;
  const filters = parseSearchParams(await searchParams);
  const [catalog, teams, municipalities] = await Promise.all([listSearchSkills(client), listTeams(client), filters.state ? listMunicipalities(client, filters.state) : Promise.resolve([])]);
  const skillById = new Map(catalog.map((skill) => [skill.id, skill]));
  const result = await search(client, filters);
  // Equipes onde o gestor pode pôr as pessoas marcadas (#28). Só conforto: `add_team_members` confere o escopo no banco.
  const managed = result?.ok && result.people.length > 0 ? await readManagedTeams(client, user.id) : null;
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <form method="get" className={cardClass()}>
        <div className="flex flex-col gap-1">
          <label htmlFor="people-query" className="text-lg font-semibold">
            {text.queryLabel}
          </label>
          <input id="people-query" name="q" type="text" maxLength={254} defaultValue={filters.q ?? ""} autoComplete="off" aria-describedby="people-query-help" className={field} />
          <p id="people-query-help" className="text-base text-ink-muted">
            {text.queryHelp}
          </p>
        </div>
        <SkillSearchPicker skills={catalog} selected={filters.skillIds} max={maxSearchSkills} text={{ skillLabel: text.skillLabel, removeSkill: text.removeSkill }} />
        <fieldset className="flex flex-col gap-2">
          <legend className="text-lg font-semibold">{text.modeLabel}</legend>
          <label className="flex min-h-12 items-center gap-3 text-lg">
            <input type="radio" name="modo" value="todas" defaultChecked={filters.mode === "all"} className="size-6 accent-primary" />
            {text.modeAll}
          </label>
          <label className="flex min-h-12 items-center gap-3 text-lg">
            <input type="radio" name="modo" value="qualquer" defaultChecked={filters.mode === "any"} className="size-6 accent-primary" />
            {text.modeAny}
          </label>
        </fieldset>
        <label className="flex flex-col gap-1 text-lg font-semibold">
          {text.stateLabel}
          <input name="uf" type="text" maxLength={2} defaultValue={filters.state ?? ""} autoComplete="off" className={field} />
        </label>
        {filters.state ? (
          <label className="flex flex-col gap-1 text-lg font-semibold">
            {text.municipalityLabel}
            <select name="mun" defaultValue={filters.municipality === undefined ? "" : String(filters.municipality)} className={field}>
              <option value="">{text.municipalityAny}</option>
              {municipalities.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-base text-ink-muted">{text.municipalityHint}</p>
        )}
        <label className="flex flex-col gap-1 text-lg font-semibold">
          {text.teamFilterLabel}
          <select name="equipe" defaultValue={filters.unit ?? ""} className={field}>
            <option value="">{text.teamAny}</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-12 items-center gap-3 text-lg">
          <input type="checkbox" name="sem" value="1" defaultChecked={filters.noTeam === true} className="size-6 accent-primary" />
          {text.noTeamLabel}
        </label>
        <button type="submit" className={buttonClass("primary", "lg")}>
          {text.submitButton}
        </button>
      </form>
      {result === null && <p className="text-lg">{text.choose}</p>}
      {result && !result.ok && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[result.error]}
        </p>
      )}
      {result?.ok && result.people.length === 0 && <p className="text-lg">{text.noResults}</p>}
      {result?.ok && result.people.length > 0 && (
        <>
          {result.total !== undefined && <p className="text-lg">{text.found.replace("{count}", String(result.total))}</p>}
          <form action={addMembersAction} className="flex flex-col gap-4">
            {managed && managed.teams.length > 0 ? (
              <fieldset className={cardClass()}>
                <legend className="text-lg font-semibold">{teamsText.select.legend}</legend>
                <label htmlFor="pick-team" className="text-lg font-semibold">
                  {teamsText.select.teamLabel}
                </label>
                <select id="pick-team" name="equipe" required defaultValue="" className={field}>
                  <option value="" disabled>
                    {teamsText.select.chooseTeam}
                  </option>
                  {managed.teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.parentName ? `${t.name} (${t.parentName})` : t.name}
                    </option>
                  ))}
                </select>
                <button type="submit" className={buttonClass("primary", "lg")}>
                  {teamsText.select.addButton}
                </button>
              </fieldset>
            ) : (
              managed && (
                <p className={noticeClass("info")}>
                  {teamsText.select.noTeams}{" "}
                  <Link href="/coordenacao/equipes" className={textLinkClass()}>
                    {teamsText.select.createLink}
                  </Link>
                </p>
              )
            )}
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {result.people.map((person) => (
              <li key={person.id} className={`${cardClass()} gap-2`} data-testid="person-result" data-person-id={person.id}>
                {managed && managed.teams.length > 0 && (
                  <label className="flex min-h-12 items-center gap-3 text-lg">
                    <input type="checkbox" name="pessoa" value={person.id} aria-label={`${teamsText.select.pickLabel} ${person.name ?? text.unreadableName}`} className="size-6 accent-primary" />
                    {teamsText.select.pickLabel}
                  </label>
                )}
                <p className="text-xl font-semibold">
                  <Link href={`/pessoas/${person.id}`} className={textLinkClass()}>
                    {person.name ?? text.unreadableName}
                  </Link>
                </p>
                <p className="text-lg">
                  {[person.municipality, person.state].filter(Boolean).join(" / ")} · {text.teamLabel}: {person.team ?? text.noTeam}
                </p>
                <SkillChips skills={person.skillIds.flatMap((id) => skillById.get(id) ?? [])} highlight={filters.skillIds} compact />
                {filters.skillIds.length > 0 && <p className="text-base text-ink-muted">{text.inCommon.replace("{count}", String(person.commonCount))}</p>}
              </li>
            ))}
          </ul>
          </form>
          {result.nextQuery && (
            <Link href={`/coordenacao/pessoas?${result.nextQuery}`} className={button}>
              {text.more}
            </Link>
          )}
        </>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
