import { hasAllWords } from "@/lib/text-search";

/** Busca na lista de equipes (#675): por nome ou unidade. Busca vazia devolve todas. */
export function filterTeams<T extends { name: string; parentName: string | null }>(teams: readonly T[], query: string): T[] {
  return teams.filter((team) => hasAllWords(`${team.name} ${team.parentName ?? ""}`, query));
}
