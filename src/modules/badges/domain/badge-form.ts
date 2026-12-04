// Formulários de medalha (#35). Funções puras: conferem a forma antes de ir ao banco, que repete as regras
// (`create_badge`, `grant_badge`, `revoke_badge`). Nome, descrição e justificativa são texto público entre os membros.
import { HIDDEN_CHARS } from "@/lib/hidden-chars";

/** Os ícones que o banco aceita (`badges.icon`). */
export const badgeIcons = ["estrela", "trofeu", "fogo", "livro", "megafone", "camera", "coracao", "escudo"] as const;
export type BadgeIcon = (typeof badgeIcons)[number];

export const badgeLimits = { name: { min: 2, max: 60 }, description: { min: 0, max: 300 }, reason: { min: 3, max: 300 } } as const;

/** Uma linha só, aparada; nulo se não couber. Conta letras como o banco (um emoji vale um). */
function line(raw: unknown, { min, max }: { min: number; max: number }): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  const length = [...text].length;
  if (length < min || length > max || /[<>]/.test(text) || HIDDEN_CHARS.test(text)) return null;
  return text;
}

export type NewBadge = { name: string; description: string; icon: BadgeIcon };

export function parseBadgeForm(input: { name: unknown; description: unknown; icon: unknown }): { ok: true; badge: NewBadge } | { ok: false; error: "invalid" } {
  const name = line(input.name, badgeLimits.name);
  const description = line(input.description, badgeLimits.description);
  const icon = badgeIcons.find((known) => known === input.icon);
  if (name === null || description === null || !icon) return { ok: false, error: "invalid" };
  return { ok: true, badge: { name, description, icon } };
}

/** A justificativa de conceder ou o motivo de revogar: obrigatória, de 3 a 300 letras. */
export function parseReason(raw: unknown): string | null {
  return line(raw, badgeLimits.reason);
}
