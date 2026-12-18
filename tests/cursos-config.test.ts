// Cursos da casa (#740, ADR 0026 §3 e §4): a abertura liberada e os hosts aceitos ficam no banco (que barra a chamada
// direta) e na `config/` (que monta a tela). As duas listas precisam ser iguais.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

const sql = readFileSync(new URL("../supabase/migrations/20261218100000_cursos_da_casa.sql", import.meta.url), "utf8");

/** Os itens do primeiro `array['a', 'b']` a partir de `marker`. */
function sqlArray(marker: string): string[] {
  const start = sql.indexOf(marker);
  expect(start, marker).toBeGreaterThanOrEqual(0);
  const found = /array\[([^\]]*)\]/.exec(sql.slice(start));
  return [...(found?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1] ?? "");
}

describe("cursos: config espelha o banco", () => {
  it("a abertura que o líder pode escolher é a mesma", () => {
    expect(instance.courses.audiences).toEqual(sqlArray("create function app.course_audiences()"));
  });

  it("hoje só a casa e as demais casas da unidade (ampliar pede revisão de privacidade)", () => {
    expect(instance.courses.audiences).toEqual(["house", "unit"]);
  });

  it("os hosts do vídeo e da aula online são os mesmos", () => {
    expect(instance.courses.linkHosts.video).toEqual(sqlArray("when 'video' then array["));
    expect(instance.courses.linkHosts.online).toEqual(sqlArray("when 'online' then array["));
  });
});
