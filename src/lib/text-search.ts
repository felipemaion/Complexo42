const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Todas as palavras da busca aparecem no texto, sem ligar para acento nem caixa. Busca vazia acha tudo. */
export function hasAllWords(text: string, query: string): boolean {
  const target = plain(text);
  return plain(query).split(/\s+/).every((word) => target.includes(word));
}
