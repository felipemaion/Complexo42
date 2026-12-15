// Regras das mensagens diretas (ADR 0023) no app. Funções puras: o banco confere de novo o que importa (R15).

export const maxMessageLength = 1000;
export const recipientTermLimits = { letters: 4, max: 80 } as const;
export const maxRecipients = 20;
/** A partir de quantos dias antes de sumir a mensagem avisa. */
const eraseNoticeDays = 14;
const day = 86_400_000;

export const reportReasons = ["harassment", "threat", "spam", "other"] as const;
export type ReportReason = (typeof reportReasons)[number];

/** Como a coordenação encerra uma denúncia. */
export const reportOutcomes = ["action_taken", "dismissed"] as const;
export type ReportOutcome = (typeof reportOutcomes)[number];

export type ParsedMessage = { ok: true; text: string } | { ok: false; error: "empty" | "too_long" };

export function parseMessageText(raw: unknown): ParsedMessage {
  const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").trim() : "";
  if (text === "") return { ok: false, error: "empty" };
  return [...text].length > maxMessageLength ? { ok: false, error: "too_long" } : { ok: true, text };
}

export type RecipientTerm = { kind: "none" } | { kind: "short" | "term"; term: string };

export function parseRecipientTerm(raw: unknown): RecipientTerm {
  const term = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, recipientTermLimits.max) : "";
  if (term === "") return { kind: "none" };
  const letters = term.match(/\p{L}/gu)?.length ?? 0;
  return { kind: letters < recipientTermLimits.letters ? "short" : "term", term };
}

/** Em quantos dias a mensagem some, só quando faltam menos de 14; senão, nulo. */
export function daysUntilErase(createdAt: string, retentionDays: number, now: Date): number | null {
  const days = Math.max(1, Math.ceil((Date.parse(createdAt) + retentionDays * day - now.getTime()) / day));
  return days < eraseNoticeDays ? days : null;
}

export function parseReportReason(raw: unknown): ReportReason | null {
  return reportReasons.find((reason) => reason === raw) ?? null;
}

export type MessageError =
  | { error: "unavailable" | "unblock_first" | "window_closed" | "failed" }
  | { error: "rate_limited"; minutes?: number };

/** A recusa do banco em uma palavra que a tela sabe dizer. O que não se reconhece é "falhou". */
export function messageError({ code, message, details }: { code?: string; message?: string; details?: string }): MessageError {
  if (code === "PT422") return { error: "unavailable" };
  if (code === "PT409" && message === "unblock_first") return { error: "unblock_first" };
  if (code === "PT409" && message === "delete_window_closed") return { error: "window_closed" };
  if (code !== "54000") return { error: "failed" };
  const minutes = Number(details);
  return { error: "rate_limited", ...(Number.isInteger(minutes) && minutes > 0 && minutes <= 1440 ? { minutes } : {}) };
}
