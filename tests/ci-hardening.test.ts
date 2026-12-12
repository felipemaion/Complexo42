// Garante os critérios da #60: actions fixadas por SHA, checkout sem credencial
// persistida e Dependabot atualizando as actions.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
    const installs = [...ci.matchAll(/run: bash scripts\/playwright-chromium\.sh\n/g)];
    expect(installs.length).toBeGreaterThanOrEqual(3);
    for (const [nome, bloco] of Object.entries(jobs)) {
      if (!bloco.includes("playwright-chromium.sh")) continue;
      const passo = /- name: [^\n]*\n {8}timeout-minutes: (\d+)\n {8}run: bash scripts\/playwright-chromium\.sh\n/.exec(bloco);
      expect(passo, `${nome}: passo do install com timeout-minutes`).not.toBeNull();
      expect(Number(passo?.[1]), nome).toBeLessThanOrEqual(10);
      const cache = bloco.indexOf("uses: actions/cache@");
      expect(cache, `${nome}: actions/cache`).toBeGreaterThan(-1);
      expect(cache, nome).toBeLessThan(bloco.indexOf("playwright-chromium.sh"));
      expect(bloco, nome).toMatch(/path: ~\/\.cache\/ms-playwright/);
      // A imagem do runner (ImageOS, ex.: ubuntu24) entra na chave: troca de ubuntu-latest não reaproveita o cache.
      expect(bloco, nome).toMatch(
        /key: ms-playwright-\$\{\{ runner\.os \}\}-\$\{\{ runner\.arch \}\}-\$\{\{ steps\.(\w+)\.outputs\.imagem \}\}-\$\{\{ steps\.\1\.outputs\.versao \}\}/,
      );
      expect(bloco, nome).toMatch(/imagem=\$\{ImageOS:\?/);
      expect(bloco, nome).toMatch(/require\('@playwright\/test\/package\.json'\)\.version/);
    }
  });

  it("nenhum job roda o apt do Playwright incondicionalmente (--with-deps ou install-deps direto)", () => {
    expect(ci).not.toMatch(/--with-deps/);
    expect(ci).not.toMatch(/playwright install-deps/);
    expect(ci).not.toMatch(/npx playwright install/);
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

describe("scripts/playwright-chromium.sh: apt só quando falta lib, falhando fechado", () => {
  // npx e ldd de mentira. O ldd responde conforme o arquivo de estado: ok, falta (lib "not found") ou erro (sai com 1).
  // O install-deps de mentira conserta o estado para ok, salvo com CONSERTA=0.
  function roda(opcoes: { estado: "ok" | "falta" | "erro"; binarios: string[]; conserta?: boolean }) {
    const dir = mkdtempSync(join(tmpdir(), "pw-deps-"));
    const bin = join(dir, "bin");
    const navegadores = join(dir, "ms-playwright");
    mkdirSync(bin);
    for (const rel of opcoes.binarios) {
      mkdirSync(join(navegadores, rel, ".."), { recursive: true });
      writeFileSync(join(navegadores, rel), "");
    }
    const estado = join(dir, "estado");
    const log = join(dir, "npx.log");
    writeFileSync(estado, opcoes.estado);
    writeFileSync(log, "");
    writeFileSync(
      join(bin, "npx"),
      `#!/bin/bash\necho "$*" >> "${log}"\nif [ "$*" = "playwright install-deps chromium" ] && [ "\${CONSERTA:-1}" = 1 ]; then echo ok > "${estado}"; fi\n`,
    );
    writeFileSync(
      join(bin, "ldd"),
      `#!/bin/bash\ncase "$(cat "${estado}")" in\n  ok) echo "libc.so.6 => /lib/libc.so.6";;\n  falta) echo "libgbm.so.1 => not found";;\n  *) exit 1;;\nesac\n`,
    );
    chmodSync(join(bin, "npx"), 0o755);
    chmodSync(join(bin, "ldd"), 0o755);
    const r = spawnSync("bash", ["scripts/playwright-chromium.sh"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:/usr/bin:/bin`,
        HOME: dir,
        PLAYWRIGHT_BROWSERS_PATH: navegadores,
        CONSERTA: opcoes.conserta === false ? "0" : "1",
      },
    });
    return { status: r.status, saida: r.stdout + r.stderr, npx: readFileSync(log, "utf8").trim().split("\n") };
  }
  const completos = [
    "chromium-1255/chrome-linux64/chrome",
    "chromium-1255/chrome-linux64/libEGL.so",
    "chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell",
  ];

  it("com todas as libs presentes, instala só o navegador e não chama o apt", () => {
    const r = roda({ estado: "ok", binarios: completos });
    expect(r.status, r.saida).toBe(0);
    expect(r.npx).toEqual(["playwright install chromium"]);
  });

  it("lib faltando (not found) roda o install-deps e confere de novo", () => {
    const r = roda({ estado: "falta", binarios: completos });
    expect(r.status, r.saida).toBe(0);
    expect(r.npx).toEqual(["playwright install chromium", "playwright install-deps chromium"]);
  });

  it("ldd com erro conta como falta: roda o install-deps", () => {
    const r = roda({ estado: "erro", binarios: completos });
    expect(r.status, r.saida).toBe(0);
    expect(r.npx).toContain("playwright install-deps chromium");
  });

  it.each([
    ["sem o headless shell", completos.filter((b) => !b.includes("headless"))],
    ["sem o chrome", completos.filter((b) => !b.endsWith("/chrome"))],
    ["sem nenhum binário", []],
  ])("%s: roda o install-deps e falha, sem passar em silêncio", (_nome, binarios) => {
    const r = roda({ estado: "ok", binarios });
    expect(r.npx).toContain("playwright install-deps chromium");
    expect(r.status).toBe(1);
    expect(r.saida).toMatch(/::error::/);
  });

  it("se o install-deps não resolver, falha com ::error::", () => {
    const r = roda({ estado: "falta", binarios: completos, conserta: false });
    expect(r.npx).toContain("playwright install-deps chromium");
    expect(r.status).toBe(1);
    expect(r.saida).toMatch(/::error::/);
  });
});

// #435: as portas 5432x caem na faixa efêmera do Linux (32768-60999) e o agente do runner já segurou a 54324.
// No CI o Supabase sobe em portas abaixo dela; o job não depende de nenhuma 5432x estar livre.
describe("ci.yml: portas do Supabase fora da faixa efêmera", () => {
  const jobs = readFileSync(join(WORKFLOWS_DIR, "ci.yml"), "utf8")
    .split(/\n(?=  [a-z][\w-]*:\n)/)
    .filter((job) => /supabase start/.test(job));

  it("todo job troca as portas antes do supabase start", () => {
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    for (const job of jobs) {
      const troca = job.indexOf("bash scripts/ci-portas-supabase.sh");
      expect(troca).toBeGreaterThan(-1);
      expect(troca).toBeLessThan(job.indexOf("supabase start -x"));
    }
  });

  it("depois da troca, toda porta do config.toml (inclusive a do Mailpit) fica abaixo de 32768", () => {
    const config = join(mkdtempSync(join(tmpdir(), "portas-ci-")), "config.toml");
    copyFileSync("supabase/config.toml", config);
    execFileSync("bash", ["scripts/ci-portas-supabase.sh", config]);
    const depois = readFileSync(config, "utf8");
    const portas = [...depois.matchAll(/^(?:[a-z]+_)?port\s*=\s*(\d+)/gm)].map((m) => Number(m[1]));
    expect(portas.length).toBeGreaterThanOrEqual(4);
    expect(portas.filter((porta) => porta >= 32768)).toEqual([]);
    expect(depois).toMatch(/\n\[local_smtp\]\nenabled = true\nport = 24324\n/);
  });
});

// #626: o push para o GHCR falha às vezes ("unknown blob", "manifest unknown"). Repete só o push: a imagem é
// construída uma vez, a tag continua a imutável e o digest publicado é o que o registro confirmou.
describe("build.yml: publicação da imagem com retry só no push", () => {
  const linhas = readFileSync(join(WORKFLOWS_DIR, "build.yml"), "utf8").split("\n");
  const passo = linhas.findIndex((l) => l.includes("name: Construir e publicar a tag imutável"));
  const run = linhas.findIndex((l, i) => i > passo && /^\s+run: \|$/.test(l));
  const fim = linhas.findIndex((l, i) => i > run && l.trim() !== "" && !l.startsWith("          "));
  // O macOS pode rodar o teste com bash 3.2, que não conhece ${var,,}.
  const script = linhas.slice(run + 1, fim).map((l) => l.slice(10)).join("\n").replace(",,}", "}");
  const digest = `sha256:${"a".repeat(64)}`;

  const repo = "ghcr.io/dono/complexo42";

  function roda(falhas: number, saidaDoPush = `sha-abc1234: digest: ${digest} size: 696`, locais = [`${repo}@${digest}`]) {
    const dir = mkdtempSync(join(tmpdir(), "push-"));
    const chamadas = join(dir, "chamadas");
    const saida = join(dir, "output");
    writeFileSync(chamadas, "");
    writeFileSync(saida, "");
    writeFileSync(
      join(dir, "docker"),
      `#!/usr/bin/env bash
echo "$*" >> "${chamadas}"
if [ "$1" = push ]; then
  [ "$(grep -c '^push ' "${chamadas}")" -le ${falhas} ] && { echo "unknown blob" >&2; exit 1; }
  echo "${saidaDoPush}"
fi
if [ "$1 $2" = "image inspect" ]; then
  printf '%s\\n' ${locais.map((l) => `"${l}"`).join(" ")}
fi
`,
    );
    writeFileSync(join(dir, "sleep"), `#!/usr/bin/env bash\necho "sleep $1" >> "${chamadas}"\n`);
    chmodSync(join(dir, "docker"), 0o755);
    chmodSync(join(dir, "sleep"), 0o755);
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: saida,
        GITHUB_REPOSITORY_OWNER: "dono",
        GITHUB_SHA: "abc1234def",
        TAG: "sha-abc1234",
      },
    });
    const feitas = readFileSync(chamadas, "utf8").split("\n");
    return {
      codigo: r.status,
      output: readFileSync(saida, "utf8"),
      builds: feitas.filter((c) => c.startsWith("buildx build")),
      pushes: feitas.filter((c) => c.startsWith("push ")),
      esperas: feitas.filter((c) => c.startsWith("sleep ")).map((c) => Number(c.slice(6))),
    };
  }

  it("com duas falhas de push: um build só, três pushes da mesma tag, espera crescente e o digest", () => {
    const r = roda(2);
    expect(r.codigo).toBe(0);
    expect(r.builds).toHaveLength(1);
    expect(r.builds[0]).toContain("--load");
    expect(r.builds[0]).not.toContain("--push");
    expect(r.pushes).toEqual(Array(3).fill("push ghcr.io/dono/complexo42:sha-abc1234"));
    expect(r.esperas).toEqual([15, 30]);
    expect(r.output).toBe(`digest=${digest}\n`);
  });

  it("desiste na terceira falha, sem publicar digest", () => {
    const r = roda(3);
    expect(r.codigo).not.toBe(0);
    expect(r.builds).toHaveLength(1);
    expect(r.pushes).toHaveLength(3);
    expect(r.output).toBe("");
  });

  it.each([
    ["a imagem local tem outro digest", [`${repo}@sha256:${"b".repeat(64)}`]],
    ["o digest só existe em outro repositório", [`ghcr.io/outro/complexo42@${digest}`]],
    ["a imagem local não tem digest", [""]],
  ])("falha, sem publicar digest, se %s", (_caso, locais) => {
    const r = roda(0, undefined, locais);
    expect(r.codigo).not.toBe(0);
    expect(r.output).toBe("");
  });

  it("aceita o digest quando ele é um entre vários da imagem local", () => {
    const r = roda(0, undefined, [`ghcr.io/outro/complexo42@sha256:${"b".repeat(64)}`, `${repo}@${digest}`]);
    expect(r.codigo).toBe(0);
    expect(r.output).toBe(`digest=${digest}\n`);
  });

  it("falha se o push não informar o digest", () => {
    const r = roda(0, "enviado");
    expect(r.codigo).not.toBe(0);
    expect(r.output).toBe("");
  });
});
