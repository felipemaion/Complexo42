/** Junta as páginas de uma leitura: acima de `max_rows` o PostgREST corta sem avisar. `page` recebe o intervalo de
 * `range`. Falha em qualquer página: `null`, nunca parte das linhas. */
export async function readAllPages(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<unknown[] | null> {
  const rows: unknown[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + 999);
    if (error || !Array.isArray(data)) return null;
    if (data.length === 0) return rows;
    rows.push(...data);
  }
}
