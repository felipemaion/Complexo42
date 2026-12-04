// #85: o vigia externo avisa os mantenedores por uma issue, não só pelo e-mail de quem mexeu no cron. Alerta na
// 2ª falha seguida; a issue não leva host (o repositório é público) nem link de sessão; fecha quando volta.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Caso = {
  falhou: "0" | "1";
  anterior?: string; // conclusão da execução anterior; "erro" = gh run list falha
  aberta?: string; // número da issue aberta com a label, se houver
  fechada?: string; // número da última fechada com a label, se houver
  codeowners?: string;
};

const HOST = "staging.exemplo.invalid";

function roda(caso: Caso) {
  const dir = mkdtempSync(join(tmpdir(), "vigia-alerta-"));
  const log = join(dir, "gh.log");
  const corpo = join(dir, "corpos");
  writeFileSync(log, "");
  writeFileSync(corpo, "");
  writeFileSync(
    join(dir, "gh"),
    `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "${log}"
# guarda o corpo de issue/comentário (--body ou --body-file) para conferir o texto
prev=""; for a in "$@"; do
  [ "$prev" = --body ] && printf '%s\\n' "$a" >> "${corpo}"
  [ "$prev" = --body-file ] && cat "$a" >> "${corpo}"
  prev=$a
done
case "$*" in
  "run list"*) [ "\${STUB_ANTERIOR:-}" = erro ] && exit 1; printf '%s\\n' "\${STUB_ANTERIOR:-}" ;;
  *CODEOWNERS*) printf '%s\\n' "\${STUB_CODEOWNERS:-}" ;;
  "issue list"*"--state open"*) printf '%s\\n' "\${STUB_ABERTA:-}" ;;
  "issue list"*"--state closed"*) printf '%s\\n' "\${STUB_FECHADA:-}" ;;
  "issue create"*) echo "https://github.com/dono/repo/issues/99" ;;
esac
exit 0
`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  const resumo = join(dir, "resumo");
  writeFileSync(resumo, "ambiente 1: healthz respondeu 502\nambiente 2: certificado vale por mais de 15 dias\n");
  const r = spawnSync("bash", ["scripts/vigia-alerta.sh", resumo], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      VIGIA_FALHOU: caso.falhou,
      GH_REPO: "dono/repo",
      RUN_URL: "https://github.com/dono/repo/actions/runs/1",
      VIGIA_URLS: `https://${HOST}`,
      STUB_ANTERIOR: caso.anterior ?? "",
      STUB_ABERTA: caso.aberta ?? "",
      STUB_FECHADA: caso.fechada ?? "",
      STUB_CODEOWNERS: caso.codeowners ?? "# mantenedores\n*   @mantenedora @outro\n/supabase/ @mantenedora\n",
    },
  });
  const chamadas = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  return { status: r.status, saida: r.stdout + r.stderr, chamadas, corpos: readFileSync(corpo, "utf8") };
}

const cria = (c: string[]) => c.filter((l) => l.startsWith("issue create"));
const reabre = (c: string[]) => c.filter((l) => l.startsWith("issue reopen"));
const fecha = (c: string[]) => c.filter((l) => l.startsWith("issue close"));
const comenta = (c: string[]) => c.filter((l) => l.startsWith("issue comment"));

describe("scripts/vigia-alerta.sh", () => {
  it("1ª falha: não abre issue, só avisa no log", () => {
    const r = roda({ falhou: "1", anterior: "success" });
    expect(r.status, r.saida).toBe(0);
    expect(cria(r.chamadas)).toEqual([]);
    expect(reabre(r.chamadas)).toEqual([]);
    expect(r.saida).toMatch(/::warning::.*1ª falha/);
  });

  it("a execução anterior é a da main, não a de um branch rodado à mão", () => {
    const r = roda({ falhou: "1", anterior: "failure" });
    expect(r.chamadas.find((l) => l.startsWith("run list"))).toMatch(/--branch main/);
  });

  it("2ª falha seguida: abre a issue com a label, atribuída a quem o CODEOWNERS põe em *", () => {
    const r = roda({ falhou: "1", anterior: "failure" });
    expect(r.status, r.saida).toBe(0);
    const [linha] = cria(r.chamadas);
    expect(linha).toMatch(/--label alerta-vigia/);
    expect(linha).toMatch(/--assignee mantenedora,outro/);
    expect(linha).toMatch(/--title ALERTA: vigia externo/);
  });

  it("a issue leva o resumo e o link do run, sem host e sem link de sessão", () => {
    const r = roda({ falhou: "1", anterior: "failure" });
    expect(r.corpos).toContain("ambiente 1: healthz respondeu 502");
    expect(r.corpos).toContain("https://github.com/dono/repo/actions/runs/1");
    expect(r.corpos).not.toContain(HOST);
    expect(r.corpos).not.toMatch(/claude\.ai|\/code\/session/);
  });

  it("sem saber como terminou a anterior, alerta (falha fechado)", () => {
    const r = roda({ falhou: "1", anterior: "erro" });
    expect(cria(r.chamadas)).toHaveLength(1);
  });

  it("já aberta: não abre outra nem comenta a cada 15 min", () => {
    const r = roda({ falhou: "1", anterior: "failure", aberta: "42" });
    expect(cria(r.chamadas)).toEqual([]);
    expect(comenta(r.chamadas)).toEqual([]);
  });

  it("fechada antes: reabre a mesma e comenta, em vez de abrir outra", () => {
    const r = roda({ falhou: "1", anterior: "failure", fechada: "41" });
    expect(cria(r.chamadas)).toEqual([]);
    expect(reabre(r.chamadas)[0]).toMatch(/^issue reopen 41/);
    expect(comenta(r.chamadas)[0]).toMatch(/^issue comment 41/);
  });

  it("voltou: comenta e fecha a aberta; sem aberta, não faz nada", () => {
    const volta = roda({ falhou: "0", anterior: "failure", aberta: "42" });
    expect(comenta(volta.chamadas)[0]).toMatch(/^issue comment 42/);
    expect(fecha(volta.chamadas)[0]).toMatch(/^issue close 42/);
    expect(volta.corpos).not.toContain(HOST);
    const quieto = roda({ falhou: "0", anterior: "success" });
    expect(quieto.chamadas.filter((l) => /^issue (create|comment|close|reopen)/.test(l))).toEqual([]);
  });

  it("CODEOWNERS sem pessoa no *: abre mesmo assim, sem atribuir", () => {
    const r = roda({ falhou: "1", anterior: "failure", codeowners: "/docs/ @alguem\n" });
    expect(cria(r.chamadas)[0]).not.toMatch(/--assignee/);
  });
});

describe("vigia-externo.yml", () => {
  const wf = readFileSync(".github/workflows/vigia-externo.yml", "utf8");

  it("permissões mínimas para a issue e para ler a execução anterior", () => {
    expect(wf).toMatch(/permissions:\n {2}contents: read\n {2}issues: write\n {2}actions: read\n/);
  });

  it("o passo do alerta roda depois da conferência e o job continua vermelho na falha", () => {
    expect(wf.indexOf("bash scripts/vigia-alerta.sh")).toBeGreaterThan(wf.indexOf("id: confere"));
    expect(wf).toMatch(/run: bash scripts\/vigia-alerta\.sh "\$RUNNER_TEMP\/vigia-resumo"\n/);
    expect(wf).toMatch(/\[ "\$VIGIA_FALHOU" = 0 \]/);
  });

  it("o falhou chega por env, nunca interpolado no script", () => {
    expect(wf.match(/VIGIA_FALHOU: \$\{\{ steps\.confere\.outputs\.falhou \}\}/g)?.length).toBe(2);
    for (const linha of wf.split("\n").filter((l) => /^\s*run: /.test(l))) expect(linha).not.toMatch(/\$\{\{/);
  });

  it("uma execução por vez, sem cancelar a que está em andamento (a contagem lê a anterior)", () => {
    expect(wf).toMatch(/concurrency:\n\s+group: vigia-externo\n\s+cancel-in-progress: false\n/);
  });
});
