// E-mails e telefones fictícios dos E2E: derivados do relógio, eles se repetem entre workers, projetos e tentativas no
// mesmo milissegundo, e o Auth (ou o índice único do WhatsApp) recusa o segundo. Tudo sai de `e2e/unique-email.ts`.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { volumePhone } from "../scripts/volume-seed.mjs";
import { hasAllWords } from "../src/lib/text-search";
import { exampleEmail, testEmailDomain, uniqueDigits, uniqueEmail, uniqueLetters, uniquePhone } from "../e2e/unique-email";

describe("helper dos E2E", () => {
  it("o domínio é um só e reservado (RFC 2606)", () => {
    expect(testEmailDomain).toMatch(/\.invalid$|^example\.com$/);
    expect(exampleEmail("pessoa")).toBe(`pessoa@${testEmailDomain}`);
  });

  it("uniqueEmail mantém o prefixo e não se repete", () => {
    expect(uniqueEmail("a11y")).toMatch(new RegExp(`^a11y\\.[0-9a-f]{8}@${testEmailDomain.replaceAll(".", "\\.")}$`));
    expect(new Set(Array.from({ length: 1000 }, () => uniqueEmail("x"))).size).toBe(1000);
  });

  it("uniqueDigits tem o tamanho pedido, zeros à esquerda inclusive", () => {
    for (let n = 0; n < 200; n++) expect(uniqueDigits(6)).toMatch(/^\d{6}$/);
  });

  it("uniqueLetters só tem letras: uma busca por número não casa com o carimbo", () => {
    for (let n = 0; n < 200; n++) expect(uniqueLetters(10)).toMatch(/^[a-z]{10}$/);
    // A hora da falha no CI (24/12, 09:38 UTC) contém "05": a missão 23 aparecia na busca pela 05.
    const found = (stamp: string) => hasAllWords(`Mutirão 23 Equipe das páginas ${stamp}`, `mutirao 05 ${stamp}`);
    expect(found("1798105080000")).toBe(true);
    expect(found(uniqueLetters(10))).toBe(false);
  });

  // Faixas da família reservada (docs/MODELO_DADOS.md): seed pequeno 000001-000050, staging 000051-000072, seed em
  // volume 100001-600000. O `whatsapp_hmac` é único: os E2E precisam de uma faixa que não toque nenhuma delas.
  it("uniquePhone fica na faixa dos E2E (+5511900700000 a +5511900999999), fora das dos seeds", () => {
    for (let n = 0; n < 2000; n++) expect(uniquePhone()).toMatch(/^11 900[789]\d{5}$/);
    expect(volumePhone(500_000)).toBe("+5511900600000");
  });
});

/** O que não pode aparecer em nenhum arquivo de `e2e/` fora do helper. */
const forbidden: readonly [string, RegExp][] = [
  ["e-mail montado à mão num template", /\$\{[^}]+\}[\w.-]*@[\w-]+\.[a-z]+/],
  ["e-mail montado por concatenação", /\+\s*["'`]@[\w-]+\.[a-z]+/],
  ["domínio de e-mail fora do helper", /@(exemplo|example|e\*\*\*)\.[a-z]+/],
  // Os dois abaixo pegam a montagem em linhas separadas: o número numa variável e o DDD no preenchimento.
  ["DDD seguido de um número montado fora do helper", /["'`]\(?\d{2}\)? \$\{/],
  ["dígitos tirados do relógio", /Date\.now\(\)[^;\n]*\.(slice|substring|substr|padStart)\(/],
  ["telefone montado à mão", /\b\d{2} 9\d{0,4}\$\{|\+55\d{2}9\d{0,4}\$\{/],
];

/** As únicas exceções: as consultas às contas dos dois seeds, cujos endereços são dos scripts dos seeds. */
const seedAccounts = ["'vol-%@", "'perfil-ficticio-%@"];

describe("guarda dos E2E", () => {
  const files = readdirSync("e2e").filter((file) => file.endsWith(".ts") && file !== "unique-email.ts");

  it.each(forbidden)("nenhum arquivo tem %s", (_, pattern) => {
    const offenders = files.flatMap((file) =>
      readFileSync(`e2e/${file}`, "utf8")
        .split("\n")
        .flatMap((line, n) => (pattern.test(line) && !seedAccounts.some((account) => line.includes(account)) ? [`${file}:${n + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
