// A carga (#75) não pode bater onde não deve, e os limites têm de ser os SLOs de docs/TESTES.md §5.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alvoPermitido } from "./load/alvo";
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
});

describe("cenários", () => {
  it("os limites são os SLOs da tabela do docs/TESTES.md", () => {
    const doc = readFileSync("docs/TESTES.md", "utf8");
    expect(doc).toContain("p95 < 500 ms, erros < 1%");
    expect(doc).toContain("p95 < 1,5 s, erros < 2%");
    expect(CENARIOS.esperado.thresholds.http_req_duration).toEqual(["p(95)<500"]);
    expect(CENARIOS.esperado.thresholds.http_req_failed).toEqual(["rate<0.01"]);
    expect(CENARIOS.pico.thresholds.http_req_duration).toEqual(["p(95)<1500"]);
    expect(CENARIOS.pico.thresholds.http_req_failed).toEqual(["rate<0.02"]);
  });

  it("o além da margem para sozinho no primeiro limite", () => {
    for (const limite of Object.values(CENARIOS.alem.thresholds)) expect(limite[0]).toMatchObject({ abortOnFail: true });
  });

  it.each(Object.keys(CENARIOS) as Nome[])("os fluxos de %s existem no script do k6", (nome) => {
    const script = readFileSync("tests/load/k6/carga.ts", "utf8");
    for (const { exec } of Object.values(CENARIOS[nome].scenarios)) expect(script).toContain(`export function ${exec}(`);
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
