// Líder de casa (#526, #540): a leitura do pedido do formulário e as unidades onde cada gestor nomeia.
import { describe, expect, it } from "vitest";
import { HOUSE_LEADER_FIELDS, houseLeaderUnits, parseHouseLeaderRequest } from "./house-leaders";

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

describe("houseLeaderUnits", () => {
  const unit = (path: string, type: string) => ({ id: path, name: path, path, type });
  const units = [
    unit("br", "national"),
    unit("br.sp", "state"),
    unit("br.sp.abc", "region"),
    unit("br.sp.abc.eq1", "team"),
    unit("br.sp.zl", "region"),
    unit("br.mg", "state"),
    unit("br.mg.bh", "region"),
  ];
  const ids = (managerPaths: string[]) => houseLeaderUnits(units, managerPaths).map((u) => u.id);

  it("coordenador regional: só a própria região", () => {
    expect(ids(["br.sp.abc"])).toEqual(["br.sp.abc"]);
  });
  it("estadual: o próprio estado e as regiões abaixo dele, nunca outro estado nem uma equipe", () => {
    expect(ids(["br.sp"])).toEqual(["br.sp", "br.sp.abc", "br.sp.zl"]);
  });
  it("nacional: a raiz, os estados e as regiões; nenhuma equipe", () => {
    expect(ids(["br"])).toEqual(["br", "br.sp", "br.sp.abc", "br.sp.zl", "br.mg", "br.mg.bh"]);
  });
  it("sem gestão: nada", () => {
    expect(ids([])).toEqual([]);
  });
});
