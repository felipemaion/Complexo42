// A lista papel × unidade de quem está logado (#540): cada escopo vira uma tela da coordenação, com
// título e rota. Só conforto (R15): quem decide o que a tela faz continua sendo o banco.
import { describe, expect, it } from "vitest";
import { coordinationScopes, type CoordinationScopeInput, type RoleAssignmentRow } from "./coordination-scopes";
import { screenCommands } from "./coordination-screens";

const labels = {
  national: "Coordenação nacional",
  state: "Coordenação estadual · {unit}",
  region: "Coordenação regional · {unit}",
  monitoring: "Monitoria · {unit}",
  house: "Coordenação da casa · {house}",
  houseInUnit: "Coordenação da casa · {house} · {unit}",
};

const root = { id: "u-root", name: "Nacional", typeKey: "national", stateCode: null, isArchived: false };
const sp = { id: "u-sp", name: "São Paulo", typeKey: "state", stateCode: "SP", isArchived: false };
const regionA = { id: "u-region-a", name: "Região A", typeKey: "region", stateCode: null, isArchived: false };
const team = { id: "u-team", name: "Equipe A1", typeKey: "team", stateCode: null, isArchived: false };

function assignment(id: string, role: string, unit: RoleAssignmentRow["unit"], extra: Partial<RoleAssignmentRow> = {}): RoleAssignmentRow {
  return { id, role, houseKey: null, revokedAt: null, unit, ...extra };
}

function scopesOf(input: Partial<CoordinationScopeInput>) {
  return coordinationScopes({
    assignments: [],
    grants: [],
    labels,
    houseName: (key) => (key === "casa-b" ? "Casa B" : null),
    ...input,
  });
}

describe("coordinationScopes", () => {
  it("sem papel: nenhuma tela de coordenação", () => {
    expect(scopesOf({})).toEqual([]);
  });

  it("um papel: gestor do estado ganha a coordenação estadual com a UF no título", () => {
    expect(scopesOf({ assignments: [assignment("r1", "manager", sp)] })).toEqual([
      {
        kind: "state",
        unitId: "u-sp",
        houseKey: null,
        title: "Coordenação estadual · SP",
        href: "/coordenacao/estadual/sp",
        hasQuestionnaireDelegation: false,
      },
    ]);
  });

  it("dois papéis: uma tela para cada, do escopo maior para o menor", () => {
    const scopes = scopesOf({ assignments: [assignment("r2", "manager", regionA), assignment("r1", "manager", sp)] });
    expect(scopes.map((scope) => [scope.kind, scope.title, scope.href])).toEqual([
      ["state", "Coordenação estadual · SP", "/coordenacao/estadual/sp"],
      ["region", "Coordenação regional · Região A", "/coordenacao/regional/u-region-a"],
    ]);
  });

  it("gestor da raiz ganha a coordenação nacional", () => {
    expect(scopesOf({ assignments: [assignment("r0", "manager", root)] }).map((scope) => [scope.title, scope.href])).toEqual([
      ["Coordenação nacional", "/coordenacao/nacional"],
    ]);
  });

  it("papel revogado não entra", () => {
    expect(scopesOf({ assignments: [assignment("r1", "manager", sp, { revokedAt: "2026-12-01T10:00:00Z" })] })).toEqual([]);
  });

  it("delegação do questionário marca a tela do papel a que está amarrada", () => {
    const scopes = scopesOf({
      assignments: [assignment("r1", "manager", sp), assignment("r2", "manager", regionA)],
      grants: [{ roleAssignmentId: "r2", revokedAt: null }],
    });
    expect(scopes.map((scope) => [scope.kind, scope.hasQuestionnaireDelegation])).toEqual([
      ["state", false],
      ["region", true],
    ]);
  });

  it("delegação revogada não marca nada; delegação de papel revogado não cria tela", () => {
    const revokedGrant = scopesOf({
      assignments: [assignment("r1", "manager", sp)],
      grants: [{ roleAssignmentId: "r1", revokedAt: "2026-12-01T10:00:00Z" }],
    });
    expect(revokedGrant.map((scope) => scope.hasQuestionnaireDelegation)).toEqual([false]);
    const revokedRole = scopesOf({
      assignments: [assignment("r1", "manager", sp, { revokedAt: "2026-12-01T10:00:00Z" })],
      grants: [{ roleAssignmentId: "r1", revokedAt: null }],
    });
    expect(revokedRole).toEqual([]);
  });

  it("unidade arquivada não ganha tela, em nenhum papel", () => {
    const archived = { ...regionA, isArchived: true };
    const scopes = scopesOf({
      assignments: [
        assignment("r2", "manager", archived),
        assignment("r3", "monitor", archived),
        assignment("r4", "house_coordinator", archived, { houseKey: "casa-b" }),
      ],
    });
    expect(scopes).toEqual([]);
  });

  it("monitor ganha a monitoria da unidade", () => {
    expect(scopesOf({ assignments: [assignment("r3", "monitor", regionA)] }).map((scope) => [scope.kind, scope.title, scope.href])).toEqual([
      ["monitoring", "Monitoria · Região A", "/coordenacao/monitoria/u-region-a"],
    ]);
  });

  it("coordenador de casa: o nome da casa no título; fora da raiz, também o território", () => {
    const scopes = scopesOf({
      assignments: [
        assignment("r4", "house_coordinator", root, { houseKey: "casa-b" }),
        assignment("r5", "house_coordinator", sp, { houseKey: "casa-b" }),
      ],
    });
    expect(scopes.map((scope) => [scope.kind, scope.houseKey, scope.title, scope.href])).toEqual([
      ["house", "casa-b", "Coordenação da casa · Casa B", "/coordenacao/casa/casa-b/u-root"],
      ["house", "casa-b", "Coordenação da casa · Casa B · São Paulo", "/coordenacao/casa/casa-b/u-sp"],
    ]);
  });

  it("coordenador de casa da região: também a monitoria da região, uma só, sem levar a delegação (#582)", () => {
    const scopes = scopesOf({
      assignments: [
        assignment("r6", "house_coordinator", regionA, { houseKey: "casa-b" }),
        assignment("r7", "house_coordinator", regionA, { houseKey: "casa-z" }),
        assignment("r8", "monitor", regionA),
      ],
      grants: [{ roleAssignmentId: "r6", revokedAt: null }],
    });
    expect(scopes.map((scope) => [scope.kind, scope.href, scope.hasQuestionnaireDelegation])).toEqual([
      ["monitoring", "/coordenacao/monitoria/u-region-a", false],
      ["house", "/coordenacao/casa/casa-b/u-region-a", true],
    ]);
  });

  it("coordenador de casa do estado, da raiz ou de região revogada ou arquivada: sem monitoria", () => {
    const kinds = scopesOf({
      assignments: [
        assignment("r4", "house_coordinator", root, { houseKey: "casa-b" }),
        assignment("r5", "house_coordinator", sp, { houseKey: "casa-b" }),
        assignment("r6", "house_coordinator", regionA, { houseKey: "casa-b", revokedAt: "2026-12-01T00:00:00Z" }),
        assignment("r7", "house_coordinator", { ...regionA, isArchived: true }, { houseKey: "casa-b" }),
      ],
    }).map((scope) => scope.kind);
    expect(kinds).toEqual(["house", "house"]);
  });

  it("casa fora da config ou papel de casa sem casa: não vira tela (falha fechada)", () => {
    const scopes = scopesOf({
      assignments: [
        assignment("r4", "house_coordinator", root, { houseKey: "casa-z" }),
        assignment("r5", "house_coordinator", root),
      ],
    });
    expect(scopes).toEqual([]);
  });

  it("porta-voz (depois da #526), admin técnico e gestor de unidade sem tela própria não entram", () => {
    const scopes = scopesOf({
      assignments: [
        assignment("r6", "spokesperson", sp),
        assignment("r7", "tech_admin", root),
        assignment("r8", "manager", team),
        assignment("r9", "papel_novo", sp),
      ],
    });
    expect(scopes).toEqual([]);
  });

  it("líder de casa com uma unidade ativa e outra inativa: o comando de novidades só aparece na tela da ativa (a mesma regra da página)", () => {
    const scopes = scopesOf({
      assignments: [
        assignment("r8", "house_coordinator", sp, { houseKey: "casa-b" }),
        assignment("r9", "house_coordinator", { ...regionA, isArchived: true }, { houseKey: "casa-b" }),
      ],
    });
    expect(scopes.map((scope) => scope.unitId)).toEqual(["u-sp"]);
    const withNews = scopes.filter((scope) => screenCommands(scope, { questionnaireNational: false }).includes("news"));
    expect(withNews.map((scope) => scope.unitId)).toEqual(["u-sp"]);
  });
});
