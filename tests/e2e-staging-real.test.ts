// #82: E2E contra o staging DE VERDADE depois de cada deploy, num job próprio do deploy.yml. Só leitura (sem login,
// formulário nem POST), só staging, alvo de secret mascarado antes de qualquer rede, e nada vira artefato: o
// repositório é público e o endereço do staging é segredo.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
const inicio = deploy.indexOf("\n  e2e-staging:\n");
const resto = deploy.slice(inicio + 1);
const fim = resto.search(/\n {2}[a-z][a-z0-9-]*:\n/);
const job = inicio < 0 ? "" : fim < 0 ? resto : resto.slice(0, fim);
const posicao = (trecho: string) => {
  const i = job.indexOf(trecho);
  expect(i, `falta: ${trecho}`).toBeGreaterThan(-1);
  return i;
};

describe("job e2e-staging do deploy.yml", () => {
  it("existe, depois do deploy, só no staging, com o environment do staging e token só de leitura", () => {
    expect(job.length).toBeGreaterThan(20);
    expect(job).toMatch(/needs: implantar/);
    expect(job).toMatch(/if: inputs\.ambiente == 'staging'/);
    expect(job).toMatch(/environment: staging/);
    expect(job).toMatch(/permissions:\n\s+contents: read\n/);
    expect(job).not.toMatch(/production/);
  });

  it("mascara origem e host antes de baixar o código ou tocar a rede", () => {
    expect(job).toContain("SITE_URL: ${{ secrets.SITE_URL }}");
    expect(job).not.toMatch(/vars\./);
    const mascara = posicao('echo "::add-mask::$host"');
    expect(mascara).toBeLessThan(posicao("actions/checkout@"));
    expect(mascara).toBeLessThan(posicao("npx playwright test"));
  });

  it("o segredo só chega ao passo do teste, nunca ao npm ci", () => {
    const npmCi = job.slice(posicao("run: npm ci"));
    expect(npmCi.slice(0, npmCi.indexOf("\n"))).not.toMatch(/SITE_URL/);
    expect(job.match(/secrets\.SITE_URL/g)?.length).toBe(2); // máscara e teste
  });

  it("roda só o config do staging de verdade, com o commit esperado da tag", () => {
    expect(job).toMatch(/npx playwright test -c playwright\.staging-real\.config\.ts/);
    expect(job).toMatch(/inputs\.tag/);
    expect(job).toMatch(/E2E_COMMIT_ESPERADO=/);
  });

  it("deploy break-glass por tag que não é sha-: pula a checagem do commit e avisa, sem cair no commit do workflow", () => {
    const passo = job.slice(posicao("npx playwright test") - 900);
    expect(passo).toMatch(/\^sha-\(\[0-9a-f\]\{7,40\}\)\$/);
    expect(passo).toMatch(/::warning::[^\n]*break-glass/);
    expect(passo).not.toMatch(/esperado=\$GITHUB_SHA/);
  });

  it("não sobe artefato nem relatório", () => {
    expect(job).not.toMatch(/upload-artifact|actions\/upload|html-report|playwright-report/);
  });
});

describe("playwright.staging-real.config.ts", () => {
  const config = readFileSync("playwright.staging-real.config.ts", "utf8");

  it("só o spec de leitura, sem retry, sem trace, screenshot nem vídeo, reporter só em texto", () => {
    expect(config).toMatch(/testMatch: "staging-real\.spec\.ts"/);
    expect(config).toMatch(/retries: 0/);
    expect(config).toMatch(/trace: "off"/);
    expect(config).toMatch(/screenshot: "off"/);
    expect(config).toMatch(/video: "off"/);
    expect(config).toMatch(/reporter: "list"/);
    expect(config).not.toMatch(/"html"/);
  });

  it("recusa rodar sem uma origem https", () => {
    expect(config).toMatch(/E2E_STAGING_REAL_URL/);
    expect(config).toMatch(/https:\/\//);
    expect(config).toMatch(/throw new Error/);
  });

  it("o config principal não roda o spec do staging de verdade", () => {
    expect(readFileSync("playwright.config.ts", "utf8")).toContain('"**/staging-real.spec.ts"');
  });
});

describe("e2e/staging-real.spec.ts", () => {
  const spec = readFileSync("e2e/staging-real.spec.ts", "utf8");

  it("só lê: sem clique, digitação, envio de formulário, POST nem login", () => {
    expect(spec).not.toMatch(/\.(click|fill|type|press|check|setInputFiles|selectOption|submit)\(/);
    expect(spec).not.toMatch(/request\.(post|put|patch|delete)\(|method:\s*"(POST|PUT|PATCH|DELETE)"/i);
    expect(spec).not.toMatch(/token_hash|magiclink|generateLink|signIn|senha|password/i);
  });

  it("confere faixa, noindex, robots, CSP sem bloqueio, Turnstile e o commit do healthz", () => {
    expect(spec).toContain('[data-ambiente="testes"]');
    expect(spec).toMatch(/x-robots-tag/);
    expect(spec).toMatch(/robots\.txt/);
    expect(spec).toMatch(/securitypolicyviolation/);
    expect(spec).toMatch(/challenges\.cloudflare\.com/);
    expect(spec).toMatch(/\/api\/healthz/);
    expect(spec).toMatch(/E2E_COMMIT_ESPERADO/);
  });

  it("sem commit esperado (break-glass), o healthz ainda confere o status e só a checagem do commit é pulada", () => {
    expect(spec).not.toMatch(/E2E_COMMIT_ESPERADO \(hex/);
    expect(spec).toMatch(/if \(COMMIT\)/);
  });

  it("acusa o desafio da Cloudflare em vez de passar sem ter visto a página", () => {
    expect(spec).toMatch(/cf-mitigated/);
  });
});
