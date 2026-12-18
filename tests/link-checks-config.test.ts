// Links das redes (#742, ADR 0027 §1 e §4): as redes e os motivos da devolução ficam no banco (que barra a chamada direta)
// e na `config/` (que monta a tela). As duas listas precisam ser iguais.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

const sql = readFileSync(new URL("../supabase/migrations/20261218300000_links_das_redes.sql", import.meta.url), "utf8");

/** Os itens do primeiro `array['a', 'b']` a partir de `marker`. */
function sqlArray(marker: string): string[] {
  const start = sql.indexOf(marker);
  expect(start, marker).toBeGreaterThanOrEqual(0);
  const found = /array\[([^\]]*)\]/.exec(sql.slice(start));
  return [...(found?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1] ?? "");
}

describe("links das redes: config espelha o banco", () => {
  it("as redes são as mesmas, na mesma ordem", () => {
    expect(instance.linkChecks.networks.map((n) => n.key)).toEqual(sqlArray("create function app.link_check_networks()"));
  });

  it("os motivos da devolução são os mesmos", () => {
    expect(instance.linkChecks.returnReasons).toEqual(sqlArray("create function app.link_return_reasons()"));
  });
});
