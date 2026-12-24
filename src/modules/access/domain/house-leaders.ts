/**
 * Líder de casa (#526, ADR 0011 item 7; #540): o coordenador regional nomeia na própria região; o estadual, no próprio
 * estado e nas regiões abaixo dele; o nacional, na raiz, num estado ou numa região. Funções puras: a leitura do pedido e as unidades da
 * tela. **Quem decide é o banco (R15):** `grant_house_leader_by_email` confere a unidade, a casa e o território e
 * diz se nomeou. O motivo da recusa só vem quando quem nomeia já gere a pessoa; senão, `not_confirmed`, exista ou não a
 * conta.
 */
import { z } from "zod";
import { normalizeAllowlistEmail } from "./allowlist-csv";
import { grantableUnits, type ScopeUnit } from "./role-grants";

/** Os tipos de unidade que aceitam líder de casa (`app.house_leader_unit`). */
export const HOUSE_LEADER_UNIT_TYPES = ["national", "state", "region"] as const;

export type LeaderUnit = ScopeUnit & { type: string };

/**
 * Onde quem gere `managerPaths` nomeia líder de casa, como `app.can_grant_role`: estritamente abaixo de uma unidade
 * que gere, ou na própria unidade (região, estado ou raiz). Nunca numa equipe.
 */
export function houseLeaderUnits<T extends LeaderUnit>(
  units: readonly T[],
  managerPaths: readonly string[],
): T[] {
  const below = new Set(
    grantableUnits(units, managerPaths).map((unit) => unit.id),
  );
  const types: readonly string[] = HOUSE_LEADER_UNIT_TYPES;
  return units.filter(
    (unit) =>
      types.includes(unit.type) &&
      (below.has(unit.id) || managerPaths.includes(unit.path)),
  );
}

export const HOUSE_LEADER_FIELDS = {
  email: "email",
  unit: "regiao",
  house: "casa",
} as const;

export type HouseLeaderRequest = {
  email: string;
  unitId: string;
  house: string;
};
/** O que o banco responde: nomeou, já era líder, ou por que não nomeou. */
export const houseLeaderOutcomeSchema = z.enum([
  "named",
  "already",
  "outside_territory",
  "other_house",
  "not_confirmed",
]);
export type HouseLeaderOutcome = z.infer<typeof houseLeaderOutcomeSchema>;
type HouseLeaderDone = "named" | "already";
export type HouseLeaderError =
  | "invalid"
  | "forbidden"
  | "rate_limited"
  | "failed"
  | Exclude<HouseLeaderOutcome, HouseLeaderDone>;
export type HouseLeaderState =
  | { status: "idle" }
  | { status: "done"; outcome: HouseLeaderDone }
  | { status: "error"; error: HouseLeaderError };

type FormFields = { get(name: string): unknown };

/** O pedido, com a casa entre as abertas (`houseIds`, da config). Qualquer campo fora: `invalid`. */
export function parseHouseLeaderRequest(
  form: FormFields,
  houseIds: readonly string[],
): { ok: true; request: HouseLeaderRequest } | { ok: false; error: "invalid" } {
  const rawEmail = form.get(HOUSE_LEADER_FIELDS.email);
  const email =
    typeof rawEmail === "string" ? normalizeAllowlistEmail(rawEmail) : null;
  const unitId = z.uuid().safeParse(form.get(HOUSE_LEADER_FIELDS.unit));
  const house = houseIds.find(
    (id) => id === form.get(HOUSE_LEADER_FIELDS.house),
  );
  if (!email || !unitId.success || !house)
    return { ok: false, error: "invalid" };
  return { ok: true, request: { email, unitId: unitId.data, house } };
}
