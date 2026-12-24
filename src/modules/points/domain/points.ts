// Pontos (#32, ADR 0006). Regras puras de tela: só conforto (R15). Quem decide é o banco (`person_points`, `adjust_points`).
import { z } from "zod";

/** Espelha a lista fechada de `adjust_points` (teste compara). */
export const adjustReasons = ["error", "fraud", "duplicate"] as const;
export type AdjustReason = (typeof adjustReasons)[number];
export type PointReason = "activity" | "course" | "team_task" | "adjustment";

export type PointEntry = {
  id: number;
  points: number;
  reason: PointReason;
  /** Curso aberto de outra casa: os pontos são da casa do curso. */
  elective: boolean;
  /** Nulo na atividade da Nacional, do estado ou da região. */
  house: string | null;
  /** Nulo quando a atividade não existe mais. */
  title: string | null;
  adjustmentReason: AdjustReason | null;
  canAdjust: boolean;
  createdAt: string;
  /** Quanto sobra depois das correções; nulo na própria correção. */
  remaining: number | null;
};
export type HousePoints = { house: string | null; points: number; elective: number };

export type Adjustment = { person: string; entry: number; points: number; reason: AdjustReason };

const uuid = z.uuid();
const wholeNumber = z.string().regex(/^[1-9]\d{0,14}$/).transform(Number);

export function parseAdjustForm(formData: FormData): Adjustment | null {
  const parsed = z
    .object({ person: uuid, entry: wholeNumber, points: wholeNumber, reason: z.enum(adjustReasons) })
    .safeParse({ person: formData.get("pessoa"), entry: formData.get("lancamento"), points: formData.get("pontos"), reason: formData.get("motivo") });
  return parsed.success ? { ...parsed.data, person: parsed.data.person.toLowerCase() } : null;
}

export function canCorrect(entry: PointEntry): boolean {
  return entry.canAdjust && entry.remaining !== null && entry.remaining > 0;
}

/** "1 ponto", "20 pontos", "−10 pontos", com o sinal de menos que o leitor de tela lê. */
export function pointsText(points: number, text: { one: string; many: string }): string {
  const size = Math.abs(points);
  return (size === 1 ? text.one : text.many).replace("{points}", `${points < 0 ? "−" : ""}${size}`);
}

/** O `antes` da URL: o lançamento a partir do qual continuar. */
export function parseCursor(raw: string | undefined): number | null {
  const parsed = wholeNumber.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
