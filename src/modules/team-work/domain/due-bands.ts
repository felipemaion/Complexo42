// A agenda de "Minhas tarefas": o que fazer primeiro, em faixas de prazo. Regra pura de tela (R15).
import { addDays, mondayOf } from "./schedule";

/** `pinned`: a Nacional pendente, sempre no topo (ADR 0021 §9). `optional`: aberta, mas não atrasa. */
export type DueState = "pinned" | "open" | "optional" | "delivered" | "finished";

const bandKeys = ["pinned", "overdue", "today", "week", "next", "later", "delivered", "finished"] as const;
export type DueBandKey = (typeof bandKeys)[number];
export type DueBand<T> = Readonly<{ key: DueBandKey; items: T[] }>;

function bandOf(dueOn: string, state: DueState, today: string): DueBandKey {
  if (state === "pinned" || state === "delivered" || state === "finished") return state;
  if (dueOn < today) return state === "optional" ? "later" : "overdue";
  if (dueOn === today) return "today";
  const nextMonday = addDays(mondayOf(today), 7);
  if (dueOn < nextMonday) return "week";
  return dueOn < addDays(nextMonday, 7) ? "next" : "later";
}

/** As faixas com tarefa, na ordem da tela; em cada uma, por prazo (nas concluídas, a mais recente primeiro). A semana vai de segunda a domingo. */
export function dueBands<T>(items: readonly T[], read: (item: T) => { dueOn: string; state: DueState }, today: string): DueBand<T>[] {
  const placed = items.map((item) => ({ item, ...read(item) })).toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));
  const itemsOf = (key: DueBandKey) => placed.filter((p) => bandOf(p.dueOn, p.state, today) === key).map((p) => p.item);
  return bandKeys
    .map((key) => ({ key, items: key === "finished" ? itemsOf(key).toReversed() : itemsOf(key) }))
    .filter((band) => band.items.length > 0);
}
