// Subitens (ADR 0025 §1): o progresso que o cartão, a lista e o Gantt mostram ("2 de 5 subitens feitos", "2/5").

export type ItemsProgress = Readonly<{ done: number; total: number; open: number }>;

/** Feitos, total e abertos; sem subitens, `null` (nada a mostrar). */
export function itemsProgress(items: ReadonlyArray<Readonly<{ done: boolean }>>): ItemsProgress | null {
  if (items.length === 0) return null;
  const done = items.filter((item) => item.done).length;
  return { done, total: items.length, open: items.length - done };
}
