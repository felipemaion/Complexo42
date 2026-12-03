// Os dados da tela de busca de pessoas, montados no servidor: servem à página (GET, só filtros) e à server action (POST,
// com nome ou e-mail). Tudo serializável: é o estado que volta da action, com ou sem JavaScript.
import "server-only";
import type { HouseClient } from "@/modules/houses";
import { readManagedTeams } from "@/modules/teams";
import { findPersonByEmail, listMunicipalities, listSearchSkills, listTeams, parsePeopleQuery, searchPeople, searchPeopleByName, searchQueryString, type MunicipalityOption, type PersonResult, type SearchCursor, type SearchError, type SearchFilters, type SearchSkill, type TeamOption } from "@/modules/skills";
import { decryptField } from "@/server/crypto";

export type Found = { ok: true; people: PersonResult[]; total?: number; nextQuery: string | null; nextPage: number | null } | { ok: false; error: SearchError };

type Request = { client: HouseClient; userId: string; filters: SearchFilters; q?: string; page?: number; after?: SearchCursor; current: string };

export type SearchData = {
  /** Muda a cada resposta: remonta os campos com o que acabou de ser buscado. */
  key: string;
  catalog: SearchSkill[];
  teams: TeamOption[];
  municipalities: MunicipalityOption[];
  filters: SearchFilters;
  q?: string;
  current: string;
  result: Found | null;
  managed: Awaited<ReturnType<typeof readManagedTeams>> | null;
};

/** Um campo só (#420): com `@`, e-mail exato; sem, nome (combina com os filtros); vazio, a busca por habilidade. Nulo: nada a buscar. */
async function search({ client, filters, q, page, after }: Request): Promise<Found | null> {
  const query = parsePeopleQuery(q);
  if (query.kind === "invalid") return { ok: false, error: "invalid" };
  if (query.kind === "email") {
    const found = await findPersonByEmail(client, query.email, decryptField);
    return found.ok ? { ok: true, people: found.people, nextQuery: null, nextPage: null } : found;
  }
  if (query.kind === "name") {
    const found = await searchPeopleByName(client, { ...filters, term: query.term, ...(page && { page }) }, decryptField);
    return found.ok ? { ok: true, people: found.people, total: found.total, nextQuery: null, nextPage: found.nextPage } : found;
  }
  if (filters.skillIds.length === 0) return null;
  const found = await searchPeople(client, { ...filters, ...(after && { after }) }, decryptField);
  return found.ok ? { ok: true, people: found.people, nextQuery: found.next ? searchQueryString(filters, found.next) : null, nextPage: null } : found;
}

export async function loadSearch(request: Request): Promise<SearchData> {
  const { client, userId, filters, q, current } = request;
  const [catalog, teams, municipalities] = await Promise.all([listSearchSkills(client), listTeams(client), filters.state ? listMunicipalities(client, filters.state) : Promise.resolve([])]);
  const result = await search(request);
  // Equipes onde o gestor pode pôr as pessoas marcadas (#28). Só conforto: `add_team_members` confere o escopo no banco.
  const managed = result?.ok && result.people.length > 0 ? await readManagedTeams(client, userId) : null;
  return { key: crypto.randomUUID(), catalog, teams, municipalities, filters, ...(q && { q }), current, result, managed };
}
