// Pontos (#32, ADR 0006): os valores, os padrões provisórios e os motivos da correção ficam no banco (que barra a chamada
// direta) e na `config/` (que monta a tela). Precisam ser iguais, e mudam num lugar de cada lado.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";
import { adjustReasons } from "../src/modules/points/domain/points";

const folder = new URL("../supabase/migrations/", import.meta.url);
const migrations = readdirSync(folder).sort().map((name) => readFileSync(new URL(name, folder), "utf8"));

/** O corpo da última versão de uma função, em qualquer migration. */
function lastBody(name: string): string {
  const bodies = migrations.flatMap((sql) => [...sql.matchAll(new RegExp(`create (?:or replace )?function ${name.replace(".", "\\.")}\\([^$]*\\$\\$([^$]*)\\$\\$`, "g"))].map((m) => m[1] ?? ""));
  expect(bodies.length, name).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
}

describe("pontos: config espelha o banco", () => {
  it("os valores que quem publica pode escolher", () => {
    const list = /array\[([^\]]*)\]/.exec(lastBody("app.activity_point_options"))?.[1] ?? "";
    expect(instance.points.options).toEqual(list.split(",").map(Number));
  });

  it("os padrões do curso e da atividade", () => {
    const found = /when p_course then (\d+) else (\d+)/.exec(lastBody("app.default_activity_points"));
    expect([instance.points.courseDefault, instance.points.activityDefault]).toEqual([Number(found?.[1]), Number(found?.[2])]);
  });

  it("os motivos da correção", () => {
    const list = /p_reason not in \(([^)]*)\)/.exec(lastBody("public.adjust_points"))?.[1] ?? "";
    expect([...adjustReasons]).toEqual([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  });
});
