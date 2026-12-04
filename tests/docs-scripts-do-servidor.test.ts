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

function conferir(ambiente: "staging" | "producao", instalados: Record<string, string>, semRede = false) {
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
      `md5sum() { "${process.execPath}" -e '${md5}' "$1"; }`,
      'sudo() { "$@"; }',
      semRede ? "curl() { return 22; }" : 'curl() { local u; for u in "$@"; do :; done; cat "deploy/${u##*/}"; }',
    ].join("\n");
    const corpo = laco.replaceAll("/opt/complexo42", opt).replace("<staging|producao>", ambiente);
    return execFileSync("bash", ["-c", `${dubles}\n${corpo}`], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const iguais = (nomes: string[]) => Object.fromEntries(nomes.map((n) => [n, readFileSync(join("deploy", n), "utf8")]));
const situacao = (saida: string) =>
  Object.fromEntries(saida.trim().split("\n").map((l) => [l.split(/\s+/)[0], l.trim().split(/\s{2,}/).at(-1)]));

describe("scripts de operador no servidor (OPERACAO.md)", () => {
  it.each(scripts)("%s está na tabela com o caminho instalado", (nome) => {
    const linhas = secao.split("\n").filter((l) => l.startsWith("| `/opt/complexo42/"));
    expect(linhas.some((l) => l.includes(nome))).toBe(true);
  });

  it("o laço confere todos em produção, e no staging todos menos os de backup", () => {
    const prod = situacao(conferir("producao", iguais(scripts)));
    expect(Object.keys(prod).sort()).toEqual(scripts);
    expect(new Set(Object.values(prod))).toEqual(new Set(["ok"]));
    const stg = situacao(conferir("staging", iguais(scripts)));
    expect(Object.keys(stg).sort()).toEqual(scripts.filter((s) => !SO_PRODUCAO.includes(s)));
  });

  it("separa diferente, ausente e main inalcançável; nada disso sai como ok", () => {
    const quase: Record<string, string> = { ...iguais(scripts), "deploy.sh": "velho\n" };
    delete quase["migra.sh"];
    const s = situacao(conferir("staging", quase));
    expect(s["deploy.sh"]).toBe("DESATUALIZADO");
    expect(s["migra.sh"]).toBe("AUSENTE");
    expect(s["vigia.sh"]).toBe("ok");
    const semRede = situacao(conferir("staging", iguais(scripts), true));
    expect(new Set(Object.values(semRede))).toEqual(new Set(["SEM MAIN"]));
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
