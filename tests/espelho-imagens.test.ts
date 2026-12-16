// O CI não depende do Docker Hub: o pull anônimo devolve 401/429 e derrubava os jobs de todo PR.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ler = (p: string) => readFileSync(p, "utf8");
const COMPOSE = "deploy/docker-compose.supabase.yml";
const REGISTRO = /^(public\.ecr\.aws|ghcr\.io|mirror\.gcr\.io)\//;
const imagens = (texto: string) => [...texto.matchAll(/^\s+image: (\S+)$/gm)].map((m) => m[1]);

describe("imagens do CI fora do Docker Hub", () => {
  it("a imagem do app parte do espelho oficial, por digest", () => {
    const bases = [...ler("Dockerfile").matchAll(/^ARG \w+_IMAGE=(\S+)$/gm)].map((m) => m[1]);
    expect(bases).toHaveLength(2);
    for (const b of bases) expect(b).toMatch(/^public\.ecr\.aws\/docker\/library\/\S+@sha256:[0-9a-f]{64}$/);
  });

  it("o staging de mentira reescreve a cópia do compose sem mudar tag nem digest", () => {
    const copia = join(mkdtempSync(join(tmpdir(), "espelho-")), "compose.yml");
    copyFileSync(COMPOSE, copia);
    execFileSync("bash", ["scripts/staging-ci/espelho.sh", copia]);
    const antes = imagens(ler(COMPOSE));
    const depois = imagens(ler(copia));
    expect(depois).toHaveLength(antes.length);
    antes.forEach((original, i) => {
      expect(depois[i] ?? "").toMatch(REGISTRO);
      expect((depois[i] ?? "").endsWith(original ?? "")).toBe(true);
    });
  });

  it("o compose que vai para o servidor não muda de nome de imagem", () => {
    for (const i of imagens(ler(COMPOSE))) expect(i).not.toMatch(REGISTRO);
  });

  it.each([
    ["scripts/staging-ci.sh", /^(NGINX|MAILPIT)_IMAGEM=(\S+)$/gm, 2],
    [".github/workflows/ci.yml", /^\s+(\S*semgrep\/(semgrep):\S+) \\$/gm, 1],
    ["deploy/migra-integracao.test.sh", /^(IMG)=\$\{PG_IMAGEM:-(\S+)\}$/gm, 1],
  ])("%s usa outro registro", (arquivo, padrao, quantas) => {
    const achadas = [...ler(arquivo).matchAll(padrao)].map((m) => m.slice(1).find((g) => g.includes("/") || g.includes(":")));
    expect(achadas).toHaveLength(quantas);
    for (const a of achadas) expect(a ?? "").toMatch(REGISTRO);
  });

  it.each(["deploy/kong.test.sh", "deploy/kong-log-mascara.test.sh"])("%s usa o Kong do espelho", (arquivo) => {
    expect(ler(arquivo)).toContain("imagem=public.ecr.aws/docker/library/$imagem");
  });
});
