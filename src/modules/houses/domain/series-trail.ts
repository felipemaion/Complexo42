// Trilha da série inicial (#762, ADR 0029 §5): quando a tela avisa que algo vai ser apagado. Só conforto; quem apaga é o banco.

const NOTICE_MS = 30 * 24 * 60 * 60 * 1000;

/** A data a mostrar, se o apagamento está a 30 dias ou menos; senão, nulo. */
export function eraseNotice(keepUntil: string | null, now: number = Date.now()): string | null {
  if (!keepUntil) return null;
  const left = Date.parse(keepUntil) - now;
  return left > 0 && left <= NOTICE_MS ? keepUntil : null;
}

/** Onde a pessoa está no prazo: dentro dele, passado o primeiro mês ou passado o prazo final. */
export function trailDeadline(dueAt: string, finalAt: string, now: number = Date.now()): "due" | "late" | "overdue" {
  if (Date.parse(finalAt) <= now) return "overdue";
  return Date.parse(dueAt) <= now ? "late" : "due";
}

/** Quantas das três etapas obrigatórias estão confirmadas; o perfil antigo é opcional e não conta. */
export function confirmedSteps(items: readonly { item: string; status: string }[]): number {
  return items.filter((i) => i.item !== "old_profile" && i.status === "approved").length;
}

/** Se nada mais segura a passagem: as três obrigatórias confirmadas e o perfil antigo, se enviado, também. */
export function trailComplete(items: readonly { item: string; status: string }[]): boolean {
  const optional = items.find((i) => i.item === "old_profile")?.status;
  return confirmedSteps(items) === 3 && (optional === undefined || optional === "doing" || optional === "approved");
}
