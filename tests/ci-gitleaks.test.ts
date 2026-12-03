// #452: o gitleaks sem --log-opts usa `git log --all` e varre todas as branches remotas; um falso positivo numa
// branch alheia derrubava o Guardrails de todo PR. Em PR, varre só os commits do PR (origin/<base>..HEAD); em push
// na main, o histórico da main. A varredura em si não pode sumir nem perder o intervalo.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const guardrails = ci.slice(ci.indexOf("  guardrails:"), ci.indexOf("\n  app:"));
const passo = guardrails.slice(guardrails.indexOf("- name: Varredura de segredos (gitleaks)"));

describe("varredura de segredos no Guardrails", () => {
  it("o SECURITY.md manda girar o segredo na hora quando o gitleaks acusa um PR", () => {
    const texto = readFileSync("SECURITY.md", "utf8").replace(/\s+/g, " ");
    expect(texto).toMatch(/Gitleaks vermelho num PR com segredo real .*na hora.*force-push não basta.*pelo SHA/);
  });

  it("roda o gitleaks com histórico completo", () => {
    expect(guardrails).toMatch(/fetch-depth: 0/);
    expect(passo).toMatch(/\.\/gitleaks git \. --redact --verbose --log-opts="\$intervalo"/);
  });

  it("em PR varre só os commits do PR, contra a base que vem por env (sem expressão no script)", () => {
    expect(passo).toContain("BASE_REF: ${{ github.base_ref }}");
    expect(passo).toMatch(/pull_request\) intervalo="origin\/\$BASE_REF\.\.HEAD"/);
  });

  it("em push varre o histórico da branch, e nunca roda sem intervalo", () => {
    expect(passo).toMatch(/\*\) intervalo=HEAD/);
    expect(passo).not.toMatch(/\.\/gitleaks git \. --redact --verbose\s*\n/);
  });
});
