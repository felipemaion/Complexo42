// Líder de casa da região (#526): a leitura do pedido do formulário.
import { describe, expect, it } from "vitest";
import { HOUSE_LEADER_FIELDS, parseHouseLeaderRequest } from "./house-leaders";

const REGION = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1a";
const houses = ["casa-a", "casa-b"];
const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });
const ok = { [HOUSE_LEADER_FIELDS.email]: " Ana@Exemplo.org ", [HOUSE_LEADER_FIELDS.unit]: REGION, [HOUSE_LEADER_FIELDS.house]: "casa-b" };

describe("parseHouseLeaderRequest", () => {
  it("lê e normaliza o pedido", () => {
    expect(parseHouseLeaderRequest(form(ok), houses)).toEqual({ ok: true, request: { email: "ana@exemplo.org", unitId: REGION, house: "casa-b" } });
  });
  it.each([
    [HOUSE_LEADER_FIELDS.email, "não é e-mail"],
    [HOUSE_LEADER_FIELDS.unit, "x"],
    [HOUSE_LEADER_FIELDS.house, "casa-z"],
    [HOUSE_LEADER_FIELDS.house, ""],
  ])("campo %s inválido (%j): invalid", (field, value) => {
    expect(parseHouseLeaderRequest(form({ ...ok, [field]: value }), houses)).toEqual({ ok: false, error: "invalid" });
  });
});
