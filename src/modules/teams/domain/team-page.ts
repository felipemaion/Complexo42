/** A página pedida de uma lista (#677). Pedido inválido é a primeira; além do fim, a última. */
export function pageOf<T>(items: readonly T[], raw: unknown, size: number) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const asked = typeof raw === "string" && /^[1-9]\d*$/.test(raw) ? Number(raw) : 1;
  const page = Math.min(asked, pages);
  return { items: items.slice((page - 1) * size, page * size), page, pages };
}
