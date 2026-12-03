// #157: o ZAP baseline roda contra o staging depois de cada deploy, e scripts/zap-avalia.sh decide o resultado:
// falha com alerta médio ou alto que não esteja na lista de exceções justificadas (security/zap-excecoes.tsv).
// A saída vai para o log público do Actions: só id, risco, nome e contagem, nunca URL de instância.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

type Alerta = { pluginid: string; alertRef?: string; alert: string; riskcode: string; count?: string };
const urlInstancia = "https://alvo.exemplo.invalid/caminho-secreto";

function avalia(alertas: Alerta[], excecoes: string): { codigo: number; saida: string } {
  const dir = mkdtempSync(join(tmpdir(), "zap-"));
  const relatorio = {
    site: [
      {
        "@name": "https://alvo.exemplo.invalid",
        alerts: alertas.map((a) => ({
          ...a,
          riskdesc: `${["Informational", "Low", "Medium", "High"][Number(a.riskcode)]} (Medium)`,
          count: a.count ?? "1",
          instances: [{ uri: urlInstancia, method: "GET" }],
        })),
      },
    ],
  };
  writeFileSync(join(dir, "zap.json"), JSON.stringify(relatorio));
  writeFileSync(join(dir, "excecoes.tsv"), excecoes);
  try {
    const saida = execFileSync("bash", ["scripts/zap-avalia.sh", join(dir, "zap.json"), join(dir, "excecoes.tsv")], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { codigo: 0, saida };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { codigo: err.status, saida: err.stdout + err.stderr };
  }
}

const semExcecoes = "# id\tjustificativa\n";

describe("scripts/zap-avalia.sh", () => {
  it("passa só com alertas baixos e informativos", () => {
    const r = avalia(
      [
        { pluginid: "10049", alert: "Non-Storable Content", riskcode: "0" },
        { pluginid: "10096", alert: "Timestamp Disclosure", riskcode: "1" },
      ],
      semExcecoes,
    );
    expect(r.codigo).toBe(0);
  });

  it("falha com alerta médio fora da lista e diz qual", () => {
    const r = avalia([{ pluginid: "10038", alertRef: "10038-1", alert: "CSP Header Not Set", riskcode: "2", count: "3" }], semExcecoes);
    expect(r.codigo).toBe(1);
    expect(r.saida).toMatch(/10038-1.*Medium.*CSP Header Not Set.*3/);
  });

  it("falha com alerta alto", () => {
    expect(avalia([{ pluginid: "40012", alert: "Cross Site Scripting (Reflected)", riskcode: "3" }], semExcecoes).codigo).toBe(1);
  });

  it("aceita o alerta médio que está na lista, pelo alertRef ou pelo pluginid", () => {
    const alerta = { pluginid: "10055", alertRef: "10055-6", alert: "CSP: style-src unsafe-inline", riskcode: "2" };
    expect(avalia([alerta], "10055-6\testilos inline do Next; o script-src segue com nonce\n").codigo).toBe(0);
    expect(avalia([alerta], "10055\ttoda a regra de CSP, justificada\n").codigo).toBe(0);
    expect(avalia([alerta], "10055-1\toutro sub-alerta\n").codigo).toBe(1);
  });

  it("recusa exceção sem justificativa", () => {
    const r = avalia([{ pluginid: "10055", alertRef: "10055-6", alert: "CSP", riskcode: "2" }], "10055-6\t\n");
    expect(r.codigo).toBe(2);
    expect(r.saida).toMatch(/sem justificativa/);
  });

  it("nunca imprime a URL das instâncias nem o alvo", () => {
    const r = avalia([{ pluginid: "10038", alert: "CSP Header Not Set", riskcode: "2" }], semExcecoes);
    expect(r.saida).not.toContain("alvo.exemplo.invalid");
  });

  it("falha se o relatório não existir ou não tiver site", () => {
    const dir = mkdtempSync(join(tmpdir(), "zap-"));
    writeFileSync(join(dir, "zap.json"), "{}");
    writeFileSync(join(dir, "e.tsv"), semExcecoes);
    let codigo = 0;
    try {
      execFileSync("bash", ["scripts/zap-avalia.sh", join(dir, "zap.json"), join(dir, "e.tsv")], { stdio: "pipe" });
    } catch (e) {
      codigo = (e as { status: number }).status;
    }
    expect(codigo).toBe(2);
  });
});

describe("security/zap-excecoes.tsv", () => {
  it("toda exceção tem id e justificativa", () => {
    for (const linha of readFileSync("security/zap-excecoes.tsv", "utf8").split("\n")) {
      if (!linha.trim() || linha.startsWith("#")) continue;
      const [id, justificativa] = linha.split("\t");
      expect(id).toMatch(/^\d+(-\d+)?$/);
      expect(justificativa?.trim().length ?? 0).toBeGreaterThan(20);
    }
  });
});
