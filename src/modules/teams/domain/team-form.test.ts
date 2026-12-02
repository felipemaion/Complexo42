import { describe, expect, it } from "vitest";
import { isUuid, maxProfilesPerRequest, parseProfileIds, parseTeamName, teamMaxMembers, teamVacancies } from "./team-form";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

describe("parseTeamName (#28)", () => {
  it("aceita o nome e apara os espaços", () => {
    expect(parseTeamName("  Equipe Norte  ")).toEqual({ ok: true, name: "Equipe Norte" });
  });

  it.each([["vazio", ""], ["só espaços", "   "], ["uma letra", "A"], ["81 letras", "a".repeat(81)], ["caractere de controle", "Equipe\u0007"], ["texto invisível", "Equipe​"]])(
    "recusa %s",
    (_label, raw) => {
      expect(parseTeamName(raw)).toEqual({ ok: false, error: "invalid" });
    },
  );

  it("recusa o que não é texto", () => {
    expect(parseTeamName(null)).toEqual({ ok: false, error: "invalid" });
    expect(parseTeamName(42)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("parseProfileIds (#28)", () => {
  it("aceita ids válidos, sem repetir, em minúsculas", () => {
    expect(parseProfileIds([A, B.toUpperCase(), A])).toEqual({ ok: true, ids: [A, B] });
  });

  it.each([["lista vazia", []], ["id que não é uuid", [A, "x"]], ["valor que não é texto", [A, new File([""], "a")]]])("recusa %s", (_label, raw) => {
    expect(parseProfileIds(raw)).toEqual({ ok: false, error: "invalid" });
  });

  it("recusa mais pessoas do que o banco aceita por vez", () => {
    const many = Array.from({ length: maxProfilesPerRequest + 1 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expect(parseProfileIds(many)).toEqual({ ok: false, error: "invalid" });
    expect(parseProfileIds(many.slice(0, maxProfilesPerRequest)).ok).toBe(true);
  });
});

describe("isUuid", () => {
  it("aceita uuid e recusa o resto", () => {
    expect(isUuid(A)).toBe(true);
    expect(isUuid("x")).toBe(false);
    expect(isUuid(null)).toBe(false);
  });
});

describe("teto de membros por equipe (#28)", () => {
  it("o teto provisório é de 100", () => {
    expect(teamMaxMembers).toBe(100);
  });

  it("vagas = teto menos membros, sem passar de 0", () => {
    expect(teamVacancies(0)).toBe(100);
    expect(teamVacancies(37)).toBe(63);
    expect(teamVacancies(100)).toBe(0);
    expect(teamVacancies(130)).toBe(0);
  });
});

describe("teto do app = teto do banco (#28)", () => {
  it("app.team_max_members() devolve o mesmo número que teamMaxMembers", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20261128375000_teams_teto_no_banco.sql", "utf8");
    const match = /function app\.team_max_members\(\)[\s\S]*?\$\$ select (\d+) \$\$/.exec(sql);
    expect(Number(match?.[1])).toBe(teamMaxMembers);
  });
});
