// O ECR público devolve "Rate exceeded" em rajada e derrubava o job da imagem. O pull repete com espera
// crescente e, para imagem fixada por digest, cai no espelho do Google (mesmo digest, mesmo conteúdo).
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIG = `sha256:${"a".repeat(64)}`;
const ECR = `public.ecr.aws/docker/library/node:22-alpine@${DIG}`;
const GCR = `mirror.gcr.io/library/node:22-alpine@${DIG}`;

/** Um `docker` de mentira: registra as chamadas e falha `falhas` vezes nos pulls cujo nome contém `onde`. */
function roda(script: string, args: string[], opcoes: { falhas?: number; onde?: string; env?: Record<string, string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "baixa-"));
  const log = join(dir, "chamadas");
  const falhou = join(dir, "contador");
  writeFileSync(falhou, "0");
  writeFileSync(
    join(dir, "docker"),
    `#!/usr/bin/env bash
echo "$*" >> "${log}"
if [ "$1" = pull ] && [[ "$*" == *"\${FALHA_ONDE}"* ]]; then
  n=$(cat "${falhou}"); echo $((n+1)) > "${falhou}"
  [ "$n" -lt "\${FALHAS}" ] && { echo "toomanyrequests: Rate exceeded" >&2; exit 1; }
fi
exit 0
`,
  );
  chmodSync(join(dir, "docker"), 0o755);
  const r = spawnSync("bash", [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BAIXA_ESPERAS: "0 0 0", FALHAS: String(opcoes.falhas ?? 0), FALHA_ONDE: opcoes.onde ?? "public.ecr.aws", ...opcoes.env },
  });
  return { saida: r.stdout.trim(), codigo: r.status, chamadas: readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

describe("scripts/baixa-imagem.sh", () => {
  it("sem falha: um pull e a própria imagem", () => {
    const r = roda("scripts/baixa-imagem.sh", [ECR]);
    expect(r.codigo).toBe(0);
    expect(r.saida).toBe(ECR);
    expect(r.chamadas).toEqual([`pull --quiet ${ECR}`]);
  });

  it("repete até 4 vezes antes de desistir da imagem", () => {
    const r = roda("scripts/baixa-imagem.sh", [ECR], { falhas: 3 });
    expect(r.codigo).toBe(0);
    expect(r.saida).toBe(ECR);
    expect(r.chamadas).toHaveLength(4);
  });

  it("depois de 4 falhas usa o espelho com o mesmo digest", () => {
    const r = roda("scripts/baixa-imagem.sh", [ECR], { falhas: 99 });
    expect(r.codigo).toBe(0);
    expect(r.saida).toBe(GCR);
    expect(r.chamadas.slice(0, 4).every((c) => c.endsWith(ECR))).toBe(true);
    expect(r.chamadas.at(-1)).toBe(`pull --quiet ${GCR}`);
  });

  it("sem digest não há espelho: repete e falha", () => {
    const r = roda("scripts/baixa-imagem.sh", ["public.ecr.aws/docker/library/kong:3.9.4"], { falhas: 99 });
    expect(r.codigo).not.toBe(0);
    expect(r.chamadas).toHaveLength(4);
    expect(r.chamadas.join()).not.toContain("mirror.gcr.io");
  });

  it("a espera cresce: 10, 30 e 60 s por padrão", () => {
    const texto = readFileSync("scripts/baixa-imagem.sh", "utf8");
    expect(texto).toContain('BAIXA_ESPERAS:-10 30 60');
  });
});

describe("scripts/docker-build-ci.sh", () => {
  it("baixa as duas bases do Dockerfile e constrói com elas", () => {
    const r = roda("scripts/docker-build-ci.sh", ["complexo42:ci"], { falhas: 99 });
    expect(r.codigo).toBe(0);
    const build = r.chamadas.find((c) => c.startsWith("build"));
    expect(build).toMatch(/--build-arg NODE_IMAGE=mirror\.gcr\.io\/library\/node:\S+@sha256:[0-9a-f]{64}/);
    expect(build).toMatch(/--build-arg ALPINE_IMAGE=mirror\.gcr\.io\/library\/alpine:\S+@sha256:[0-9a-f]{64}/);
    expect(build).toContain("-t complexo42:ci");
  });
});
