/**
 * Leitura de mapa por chave que vem de fora (código do banco, parâmetro de URL): só chave própria do objeto. `mapa[chave]`
 * também devolveria o que o Object herda (`constructor`, `toString`, `__proto__`), o defeito do #374.
 */
export function lookupOwn<T>(map: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === "string" && Object.hasOwn(map, key) ? map[key] : undefined;
}
