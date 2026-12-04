// #468: no job "E2E com banco", se o docker ps não achar o contêiner do banco, E2E_LIVE_DB_CONTAINER ficava
// vazio e todos os testes *-live eram pulados (test.skip) com o job verde. O passo tem de falhar alto.
// Roda o próprio script do passo, extraído do ci.yml, com docker e supabase de mentira.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function scriptDoPasso(): string {
  const linhas = readFileSync(".github/workflows/ci.yml", "utf8").split("\n");
  const nome = linhas.findIndex((l) => l.includes("name: Espera o Supabase e passa as chaves locais"));
  expect(nome).toBeGreaterThan(-1);
  const run = nome + 1;
  expect(linhas[run]).toMatch(/^\s+run: \|$/);
  const recuo = (linhas[run + 1]?.match(/^\s*/) ?? [""])[0].length;
  const corpo: string[] = [];
  for (const l of linhas.slice(run + 1)) {
    if (l.trim() && (l.match(/^\s*/) ?? [""])[0].length < recuo) break;
    corpo.push(l.slice(recuo));
  }
  return corpo.join("\n");
}

const valores: Record<string, string> = {
  API_URL: "http://127.0.0.1:54321",
  ANON_KEY: "anonimo-de-mentira",
  SERVICE_ROLE_KEY: "servico-de-mentira",
  MAILPIT_URL: "http://127.0.0.1:54324",
};

function roda(conteinerDoBanco: string, sem?: string): { codigo: number; saida: string; ambiente: string } {
  const dir = mkdtempSync(join(tmpdir(), "e2e-live-"));
  const bin = join(dir, "bin");
  execFileSync("mkdir", [bin]);
  const falso = (nome: string, corpo: string) => {
    writeFileSync(join(bin, nome), `#!/usr/bin/env bash\n${corpo}\n`);
    chmodSync(join(bin, nome), 0o755);
  };
  falso("docker", conteinerDoBanco ? `echo ${conteinerDoBanco}` : "true");
  const env = Object.entries(valores).map(([k, v]) => `${k}="${k === sem ? "" : v}"`).join("\n");
  writeFileSync(join(dir, "status.env"), `${env}\n`);
  falso("supabase", `cat "${join(dir, "status.env")}"`);
  writeFileSync(join(dir, "supabase-start.exit"), "0\n");
  writeFileSync(join(dir, "passo.sh"), scriptDoPasso());
  const ambiente = join(dir, "github.env");
  writeFileSync(ambiente, "");
  try {
    const saida = execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(dir, "passo.sh")], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: dir, GITHUB_ENV: ambiente },
    });
    return { codigo: 0, saida, ambiente: readFileSync(ambiente, "utf8") };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { codigo: err.status, saida: err.stdout + err.stderr, ambiente: readFileSync(ambiente, "utf8") };
  }
}

describe("ci.yml: contêiner do banco para os testes *-live", () => {
  it("passa o nome do contêiner quando o docker ps o acha", () => {
    const r = roda("supabase_db_complexo42");
    expect(r.codigo).toBe(0);
    expect(r.ambiente).toContain("E2E_LIVE_DB_CONTAINER=supabase_db_complexo42\n");
  });

  it("falha alto, sem gravar nome vazio, quando o docker ps não acha o contêiner", () => {
    const r = roda("");
    expect(r.codigo).not.toBe(0);
    expect(r.saida).toMatch(/::error::.*contêiner do banco/);
    expect(r.ambiente).not.toMatch(/E2E_LIVE_DB_CONTAINER=\s*$/m);
  });

  // Com qualquer chave ou URL vazia, os *-live também se pulam: falha dizendo só o nome, nunca um valor.
  for (const nome of Object.keys(valores)) {
    it(`falha alto quando o supabase status não traz ${nome}, sem imprimir valor nenhum`, () => {
      const r = roda("supabase_db_complexo42", nome);
      expect(r.codigo).not.toBe(0);
      expect(r.saida).toMatch(new RegExp(`::error::.*\\b${nome}\\b`));
      for (const v of Object.values(valores)) expect(r.saida).not.toContain(v);
      expect(r.ambiente).toBe("");
    });
  }
});
