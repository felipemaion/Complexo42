// O papel de cada casa na equipe (#526, R17): a config (`houses[].teamRole`) é a fonte, e a migration grava o mesmo em
// `houses.team_role`. As funções do banco leem a coluna, nunca o nome de uma casa.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { instanceConfigSchema } from "@/modules/instance/domain/schema";

const migration = readFileSync("supabase/migrations/20261212110000_papeis_pela_casa.sql", "utf8");

/** Lê os pares `('casa', 'papel')` do `update public.houses ... from (values ...)` da migration. */
function migrationTeamRoles(sql: string): Record<string, string> {
  const block = /update public\.houses as h set team_role = v\.team_role\s+from \(values([^;]+?)\) as v/.exec(sql);
  if (!block) return {};
  return Object.fromEntries([...block[1]!.matchAll(/\(\s*'([^']+)',\s*'([^']+)'\s*\)/g)].map((m) => [m[1]!, m[2]!]));
}

describe("papel da casa na equipe: config ↔ migration", () => {
  it("a migration grava exatamente o papel de cada casa da config", () => {
    const fromConfig = Object.fromEntries(instance.houses.filter((h) => h.teamRole).map((h) => [h.id, h.teamRole!]));
    expect(migrationTeamRoles(migration)).toEqual(fromConfig);
  });

  it("cada papel da tabela da #526 tem a sua casa", () => {
    expect(instance.houses.map((h) => h.teamRole).sort()).toEqual(["lead", "mediator", "researcher", "spokesperson"]);
  });

  it("a config recusa duas casas com o coordenador (ou o porta-voz)", () => {
    const houses = instance.houses.map((h) => (h.teamRole === "spokesperson" ? { ...h, teamRole: "lead" as const } : h));
    expect(instanceConfigSchema.safeParse({ ...instance, houses }).success).toBe(false);
  });
});
