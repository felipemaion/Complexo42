// A carga (#75) não pode bater onde não deve, e os limites têm de ser os SLOs de docs/TESTES.md §5.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOINDEX } from "../src/server/test-environment";
import { alvoPermitido, ehAmbienteDeTestes, nomeDoCenario, type Permissao } from "./load/alvo";
import { CENARIOS, type Nome, novosNecessarios, telefone } from "./load/cenarios";
import { apagaContas } from "./load/contas";

describe("alvo da carga", () => {
  it.each(["http://127.0.0.1:3000", "http://localhost:3000/", "http://host.docker.internal:3000"])("aceita o local %s", (url) => {
    expect(() => alvoPermitido(url)).not.toThrow();
  });

  const staging = { staging: "staging.exemplo.invalid", confirmaStaging: "sim" };

  it("aceita o staging só quando nomeado e confirmado, em https", () => {
    expect(alvoPermitido("https://staging.exemplo.invalid", staging)).toBe("https://staging.exemplo.invalid");
    expect(() => alvoPermitido("https://staging.exemplo.invalid")).toThrow(/recusado/);
    expect(() => alvoPermitido("https://staging.exemplo.invalid", { staging: staging.staging })).toThrow(/recusado/);
    expect(() => alvoPermitido("http://staging.exemplo.invalid", staging)).toThrow(/recusado/);
  });

  it.each([
    "https://exemplo.invalid",
    "https://producao.exemplo.invalid",
    "https://staging.exemplo.invalid.atacante.invalid",
    "http://localhost.atacante.invalid",
  ])("recusa %s mesmo com o staging liberado", (url) => {
    expect(() => alvoPermitido(url, staging)).toThrow(/recusado/);
  });

  it.each([undefined, "", "127.0.0.1:3000", "http://127.0.0.1@producao.invalid", "http://127.0.0.1:3000/x"])("recusa o alvo malformado %s", (url) => {
    expect(() => alvoPermitido(url)).toThrow();
  });

  // No servidor, `preparar` e `limpar` falam com o Kong pela rede interna: de fora o /auth/v1/admin é 404. A
  // produção usa o mesmo nome, então só o ambiente de testes (AMBIENTE_DE_TESTES=1) passa.
  const noServidor = { confirmaStaging: "sim", ambienteDeTestes: "1" };

  it("aceita o Kong interno só no ambiente de testes e confirmado", () => {
    expect(alvoPermitido("http://kong:8000", noServidor)).toBe("http://kong:8000");
  });

  it.each<[string, string, Permissao]>([
    ["sem permissão nenhuma", "http://kong:8000", {}],
    ["na produção, sem AMBIENTE_DE_TESTES", "http://kong:8000", { confirmaStaging: "sim" }],
    ["com AMBIENTE_DE_TESTES vazio", "http://kong:8000", { ...noServidor, ambienteDeTestes: "" }],
    ["com AMBIENTE_DE_TESTES=0", "http://kong:8000", { ...noServidor, ambienteDeTestes: "0" }],
    ["sem a confirmação", "http://kong:8000", { ambienteDeTestes: "1" }],
    ["em outra porta", "http://kong:8001", noServidor],
    ["sem porta", "http://kong", noServidor],
    ["em outro host interno", "http://rest:8000", noServidor],
  ])("recusa o Kong interno %s", (_caso, url, permissao) => {
    expect(() => alvoPermitido(url, permissao)).toThrow(/recusado/);
  });
});

describe("cenários", () => {
  it("os limites são os SLOs da tabela do docs/TESTES.md", () => {
    const doc = readFileSync("docs/TESTES.md", "utf8");
    expect(doc).toContain("p95 < 500 ms, erros < 1%");
    expect(doc).toContain("p95 < 1,5 s, erros < 2%");
    expect(CENARIOS.esperado.thresholds.http_req_duration![0]).toBe("p(95)<500");
    expect(CENARIOS.esperado.thresholds.http_req_failed![0]).toBe("rate<0.01");
    expect(CENARIOS.pico.thresholds.http_req_duration![0]).toBe("p(95)<1500");
    expect(CENARIOS.pico.thresholds.http_req_failed![0]).toBe("rate<0.02");
  });

  // O staging é a demo e o servidor é dividido: a carga para sozinha, sem ninguém olhando a tela.
  it.each(Object.keys(CENARIOS) as Nome[])("%s aborta sozinho no limite de erro ou de p95", (nome) => {
    const aborta = (limite: string) => ({ threshold: limite, abortOnFail: true, delayAbortEval: "30s" });
    const { thresholds } = CENARIOS[nome];
    expect(thresholds.http_req_failed).toContainEqual(aborta("rate<0.05"));
    expect(thresholds.http_req_duration).toContainEqual(aborta("p(95)<5000"));
    // Página que desvia para /entrar responde 200: só o check a conta como erro.
    expect(thresholds.checks).toContainEqual(aborta("rate>0.95"));
  });

  it.each(Object.keys(CENARIOS) as Nome[])("os fluxos de %s existem no script do k6", (nome) => {
    const script = readFileSync("tests/load/k6/carga.ts", "utf8");
    for (const { exec } of Object.values(CENARIOS[nome].scenarios)) expect(script).toContain(`export function ${exec}(`);
  });
});

describe("travas fora do local", () => {
  const fora = "https://staging.exemplo.invalid";
  const local = "http://127.0.0.1:3000";

  it("no local, sem CENARIO vale o esperado, e todos rodam", () => {
    expect(nomeDoCenario(undefined, local)).toBe("esperado");
    for (const nome of Object.keys(CENARIOS)) expect(nomeDoCenario(nome, local)).toBe(nome);
  });

  it("fora do local exige o nome do cenário", () => {
    expect(() => nomeDoCenario(undefined, fora)).toThrow(/CENARIO/);
    expect(() => nomeDoCenario("", fora)).toThrow(/CENARIO/);
    expect(nomeDoCenario("esperado", fora)).toBe("esperado");
  });

  it.each(["alem", "soak"])("fora do local recusa o %s", (nome) => {
    expect(() => nomeDoCenario(nome, fora)).toThrow(/só no local/);
  });

  it("só o ambiente de testes manda noindex na tela de entrada", () => {
    expect(ehAmbienteDeTestes(200, { "X-Robots-Tag": NOINDEX })).toBe(true);
    expect(ehAmbienteDeTestes(200, {})).toBe(false);
    expect(ehAmbienteDeTestes(200, { "X-Robots-Tag": "all" })).toBe(false);
    expect(ehAmbienteDeTestes(302, { "X-Robots-Tag": NOINDEX })).toBe(false);
  });

  it("o script do k6 aplica as duas travas antes da carga", () => {
    const script = readFileSync("tests/load/k6/carga.ts", "utf8");
    expect(script).toContain("nomeDoCenario(__ENV.CENARIO, ALVO)");
    expect(script).toMatch(/export function setup\(\)[\s\S]*?ehAmbienteDeTestes\(/);
  });
});

describe("contas do cadastro", () => {
  it("diz quantas contas novas cada cenário gasta", () => {
    expect(novosNecessarios(CENARIOS.fumaca)).toBe(1);
    expect(novosNecessarios(CENARIOS.pico)).toBe(900);
    expect(novosNecessarios(CENARIOS.esperado)).toBe(0);
  });

  it("o WhatsApp fica na faixa fictícia do projeto", () => {
    for (const i of [0, 1, 899]) expect(telefone(i)).toMatch(/^\+5511900\d{6}$/);
  });
});

describe("limpar", () => {
  const contas = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const erro = (texto: string) => new Error(`DELETE /auth/v1/admin/users/x: ${texto}`);

  it("regrava o que falta e para no erro, para retomar depois", async () => {
    const gravado: string[][] = [];
    const apaga = async (id: string) => {
      if (id === "b") throw erro("500 falhou");
    };
    await expect(apagaContas(contas, apaga, (r) => gravado.push(r.map((c) => c.id)))).rejects.toThrow("500");
    expect(gravado).toEqual([["b", "c"]]);
  });

  it("segue adiante da conta que já não existe", async () => {
    let restam = contas;
    const apaga = async (id: string) => {
      if (id === "a") throw erro('404 {"error_code":"user_not_found"}');
    };
    await apagaContas(contas, apaga, (r) => (restam = r));
    expect(restam).toEqual([]);
  });

  it("não toma por apagada a resposta 404 de um endereço errado", async () => {
    const apaga = async () => {
      throw erro('404 {"message":"Not Found"}');
    };
    await expect(apagaContas(contas, apaga, () => {})).rejects.toThrow("404");
  });
});
