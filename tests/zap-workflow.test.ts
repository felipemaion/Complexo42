// #157: o job do ZAP no deploy.yml. Só passivo, só contra o staging, alvo de secret mascarado, confirmação de que
// o alvo é o staging deste deploy antes de varrer, relatório sem o endereço do staging e reprovação pelo avaliador.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const deploy = readFileSync(".github/workflows/deploy.yml", "utf8");
const job = deploy.slice(deploy.indexOf("\n  zap:\n"));
const posicao = (trecho: string) => {
  const i = job.indexOf(trecho);
  expect(i, `falta: ${trecho}`).toBeGreaterThan(-1);
  return i;
};

describe("job zap do deploy.yml", () => {
  it("existe, depois do deploy, só no staging e com o environment do staging", () => {
    expect(job.length).toBeGreaterThan(20);
    expect(job).toMatch(/needs: implantar/);
    expect(job).toMatch(/if: inputs\.ambiente == 'staging'/);
    expect(job).toMatch(/environment: staging/);
    expect(job).not.toMatch(/production/);
  });

  it("lê o alvo de secret, nunca de vars, e mascara origem e host antes de qualquer requisição", () => {
    expect(job).toContain("SITE_URL: ${{ secrets.SITE_URL }}");
    expect(job).not.toMatch(/vars\./);
    const mascara = posicao('echo "::add-mask::$host"');
    expect(mascara).toBeLessThan(posicao("curl "));
    expect(mascara).toBeLessThan(posicao("docker run"));
  });

  it("recusa varrer se o alvo não responder como o staging deste deploy", () => {
    const confere = posicao("/api/healthz");
    expect(job).toMatch(/inputs\.tag/);
    expect(job).toMatch(/\.version\.commit/);
    expect(confere).toBeLessThan(posicao("docker run"));
  });

  it("roda só o baseline passivo, com a imagem fixada por digest, sem formulário e fora do /auth/v1", () => {
    expect(job).toMatch(/ZAP_IMAGEM: ghcr\.io\/zaproxy\/zaproxy@sha256:[0-9a-f]{64}/);
    // Com o Automation Framework, o spider ignora o -config e envia formulários (POST /entrar).
    expect(job).toMatch(/zap-baseline\.py --autooff/);
    expect(job).not.toMatch(/zap-full-scan|zap-api-scan|-a\b/);
    expect(job).toMatch(/spider\.postform=false/);
    expect(job).toMatch(/spider\.processform=false/);
    expect(job).toMatch(/globalexcludeurl[^\n]*auth\/v1/);
    expect(job).toMatch(/ -s /);
  });

  it("tira o endereço do staging do relatório antes de subir o artefato, e confere", () => {
    const limpa = posicao("staging.invalid");
    expect(job).toMatch(/grep -[a-zA-Z]*F[a-zA-Z]* "\$host"/);
    expect(limpa).toBeLessThan(posicao("actions/upload-artifact@"));
    expect(job).toMatch(/steps\.limpa\.outcome == 'success'/);
  });

  it("reprova pelo avaliador com a lista de exceções do mesmo commit", () => {
    expect(job).toMatch(/scripts\/zap-avalia\.sh/);
    expect(job).toMatch(/security\/zap-excecoes\.tsv/);
    expect(posicao("zap-avalia.sh\" ")).toBeGreaterThan(posicao("actions/upload-artifact@"));
  });
});
