/**
 * Líder de casa da região (#526, ADR 0011 item 7): o coordenador regional nomeia, na própria região, quem lidera
 * cada casa. Função pura: a leitura do pedido. **Quem decide é o banco (R15):** `grant_house_leader_by_email` confere a
 * região e a casa e responde de forma neutra, exista ou não a conta.
 */
import { z } from "zod";
import { normalizeAllowlistEmail } from "./allowlist-csv";

export const HOUSE_LEADER_FIELDS = { email: "email", unit: "regiao", house: "casa" } as const;

export type HouseLeaderRequest = { email: string; unitId: string; house: string };
export type HouseLeaderError = "invalid" | "forbidden" | "rate_limited" | "failed";
/** `done` é neutro: não diz se o e-mail tem conta nem se a pessoa foi nomeada. */
export type HouseLeaderState = { status: "idle" } | { status: "done" } | { status: "error"; error: HouseLeaderError };

type FormFields = { get(name: string): unknown };

/** O pedido, com a casa entre as abertas (`houseIds`, da config). Qualquer campo fora: `invalid`. */
export function parseHouseLeaderRequest(
  form: FormFields,
  houseIds: readonly string[],
): { ok: true; request: HouseLeaderRequest } | { ok: false; error: "invalid" } {
  const rawEmail = form.get(HOUSE_LEADER_FIELDS.email);
  const email = typeof rawEmail === "string" ? normalizeAllowlistEmail(rawEmail) : null;
  const unitId = z.uuid().safeParse(form.get(HOUSE_LEADER_FIELDS.unit));
  const house = houseIds.find((id) => id === form.get(HOUSE_LEADER_FIELDS.house));
  if (!email || !unitId.success || !house) return { ok: false, error: "invalid" };
  return { ok: true, request: { email, unitId: unitId.data, house } };
}
