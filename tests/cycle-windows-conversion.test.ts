// A conversão de `house_transfer_window` em `cycle_windows` (#607) é testada no pgTAP rodando de novo as instruções
// da migration (supabase/tests/cycle_windows_conversion.test.sql). Aqui: a cópia no teste é a da migration.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("conversão das janelas (#607)", () => {
  it("o pgTAP roda a mesma conversão da migration", () => {
    const test = readFileSync("supabase/tests/cycle_windows_conversion.test.sql", "utf8");
    const copy = test.split("-- conversão: início\n")[1]?.split("  -- conversão: fim")[0];
    expect(copy).toBeTruthy();
    expect(copy).toContain("house_transfer_window");
    expect(readFileSync("supabase/migrations/20261212150000_ciclos.sql", "utf8")).toContain(copy!);
  });
});
