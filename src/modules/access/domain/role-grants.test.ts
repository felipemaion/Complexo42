// Tela de papéis (#22, ADR 0002): leitura do pedido de concessão e de revogação, e o filtro de
// conforto do que aparece na tela (o banco decide de verdade, R15).
import { describe, expect, it } from "vitest";
import {
  ROLE_GRANT_FIELDS,
  ROLE_REVOKE_FIELD,
  grantableUnits,
  parseRoleGrantRequest,
  parseRoleRevokeRequest,
  rolesInScope,
  unitTrail,
} from "./role-grants";

const UNIT = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const ME = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const OTHER = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("parseRoleGrantRequest", () => {
  it("normaliza o e-mail e aceita papel e unidade válidos", () => {
    const parsed = parseRoleGrantRequest(form({ email: " Pessoa@Exemplo.org ", papel: "monitor", unidade: UNIT }));
    expect(parsed).toEqual({ ok: true, request: { email: "pessoa@exemplo.org", role: "monitor", unitId: UNIT } });
  });

  it("e-mail inválido → erro, sem chamar o banco", () => {
    expect(parseRoleGrantRequest(form({ email: "sem-arroba", papel: "monitor", unidade: UNIT }))).toEqual({ ok: false, error: "invalid_email" });
  });

  it("papel fora da lista (admin técnico, coordenador de casa) → erro", () => {
    for (const papel of ["tech_admin", "house_coordinator", ""]) {
      expect(parseRoleGrantRequest(form({ email: "a@exemplo.org", papel, unidade: UNIT }))).toEqual({ ok: false, error: "invalid_role" });
    }
  });

  it("unidade que não é um id → erro", () => {
    expect(parseRoleGrantRequest(form({ email: "a@exemplo.org", papel: "manager", unidade: "raiz" }))).toEqual({ ok: false, error: "invalid_unit" });
  });

  it("os nomes dos campos são os do formulário", () => {
    expect(ROLE_GRANT_FIELDS).toEqual({ email: "email", role: "papel", unit: "unidade" });
  });
});

describe("parseRoleRevokeRequest", () => {
  it("aceita só um id", () => {
    expect(parseRoleRevokeRequest(form({ [ROLE_REVOKE_FIELD]: UNIT }))).toBe(UNIT);
    expect(parseRoleRevokeRequest(form({ [ROLE_REVOKE_FIELD]: "1; drop" }))).toBeNull();
    expect(parseRoleRevokeRequest(form({}))).toBeNull();
  });
});

const units = [
  { id: "root", name: "Brasil", path: "br" },
  { id: "sp", name: "São Paulo", path: "br.sp" },
  { id: "abc", name: "ABC", path: "br.sp.abc" },
  { id: "rj", name: "Rio", path: "br.rj" },
  { id: "spx", name: "Falso", path: "br.spx" },
];

describe("grantableUnits", () => {
  it("só as unidades estritamente abaixo das de gestor, nunca a própria", () => {
    expect(grantableUnits(units, ["br.sp"]).map((unit) => unit.id)).toEqual(["abc"]);
  });

  it("prefixo de texto não é descendente (br.spx não está abaixo de br.sp)", () => {
    expect(grantableUnits(units, ["br.sp"]).some((unit) => unit.id === "spx")).toBe(false);
  });

  it("sem papel de gestor → nenhuma unidade", () => {
    expect(grantableUnits(units, [])).toEqual([]);
  });
});

describe("unitTrail", () => {
  it("nome com os ancestrais conhecidos, sem a raiz", () => {
    expect(unitTrail(units, "br.sp.abc")).toBe("São Paulo › ABC");
    expect(unitTrail(units, "br")).toBe("Brasil");
  });
});

describe("rolesInScope", () => {
  const row = (over: Partial<{ profileId: string; grantedBy: string | null; unitPath: string }>) => ({
    id: "r",
    profileId: OTHER,
    role: "monitor" as const,
    grantedBy: null,
    unitId: "abc",
    unitPath: "br.sp.abc",
    grantedAt: "2026-11-30T12:00:00Z",
    ...over,
  });

  it("papel em unidade abaixo da de gestor aparece", () => {
    expect(rolesInScope([row({})], { userId: ME, managerPaths: ["br.sp"] })).toHaveLength(1);
  });

  it("fora do escopo → não aparece (colega na mesma unidade, outra UF)", () => {
    const peer = row({ unitPath: "br.sp" });
    const elsewhere = row({ unitPath: "br.rj" });
    expect(rolesInScope([peer, elsewhere], { userId: ME, managerPaths: ["br.sp"] })).toEqual([]);
  });

  it("o que eu concedi aparece mesmo fora do escopo atual (posso revogar)", () => {
    expect(rolesInScope([row({ unitPath: "br.rj", grantedBy: ME })], { userId: ME, managerPaths: [] })).toHaveLength(1);
  });

  it("os meus próprios papéis não aparecem", () => {
    expect(rolesInScope([row({ profileId: ME })], { userId: ME, managerPaths: ["br"] })).toEqual([]);
  });
});
