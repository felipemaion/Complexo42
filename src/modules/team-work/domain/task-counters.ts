// Os contadores da aba Tarefas (#719): dizem quantas pedem atenção e, com um toque, mostram só elas. Regra pura de tela (R15).

/** Na URL (`?so=`), em português; no código, em inglês. */
const counterParam = { atrasadas: "overdue", hoje: "today", aprovar: "toApprove", "sem-responsavel": "unassigned" } as const;
export type TaskCounter = (typeof counterParam)[keyof typeof counterParam];
export type CounterCounts = Readonly<Record<TaskCounter, number>>;

/** O que os contadores precisam saber de uma linha. `isOpen`: ainda por fazer, sem contar a entregue. `isOptional`: tem prazo, mas não atrasa, como na faixa dela. */
export type Countable = Readonly<{ dueOn: string; isOpen: boolean; isOptional?: boolean; canDecide?: boolean; isUnassigned?: boolean }>;

/** Em "Minhas" a pessoa é a responsável e não aprova a si mesma: só os prazos. */
export const mineCounters = ["overdue", "today"] as const satisfies readonly TaskCounter[];
export const runCounters = ["overdue", "today", "toApprove", "unassigned"] as const satisfies readonly TaskCounter[];

/** Só valores conhecidos e que a aba oferece; o resto não filtra. */
export function parseCounter(value: unknown, offered: readonly TaskCounter[]): TaskCounter | undefined {
  const counter = typeof value === "string" && Object.hasOwn(counterParam, value) ? counterParam[value as keyof typeof counterParam] : undefined;
  return counter && offered.includes(counter) ? counter : undefined;
}

export const counterValue = (counter: TaskCounter): string => Object.entries(counterParam).find(([, value]) => value === counter)![0];

export function matchesCounter(counter: TaskCounter, row: Countable, today: string): boolean {
  if (counter === "toApprove") return row.canDecide === true;
  if (!row.isOpen) return false;
  if (counter === "unassigned") return row.isUnassigned === true;
  return counter === "overdue" ? row.dueOn < today && !row.isOptional : row.dueOn === today;
}

export function countTasks(rows: readonly Countable[], today: string): CounterCounts {
  const count = (counter: TaskCounter) => rows.filter((row) => matchesCounter(counter, row, today)).length;
  return { overdue: count("overdue"), today: count("today"), toApprove: count("toApprove"), unassigned: count("unassigned") };
}
