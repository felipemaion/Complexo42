// Garante os critérios da #60: actions fixadas por SHA, checkout sem credencial
// persistida e Dependabot atualizando as actions.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS_DIR = ".github/workflows";
const workflows = readdirSync(WORKFLOWS_DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ file: f, lines: readFileSync(join(WORKFLOWS_DIR, f), "utf8").split("\n") }));

// `uses:` de actions remotas (actions locais `./` e imagens `docker://` ficam de fora).
function usesLines(lines: string[]): { index: number; ref: string }[] {
  return lines.flatMap((line, index) => {
    const match = /^\s*(?:-\s+)?uses:\s*(.+?)\s*$/.exec(line);
    const ref = match?.[1];
    if (!ref || ref.startsWith("./") || ref.startsWith("docker://")) return [];
    return [{ index, ref }];
  });
}

describe("workflows do GitHub Actions", () => {
  it("existem e usam actions", () => {
    expect(workflows.length).toBeGreaterThan(0);
    expect(workflows.flatMap((w) => usesLines(w.lines)).length).toBeGreaterThan(0);
  });

  it("fixam toda action por SHA completo com a versão no comentário", () => {
    const bad = workflows.flatMap(({ file, lines }) =>
      usesLines(lines)
        .filter(({ ref }) => !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(ref))
        .map(({ ref }) => `${file}: ${ref}`),
    );
    expect(bad).toEqual([]);
  });

  it("rodam actions/checkout com persist-credentials: false", () => {
    const bad = workflows.flatMap(({ file, lines }) =>
      usesLines(lines)
        .filter(({ ref }) => ref.startsWith("actions/checkout@"))
        .filter(({ index }) => !/persist-credentials:\s*false/.test(lines[index + 1] ?? ""))
        .map(({ index }) => `${file}:${index + 1}`),
    );
    expect(bad).toEqual([]);
  });

  it("instalam a mesma versão do Supabase CLI da devDependency", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      devDependencies: Record<string, string>;
    };
    const ci = readFileSync(join(WORKFLOWS_DIR, "ci.yml"), "utf8");
    expect(ci).toMatch(new RegExp(`version: ${pkg.devDependencies.supabase?.replaceAll(".", "\\.")} `));
  });
});

// Cancelamentos que barraram PRs em 04/12 (#476, #478, #483): rerun de run velho cancelando o do head, e jobs mortos
// por timeout (o GitHub marca como "cancelled"). Sem retry automático: só menos cancelamento espúrio.
describe("ci.yml: concorrência, timeouts e cache do Playwright", () => {
  const ci = readFileSync(join(WORKFLOWS_DIR, "ci.yml"), "utf8");
  const jobs = Object.fromEntries(
    ci
      .split(/\n(?=  [a-z][\w-]*:\n)/)
      .slice(1)
      .map((bloco) => [/^ {2}([\w-]+):/.exec(bloco)?.[1] ?? "", bloco]),
  ) as Record<string, string>;
  const timeout = (job: string) => Number(/\n {4}timeout-minutes: (\d+)/.exec(jobs[job] ?? "")?.[1]);

  it("só o push novo cancela o run anterior do PR; rerun espera em vez de matar o run do head", () => {
    expect(ci).toMatch(/\nconcurrency:\n {2}group: ci-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: \$\{\{ github\.run_attempt == '1' \}\}\n/);
    // O que a concorrência não resolve fica dito no comentário: um rerun pendente pode ser substituído por outro.
    expect(ci).toMatch(/pendente[^\n]*\n#[^\n]*substitu|pendente[^\n]*substitu/);
  });

  it("todo install do Playwright tem timeout próprio e cache do navegador pela versão do Playwright", () => {
    const installs = [...ci.matchAll(/npx playwright install --with-deps chromium/g)];
    expect(installs.length).toBeGreaterThanOrEqual(3);
    for (const [nome, bloco] of Object.entries(jobs)) {
      if (!bloco.includes("npx playwright install")) continue;
      const passo = /- name: [^\n]*\n {8}timeout-minutes: (\d+)\n {8}run: npx playwright install --with-deps chromium/.exec(bloco);
      expect(passo, `${nome}: passo do install com timeout-minutes`).not.toBeNull();
      expect(Number(passo?.[1]), nome).toBeLessThanOrEqual(10);
      const cache = bloco.indexOf("uses: actions/cache@");
      expect(cache, `${nome}: actions/cache`).toBeGreaterThan(-1);
      expect(cache, nome).toBeLessThan(bloco.indexOf("npx playwright install"));
      expect(bloco, nome).toMatch(/path: ~\/\.cache\/ms-playwright/);
      // A imagem do runner (ImageOS, ex.: ubuntu24) entra na chave: troca de ubuntu-latest não reaproveita o cache.
      expect(bloco, nome).toMatch(
        /key: ms-playwright-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ steps\.(\w+)\.outputs\.imagem \}\}-\$\{\{ steps\.\1\.outputs\.versao \}\}/,
      );
      expect(bloco, nome).toMatch(/imagem=\$\{ImageOS:\?/);
      expect(bloco, nome).toMatch(/require\('@playwright\/test\/package\.json'\)\.version/);
    }
  });

  it("os jobs têm folga para o apt e o registro lentos", () => {
    expect(timeout("e2e")).toBeGreaterThanOrEqual(25);
    expect(timeout("e2e-live")).toBeGreaterThanOrEqual(25);
    expect(timeout("staging")).toBeGreaterThanOrEqual(25);
    expect(timeout("dependencies")).toBeGreaterThanOrEqual(10);
  });
});

describe("dependabot", () => {
  it("atualiza as actions do GitHub (SHA e comentário)", () => {
    const config = readFileSync(".github/dependabot.yml", "utf8");
    expect(config).toMatch(/package-ecosystem:\s*github-actions/);
  });

  // #293: majors que não servem ainda ficam de fora, cada um com o motivo e quando rever. O de @types/node
  // acompanha o Node do .nvmrc: subir o runtime sem mexer aqui reprova este teste.
  const config = readFileSync(".github/dependabot.yml", "utf8");
  const ignora = (dep: string) =>
    new RegExp(`#[^\\n]*\\n(?:\\s*#[^\\n]*\\n)*\\s*- dependency-name: "?${dep.replace("/", "\\/")}"?\\n\\s*versions: \\["(>=[0-9]+)"\\]`).exec(config)?.[1];

  it("ignora os majors de @types/node acima do Node em uso", () => {
    const node = Number(readFileSync(".nvmrc", "utf8").trim().split(".")[0]);
    expect(ignora("@types/node")).toBe(`>=${node + 1}`);
  });

  it.each([
    ["typescript", ">=7"],
    ["eslint", ">=10"],
  ])("ignora %s %s, com comentário de quando rever", (dep, faixa) => {
    expect(ignora(dep)).toBe(faixa);
  });
});
