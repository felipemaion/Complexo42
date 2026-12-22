import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Script instalado no servidor é cópia à mão (docs/OPERACAO.md). Um que fique fora da tabela ou do laço de md5
// não é conferido por ninguém (#366). Script novo em deploy/ entra nos dois, ou aqui com o motivo.
const NAO_INSTALADOS = ["gen-secrets.sh"]; // roda uma vez, na criação do ambiente
const SO_PRODUCAO = ["backup.sh", "enviar-backup.sh", "restore-test.sh"]; // staging sem backup (01/12)

const doc = readFileSync("docs/OPERACAO.md", "utf8");
const scripts = readdirSync("deploy")
  .filter((f) => /\.(sh|mjs)$/.test(f) && !f.endsWith(".test.sh") && !NAO_INSTALADOS.includes(f))
  .sort();
const secao = doc.slice(doc.indexOf("#### Script instalado no servidor"), doc.indexOf("### A sincronia da infra"));
const laco = secao.match(/```sh\n(AMBIENTE=[\s\S]*?)```/)?.[1] ?? "";

const SHA = "abc1234def5678";
type Falha = "sem-sha" | "sem-download" | "sem-md5";
function conferir(ambiente: string | undefined, instalados: Record<string, string>, falha?: Falha) {
  const dir = mkdtempSync(join(tmpdir(), "md5-"));
  try {
    const opt = join(dir, "opt");
    mkdirSync(opt);
    for (const [nome, conteudo] of Object.entries(instalados)) writeFileSync(join(opt, nome), conteudo);
    // md5sum não existe no macOS: o dublê usa o node, com a mesma saída ("<hash>  <arquivo>").
    const md5 =
      'const f=process.argv[1];console.log(require("crypto").createHash("md5")' +
      '.update(require("fs").readFileSync(f)).digest("hex")+"  "+f)';
    const dubles = [
      falha === "sem-md5" ? "md5sum() { return 1; }" : `md5sum() { "${process.execPath}" -e '${md5}' "$1"; }`,
      'sudo() { "$@"; }',
      // o download só responde pela URL do commit que a API devolveu: nunca pela de "main", que o raw guarda em cache.
      `curl() { local u; for u in "$@"; do :; done; case "$u" in
        *api.github.com*/commits/main) ${falha === "sem-sha" ? "return 22" : `echo ${SHA}`} ;;
        */${SHA}/deploy/*) ${falha === "sem-download" ? "return 22" : 'cat "deploy/${u##*/}"'} ;;
        *) return 22 ;; esac; }`,
    ].join("\n");
    const corpo = laco.replaceAll("/opt/complexo42", opt);
    const env = { ...process.env, AMBIENTE: ambiente ?? "" };
    return execFileSync("bash", ["-c", `${dubles}\n${corpo}`], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const iguais = (nomes: string[]) => Object.fromEntries(nomes.map((n) => [n, readFileSync(join("deploy", n), "utf8")]));
const situacao = (saida: string) =>
  Object.fromEntries(
    saida
      .split("\n")
      .filter((l) => l.includes("instalado="))
      .map((l) => [l.split(/\s+/)[0], l.trim().split(/\s{2,}/).at(-1)]),
  );

it("script do operador fica fora da imagem do app (.dockerignore)", () => {
  // O .dockerignore é lista de exclusão: arquivo novo em deploy/ entra na imagem por omissão, e o CI só vê no build.
  const ignorados = readFileSync(".dockerignore", "utf8").split("\n");
  expect([...scripts, ...NAO_INSTALADOS].filter((f) => !ignorados.includes(`deploy/${f}`))).toEqual([]);
});

describe("scripts de operador no servidor (OPERACAO.md)", () => {
  it.each(scripts)("%s está na tabela com o caminho instalado", (nome) => {
    const linhas = secao.split("\n").filter((l) => l.startsWith("| `/opt/complexo42/"));
    expect(linhas.some((l) => l.includes(nome))).toBe(true);
  });

  it("o laço confere todos em produção, e no staging todos menos os de backup", () => {
    const saida = conferir("producao", iguais(scripts));
    expect(saida).toContain(`ambiente: producao  main: ${SHA.slice(0, 7)}`);
    expect(Object.keys(situacao(saida)).sort()).toEqual(scripts);
    expect(new Set(Object.values(situacao(saida)))).toEqual(new Set(["ok"]));
    const stg = conferir("staging", iguais(scripts));
    expect(stg).toContain("ambiente: staging");
    expect(Object.keys(situacao(stg)).sort()).toEqual(scripts.filter((s) => !SO_PRODUCAO.includes(s)));
  });

  it.each([undefined, "stagin"])("ambiente %s não encurta a conferência", (ambiente) => {
    expect(Object.keys(situacao(conferir(ambiente, iguais(scripts)))).sort()).toEqual(scripts);
  });

  it("separa diferente e ausente", () => {
    const quase: Record<string, string> = { ...iguais(scripts), "deploy.sh": "velho\n" };
    delete quase["migra.sh"];
    const s = situacao(conferir("staging", quase));
    expect(s["deploy.sh"]).toBe("DESATUALIZADO");
    expect(s["migra.sh"]).toBe("AUSENTE");
    expect(s["vigia.sh"]).toBe("ok");
  });

  it.each([
    ["sem-sha", "SEM MAIN"],
    ["sem-download", "SEM MAIN"],
    ["sem-md5", "SEM MD5"],
  ] as const)("falha %s nunca sai como ok", (falha, esperado) => {
    const s = situacao(conferir("staging", iguais(scripts), falha));
    expect(new Set(Object.values(s))).toEqual(new Set([esperado]));
  });

  it("units do systemd e comandos de backup usam a cópia instalada", () => {
    const execs = doc.split("\n").filter((l) => l.startsWith("ExecStart="));
    expect(execs.sort()).toEqual(
      ["backup.sh", "enviar-backup.sh", "vigia.sh"].map((s) => `ExecStart=/opt/complexo42/${s}`).sort(),
    );
    expect(doc).not.toMatch(/\.\/deploy\/(backup|enviar-backup|restore-test)\.sh/);
    expect(doc).toContain("User=<root, ou usuário do grupo docker>");
    expect(secao).toContain("**a instalar** (a produção ainda não existe no servidor)");
    expect(secao).toContain("sem as cercas ```");
  });
});
