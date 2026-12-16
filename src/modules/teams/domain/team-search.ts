// Busca na lista de equipes (#675): por nome ou unidade, sem ligar para acento nem caixa.
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** As equipes em que todas as palavras da busca aparecem, no nome ou na unidade. Busca vazia devolve todas. */
export function filterTeams<T extends { name: string; parentName: string | null }>(teams: readonly T[], query: string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return teams.filter((team) => {
    const text = plain(`${team.name} ${team.parentName ?? ""}`);
    return words.every((word) => text.includes(word));
  });
}
