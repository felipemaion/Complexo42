/** O `max_rows` do PostgREST (`supabase/config.toml`): cada resposta vem cortada nele, sem aviso. */
export const PAGE_SIZE = 1000;

/**
 * Teto de voltas de uma leitura: 100 páginas, 100 mil linhas com o `max_rows` de hoje. Passou disso, é consulta sem
 * ordem total ou servidor que nunca devolve página vazia: erro, em vez de um laço sem fim.
 */
export const MAX_PAGES = 100;

export type PageResult = { data: unknown; error: unknown };

/**
 * Lê uma consulta inteira por páginas (#685). `page(from, to)` monta a consulta de novo e termina em `.range(from, to)`;
 * ela precisa de ordem total (a última coluna única, como o id), ou uma linha pode pular de página. Pede a partir do
 * que já chegou até vir uma página vazia: vale mesmo se o servidor cortar abaixo de `PAGE_SIZE`. Devolve o mesmo
 * formato de uma consulta, para quem chama validar como antes; erro em qualquer página volta sem as linhas, para não
 * mostrar uma lista faltando pedaço. Para em `MAX_PAGES` voltas, também com erro.
 */
export async function readAllPages(page: (from: number, to: number) => PromiseLike<PageResult>): Promise<{ data: unknown[] | null; error: unknown }> {
  const all: unknown[] = [];
  for (let turn = 0; turn < MAX_PAGES; turn++) {
    const { data, error } = await page(all.length, all.length + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    if (!Array.isArray(data)) return { data: null, error: new Error("read_pages_not_a_list") };
    if (data.length === 0) return { data: all, error: null };
    all.push(...data);
  }
  return { data: null, error: new Error("read_pages_too_many") };
}

type Ranged = { range(from: number, to: number): PromiseLike<PageResult> };

/**
 * `query.range(from, to)`. Os tipos enxutos dos módulos (como `HouseQuery`) não declaram `range`, que o construtor do
 * Supabase tem (tabela e função): confere aqui, num lugar só, em vez de um cast em cada leitura.
 */
export function range(query: object, from: number, to: number): PromiseLike<PageResult> {
  const ranged = query as Partial<Ranged>;
  if (typeof ranged.range !== "function") return Promise.resolve({ data: null, error: new Error("read_pages_no_range") });
  return ranged.range(from, to);
}

/** Quantos ids vão num `in(...)`: eles viajam no endereço da consulta, que estoura com a árvore inteira da Nacional. */
export const ID_BATCH = 100;

/** Os itens em lotes de `size` (o último, menor). */
export function chunks<T>(items: readonly T[], size = ID_BATCH): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
