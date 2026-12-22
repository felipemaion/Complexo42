// Os dados da tela de busca de pessoas, montados no servidor: servem à página (GET, só filtros) e à server action (POST,
// com nome ou e-mail). Tudo serializável: é o estado que volta da action, com ou sem JavaScript.
import "server-only";
import { academyCohortMembers } from "@/modules/academy";
import type { HouseClient } from "@/modules/houses";
import { readSubtreeUnitIds } from "@/modules/navigation/server";
import { readRelocatable, readRequestable } from "@/modules/regions";
import { readManagedTeams } from "@/modules/teams";
import { defaultSearchPageSize, findPersonByEmail, morePeopleByName, listMunicipalities, listSearchSkills, listTeams, parsePeopleQuery, searchPeople, searchPeopleByName, searchQueryString, type MunicipalityOption, type PersonResult, type SearchCursor, type SearchError, type SearchFilters, type SearchSkill, type TeamOption } from "@/modules/skills";
import { academyYearIndexer, decryptField } from "@/server/crypto";
import type { SearchAccess } from "./search-access";

export type Found = { ok: true; people: PersonResult[]; total?: number; nextQuery: string | null; nextPage: number | null; rest?: string[] } | { ok: false; error: SearchError };

/** O recorte por coordenação (#661), já conferido contra os papéis da pessoa. */
export type SearchScope = { unitId: string; houseKey: string | null; param: string };

type Request = { scope?: SearchScope | null; client: HouseClient; userId: string; access: SearchAccess; filters: SearchFilters; q?: string; page?: number; after?: SearchCursor; current: string; rest?: string[]; total?: number };

export type SearchData = {
  catalog: SearchSkill[];
  teams: TeamOption[];
  municipalities: MunicipalityOption[];
  filters: SearchFilters;
  q?: string;
  current: string;
  result: Found | null;
  managed: Awaited<ReturnType<typeof readManagedTeams>> | null;
  /** Quem do resultado quem busca pode remanejar (#743): só conforto, `relocate_person` confere de novo. */
  relocatable: string[];
  /** Quem do resultado quem busca pode pedir para remanejar (#753): só conforto, `request_relocation` confere. */
  requestable: string[];
  /** O que a tela mostra a quem busca: o campo de nome e o histórico (#540, PR 7b). */
  access: Pick<SearchAccess, "byName" | "teamWork">;
  escopo: string | null;
};

/** O erro da participação no programa na língua da busca. */
const cohortError = { forbidden: "forbidden", invalid: "invalid", rate_limited: "rate_limited", failed: "failed" } as const;

/** Os filtros como as buscas os recebem: a coorte vira a lista de quem passa (#519). */
async function narrowed(client: HouseClient, kind: "skills" | "name", { cohorts, ...filters }: SearchFilters) {
  if (!cohorts) return { ok: true as const, filters };
  const members = await academyCohortMembers(client, kind, cohorts, { yearIndexer: academyYearIndexer });
  return members.ok ? { ok: true as const, filters: { ...filters, cohortIds: members.ids } } : { ok: false as const, error: cohortError[members.error] };
}

/** Um campo só (#420): com `@`, e-mail exato; sem, nome (combina com os filtros); vazio, a busca por habilidade. Nulo: nada a buscar. */
async function search({ client, scope, filters, q, page, after, rest, total = 0 }: Request): Promise<Found | null> {
  const query = parsePeopleQuery(q);
  const within = scope ? { scope: scope.unitId, ...(scope.houseKey && { house: scope.houseKey }) } : {};
  if (query.kind === "invalid") return { ok: false, error: "invalid" };
  if (query.kind === "name" && page && rest && rest.length > 0) {
    // "Ver mais": os ids vieram no próprio formulário; não é outra busca (não conta no limite nem decifra o escopo).
    const more = await morePeopleByName(client, { ids: rest, skillIds: filters.skillIds }, decryptField);
    if (!more.ok) return more;
    const hasMore = more.rest.length > 0 || total > page * defaultSearchPageSize;
    return { ok: true, people: more.people, total, nextQuery: null, nextPage: hasMore ? page + 1 : null, rest: more.rest };
  }
  if (query.kind === "email") {
    const found = await findPersonByEmail(client, query.email, decryptField);
    return found.ok ? { ok: true, people: found.people, total: found.total, nextQuery: null, nextPage: null } : found;
  }
  if (query.kind === "name") {
    const narrow = await narrowed(client, "name", filters);
    if (!narrow.ok) return narrow;
    const found = await searchPeopleByName(client, { ...narrow.filters, ...within, term: query.term, ...(page && { page }) }, decryptField);
    return found.ok ? { ok: true, people: found.people, total: found.total, nextQuery: null, nextPage: found.nextPage, rest: found.rest } : found;
  }
  if (filters.skillIds.length === 0 && !filters.cohorts) return null;
  const narrow = await narrowed(client, "skills", filters);
  if (!narrow.ok) return narrow;
  const found = await searchPeople(client, { ...narrow.filters, ...within, ...(after && { after }) }, decryptField);
  return found.ok ? { ok: true, people: found.people, nextQuery: found.next ? searchQueryString(filters, found.next) : null, nextPage: null } : found;
}

export async function loadSearch(request: Request): Promise<SearchData> {
  const { client, userId, access, filters, q, current, scope } = request;
  const [catalog, teams, municipalities] = await Promise.all([listSearchSkills(client), listTeams(client), filters.state ? listMunicipalities(client, filters.state) : Promise.resolve([])]);
  const result = await search(request);
  // Equipes onde o gestor pode pôr as pessoas marcadas (#28). Só conforto: `add_team_members` confere o escopo no banco.
  const found = result?.ok ? result.people.map((person) => person.id) : [];
  const [managed, relocatable, requestable] = await Promise.all([
    access.teamWork && found.length > 0 ? readManagedTeams(client, userId) : Promise.resolve(null),
    access.teamWork ? readRelocatable(client, found) : Promise.resolve(new Set<string>()),
    access.teamWork ? readRequestable(client, found) : Promise.resolve(new Set<string>()),
  ]);
  // As equipes do filtro e de "pôr em equipe" acompanham o recorte.
  const subtree = scope && !scope.houseKey ? await readSubtreeUnitIds(client, scope.unitId) : null;
  const inScope = <T extends { id: string }>(items: T[]) => (subtree ? items.filter((item) => subtree.has(item.id)) : items);
  return { catalog, teams: inScope(teams), municipalities, filters, ...(q && { q }), current, result, managed: managed && { ...managed, teams: inScope(managed.teams) }, relocatable: [...relocatable], requestable: [...requestable], escopo: scope?.param ?? null, access: { byName: access.byName, teamWork: access.teamWork } };
}
