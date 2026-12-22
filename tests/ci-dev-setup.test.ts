import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #52: o caminho do ONBOARDING (`npm run setup` num Linux limpo) roda no CI, para não depender de alguém lembrar de
// testar à mão. O `npm run check` em Ubuntu já é o job `app` do ci.yml.
const workflow = () => readFileSync(".github/workflows/dev-setup.yml", "utf8");

describe("CI do ambiente de dev (dev-setup.yml)", () => {
  it("roda o setup duas vezes num Ubuntu, sem npm ci antes, e confere que o .env.local não muda", () => {
    const yml = workflow();
    expect(yml).toMatch(/runs-on: ubuntu-/);
    expect(yml).not.toMatch(/run: npm ci/);
    expect(yml.match(/npm run setup/g)?.length).toBeGreaterThanOrEqual(2);
    expect(yml).toContain("cmp .env.local");
  });

  it("recria o banco e sobe o app com o .env.local gerado, até o healthz responder", () => {
    const yml = workflow();
    for (const part of ["npm run db:reset", "npm run dev", "/api/healthz", "npm run db:stop"]) expect(yml).toContain(part);
  });

  it("dispara quando o ambiente de dev muda", () => {
    const yml = workflow();
    for (const path of ["scripts/setup.mjs", "scripts/gen-test-keys.mjs", ".env.example", "package-lock.json", "supabase/config.toml", "supabase/seed.sql", ".nvmrc"])
      expect(yml).toContain(`- ${path}`);
  });

  it("não usa segredo e fixa as actions por SHA, só com leitura do repositório", () => {
    const yml = workflow();
    expect(yml).not.toContain("secrets.");
    expect(yml).toMatch(/permissions:\s*\n\s*contents: read/);
    for (const [, ref] of yml.matchAll(/uses: [^@\s]+@(\S+)/g)) expect(ref).toMatch(/^[0-9a-f]{40}$/);
  });
});
