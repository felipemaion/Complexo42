// #157: o ZAP baseline roda contra o staging depois de cada deploy, e scripts/zap-avalia.sh decide o resultado:
// falha com alerta médio ou alto que não esteja na lista de exceções justificadas (security/zap-excecoes.tsv).
// A saída vai para o log público do Actions: só id, risco, nome e contagem, nunca URL de instância.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

type Instancia = { uri: string; evidence?: string };
type Alerta = { pluginid: string; alertRef?: string; alert: string; riskcode: string; count?: string; instances?: Instancia[] };
const urlInstancia = "https://alvo.exemplo.invalid/caminho-secreto";

function avalia(alertas: Alerta[], excecoes: string): { codigo: number; saida: string; resumo: string } {
  const dir = mkdtempSync(join(tmpdir(), "zap-"));
  const resumo = join(dir, "resumo.md");
  writeFileSync(resumo, "");
  const relatorio = {
    site: [
      {
        "@name": "https://alvo.exemplo.invalid",
        alerts: alertas.map((a) => ({
          ...a,
          riskdesc: `${["Informational", "Low", "Medium", "High"][Number(a.riskcode)]} (Medium)`,
          count: a.count ?? String((a.instances ?? [1]).length),
          instances: (a.instances ?? [{ uri: urlInstancia }]).map((i) => ({ method: "GET", evidence: "", ...i })),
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
      env: { ...process.env, GITHUB_STEP_SUMMARY: resumo },
    });
    return { codigo: 0, saida, resumo: readFileSync(resumo, "utf8") };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { codigo: err.status, saida: err.stdout + err.stderr, resumo: readFileSync(resumo, "utf8") };
  }
}

const semExcecoes = "# id\tpadrão\tjustificativa\n";

describe("scripts/zap-avalia.sh", () => {
  // #52: sem jq, os testes falhavam com 127 e mensagens confusas. Pré-requisito em docs/ONBOARDING.md.
  beforeAll(() => {
    try {
      execFileSync("jq", ["--version"], { stdio: "ignore" });
    } catch {
      throw new Error("jq ausente: o scripts/zap-avalia.sh precisa dele (apt install jq, brew install jq; ver docs/ONBOARDING.md)");
    }
  });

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
    expect(avalia([alerta], "10055-6\t*\testilos inline do Next; o script-src segue com nonce\n").codigo).toBe(0);
    expect(avalia([alerta], "10055\t*\ttoda a regra de CSP, justificada\n").codigo).toBe(0);
    expect(avalia([alerta], "10055-1\t*\toutro sub-alerta\n").codigo).toBe(1);
  });

  it("recusa exceção sem justificativa", () => {
    for (const linha of ["10055-6\t*\t\n", "10055-6\t*\n", "10055-6\n"]) {
      const r = avalia([{ pluginid: "10055", alertRef: "10055-6", alert: "CSP", riskcode: "2" }], linha);
      expect(r.codigo, JSON.stringify(linha)).toBe(2);
      expect(r.saida).toMatch(/sem justificativa|sem padrão/);
    }
  });

  // Revisão do #463: a exceção por pluginid não pode cobrir uma instância nova da mesma regra.
  describe("exceção com padrão de evidência ou URL", () => {
    const sri = (instances: Instancia[], count?: string): Alerta => ({
      pluginid: "90003", alert: "Sub Resource Integrity Attribute Missing", riskcode: "2", instances, count,
    });
    const turnstile = { uri: urlInstancia, evidence: '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js">' };
    const outro = { uri: urlInstancia, evidence: '<script src="https://cdn.terceiro.invalid/lib.js">' };
    const excecao = "90003\tchallenges\\.cloudflare\\.com/turnstile/\tsó o Turnstile, que a Cloudflare não versiona\n";

    it("cobre a instância que casa", () => {
      expect(avalia([sri([turnstile, turnstile])], excecao).codigo).toBe(0);
    });

    it("reprova a instância que não casa e diz quantas ficaram de fora", () => {
      const r = avalia([sri([turnstile, outro])], excecao);
      expect(r.codigo).toBe(1);
      expect(r.saida).toMatch(/REPROVA: 90003 Medium Sub Resource Integrity Attribute Missing \(1 de 2/);
      expect(r.saida).not.toContain("cdn.terceiro");
    });

    it("casa também pela URL da instância", () => {
      const r = avalia([{ pluginid: "10202", alert: "Absence of Anti-CSRF Tokens", riskcode: "2", instances: [{ uri: "https://alvo.exemplo.invalid/entrar?next=%2F" }] }],
        "10202\t^https?://[^/]+/entrar([?#]|$)\tServer Actions do /entrar\n");
      expect(r.codigo).toBe(0);
    });

    it("conta como fora da exceção as instâncias que o relatório não listou", () => {
      expect(avalia([sri([turnstile], "3")], excecao).codigo).toBe(1);
    });

    // Revisão do #463: padrão que casa com tudo vira "aceita tudo" sem ninguém notar.
    it("recusa padrão que casa com a string vazia ou com uma string qualquer", () => {
      for (const padrao of [".*", "turnstile|", "x?", "(?:)", "^", ".+", ".", "[\\s\\S]+"]) {
        const r = avalia([sri([outro])], `90003\t${padrao}\tjustificativa longa o bastante\n`);
        expect(r.codigo, padrao).toBe(2);
        expect(r.saida, padrao).toMatch(/padrão amplo demais/);
      }
    });

    // Sentinelas realistas: uma URL e um <script> quaisquer. Padrão que case com elas cobriria instância nova.
    it("recusa padrão que casa com uma URL ou um script quaisquer", () => {
      for (const padrao of [":", "/", "https?", "script", "\\.js", "invalid", "src="]) {
        const r = avalia([sri([outro])], `90003\t${padrao}\tjustificativa longa o bastante\n`);
        expect(r.codigo, padrao).toBe(2);
        expect(r.saida, padrao).toMatch(/padrão amplo demais/);
      }
    });

    it("as exceções atuais de security/zap-excecoes.tsv continuam aceitas", () => {
      const lista = readFileSync("security/zap-excecoes.tsv", "utf8");
      const r = avalia([{ pluginid: "10049", alert: "Non-Storable Content", riskcode: "0" }], lista);
      expect(r.codigo, r.saida).toBe(0);
    });

    it("aceita o * explícito e os padrões restritos da lista", () => {
      expect(avalia([sri([outro])], "90003\t*\tjustificativa longa o bastante\n").codigo).toBe(0);
      expect(avalia([sri([turnstile])], excecao).codigo).toBe(0);
    });

    it("recusa padrão que não é expressão regular válida", () => {
      expect(avalia([sri([turnstile])], "90003\t(turnstile\tjustificativa longa o bastante\n").codigo).toBe(2);
    });
  });

  it("escreve no step summary só id, risco, nome e contagem", () => {
    const r = avalia([{ pluginid: "10038", alert: "CSP Header Not Set", riskcode: "2", count: "3",
      instances: [{ uri: urlInstancia, evidence: "x" }, { uri: urlInstancia }, { uri: urlInstancia }] }], semExcecoes);
    expect(r.resumo).toMatch(/\| 10038 \| Medium \| CSP Header Not Set \| 3 \| reprova/);
    expect(r.resumo).not.toContain("alvo.exemplo.invalid");
  });

  it("nunca imprime a URL das instâncias nem o alvo", () => {
    const r = avalia([{ pluginid: "10038", alert: "CSP Header Not Set", riskcode: "2" }], semExcecoes);
    expect(r.saida).not.toContain("alvo.exemplo.invalid");
    expect(r.saida).not.toContain("caminho-secreto");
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
  it("COEP fica de fora com justificativa (Turnstile)", () => {
    const linha = readFileSync("security/zap-excecoes.tsv", "utf8").split("\n").find((l) => l.startsWith("90004-2\t"));
    expect(linha).toMatch(/Turnstile/);
  });

  it("sem a exceção do form-action, fechada pela #465", () => {
    expect(readFileSync("security/zap-excecoes.tsv", "utf8")).not.toMatch(/^10055-13\t/m);
  });

  it("a exceção do SRI vale só para o Turnstile", () => {
    const linha = readFileSync("security/zap-excecoes.tsv", "utf8").split("\n").find((l) => l.startsWith("90003\t"));
    expect(linha?.split("\t")[1]).toContain("turnstile");
  });

  it("toda exceção tem id e justificativa", () => {
    for (const linha of readFileSync("security/zap-excecoes.tsv", "utf8").split("\n")) {
      if (!linha.trim() || linha.startsWith("#")) continue;
      const [id, padrao, justificativa] = linha.split("\t");
      expect(id).toMatch(/^\d+(-\d+)?$/);
      expect(padrao?.length ?? 0).toBeGreaterThan(0);
      expect(justificativa?.trim().length ?? 0).toBeGreaterThan(20);
    }
  });
});
