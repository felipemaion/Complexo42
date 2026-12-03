// O campo único "nome ou e-mail" da busca de pessoas (#420). Funções puras: com `@` é e-mail (inteiro), senão é nome.
// O termo é dado pessoal: nada aqui (nem quem chama) o escreve em log ou o manda ao banco no caso do nome.
export type PeopleQuery = { kind: "none" } | { kind: "invalid" } | { kind: "name"; term: string } | { kind: "email"; email: string };

export const nameTermLimits = { min: 2, max: 80 } as const;
const maxEmail = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parsePeopleQuery(raw: string | undefined): PeopleQuery {
  const text = (raw ?? "").trim().replace(/\s+/g, " ");
  if (text === "") return { kind: "none" };
  if (text.includes("@")) {
    return text.length <= maxEmail && EMAIL.test(text) ? { kind: "email", email: text.toLowerCase() } : { kind: "invalid" };
  }
  return text.length >= nameTermLimits.min && text.length <= nameTermLimits.max ? { kind: "name", term: text } : { kind: "invalid" };
}

/** Sem acento, sem caixa e com um espaço só entre as palavras. */
export function normalizePersonName(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Recebe o nome e o termo já normalizados: o laço sobre o escopo inteiro normaliza o termo uma vez só. */
export function normalizedNameHas(name: string, words: readonly string[]): boolean {
  return words.every((word) => name.includes(word));
}

export function matchesName(name: string, term: string): boolean {
  return normalizedNameHas(normalizePersonName(name), normalizePersonName(term).split(" "));
}
