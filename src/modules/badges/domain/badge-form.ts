// Formulários de medalha (#35). Funções puras: conferem a forma antes de ir ao banco, que repete as regras
// (`create_badge`, `grant_badge`, `revoke_badge`). Nome, descrição e justificativa são texto público entre os membros.
import { z } from "zod";
import { HIDDEN_CHARS } from "@/lib/hidden-chars";

export const badgeLimits = { name: { min: 2, max: 60 }, description: { min: 0, max: 300 }, reason: { min: 3, max: 300 } } as const;

/** Uma linha só, aparada; nulo se não couber. Conta letras como o banco (um emoji vale um). */
function line(raw: unknown, { min, max }: { min: number; max: number }): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  const length = [...text].length;
  if (length < min || length > max || /[<>]/.test(text) || HIDDEN_CHARS.test(text)) return null;
  return text;
}

export type NewBadge = { name: string; description: string };

export function parseBadgeForm(input: { name: unknown; description: unknown }): { ok: true; badge: NewBadge } | { ok: false; error: "invalid" } {
  const name = line(input.name, badgeLimits.name);
  const description = line(input.description, badgeLimits.description);
  if (name === null || description === null) return { ok: false, error: "invalid" };
  return { ok: true, badge: { name, description } };
}

export const badgeThresholdMax = 100_000;

/** O limite da medalha por pontos (#36): vazio é medalha de conceder na mão; senão, inteiro de 1 a 100000, como no banco. */
export function parseThreshold(raw: unknown): { ok: true; threshold: number | null } | { ok: false } {
  const text = typeof raw === "string" ? raw.trim() : raw;
  if (text === "" || text === undefined || text === null) return { ok: true, threshold: null };
  if (typeof text !== "string" || !/^\d{1,6}$/.test(text)) return { ok: false };
  const threshold = Number(text);
  return threshold >= 1 && threshold <= badgeThresholdMax ? { ok: true, threshold } : { ok: false };
}

/** A justificativa de conceder ou o motivo de revogar: obrigatória, de 3 a 300 letras. */
export function parseReason(raw: unknown): string | null {
  return line(raw, badgeLimits.reason);
}

export type AwardPref = { awardId: string; shown: boolean };

export const awardOrderField = (awardId: string) => `ordem-${awardId}`;
export const awardShownField = (awardId: string) => `mostrar-${awardId}`;

/**
 * O que o dono escolheu (#37): cada medalha (`medalha`, repetido) tem uma posição de 1 a 999 e a caixa "mostrar".
 * Posição repetida desempata pela ordem da tela. Qualquer coisa torta invalida o envio inteiro (null).
 */
export function parseAwardPrefsForm(form: { get(name: string): unknown; getAll(name: string): unknown[] }): AwardPref[] | null {
  const ids = form.getAll("medalha");
  if (ids.length === 0 || ids.length > 999 || new Set(ids).size !== ids.length) return null;
  const rows: (AwardPref & { position: number })[] = [];
  for (const id of ids) {
    if (typeof id !== "string" || !z.guid().safeParse(id).success) return null;
    const raw = form.get(awardOrderField(id));
    const position = typeof raw === "string" && /^\d{1,3}$/.test(raw.trim()) ? Number(raw.trim()) : 0;
    if (position < 1) return null;
    rows.push({ awardId: id, shown: form.get(awardShownField(id)) !== null, position });
  }
  // `sort` é estável: empate mantém a ordem da tela.
  return rows.sort((a, b) => a.position - b.position).map(({ awardId, shown }) => ({ awardId, shown }));
}
