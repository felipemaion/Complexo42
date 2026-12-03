// E-mails fictícios dos E2E: `Date.now()` se repete entre workers no mesmo milissegundo, e o Auth recusa o segundo.
// `uniqueEmail` (e2e/unique-email.ts) usa um pedaço de UUID.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { uniqueEmail } from "../e2e/unique-email";

describe("uniqueEmail", () => {
  it("mantém o prefixo, no domínio fictício, e não se repete", () => {
    expect(uniqueEmail("a11y")).toMatch(/^a11y\.[0-9a-f]{8}@exemplo\.org$/);
    expect(new Set(Array.from({ length: 1000 }, () => uniqueEmail("x"))).size).toBe(1000);
  });

  it("nenhum spec monta e-mail com Date.now() direto", () => {
    const offenders = readdirSync("e2e")
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => /\$\{Date\.now\(\)\}@/.test(readFileSync(`e2e/${file}`, "utf8")));
    expect(offenders).toEqual([]);
  });
});
