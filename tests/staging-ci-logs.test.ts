// #457: na falha, o staging de mentira despeja logs do Kong, do auth e do Mailpit para dizer a causa. Os logs
// do Actions são públicos: nenhuma linha pode levar link mágico, token, código de troca, JWT ou e-mail completo.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const filtra = (texto: string) =>
  execFileSync("bash", ["scripts/staging-ci/filtra-log.sh"], { input: texto, encoding: "utf8" });

describe("scripts/staging-ci/filtra-log.sh", () => {
  // Valores falsos montados em tempo de execução: no código-fonte nenhum deles tem forma de chave, para o
  // gitleaks não acusar este arquivo (#452). No texto montado, têm a forma que o filtro precisa pegar.
  const falso = (nome: string) => `falso${nome}`.padEnd(16, "0");
  const jwt = ["eyJ" + falso("cab"), "eyJ" + falso("corpo"), falso("assin")].join(".");
  const valores = {
    token: falso("token"),
    hash: falso("hash"),
    code: falso("code"),
    refresh: falso("refresh"),
    json: falso("json"),
    confirma: falso("confirma"),
    otp: "123456",
  };
  const par = (chave: string, valor: string) => `${chave}=${valor}`;
  const json = (chave: string, valor: string) => `"${chave}":"${valor}"`;
  const sujo = [
    `172.18.0.5 - - "GET /auth/v1/verify?${par("token", valores.token)}&type=magiclink&redirect_to=http://x HTTP/1.1" 303`,
    `"GET /auth/v1/verify?type=magiclink&${par("token_hash", valores.hash)} HTTP/1.1" 303`,
    `"GET /auth/callback?${par("code", valores.code)} HTTP/1.1" 302`,
    '{"level":"error","msg":"smtp: dial tcp mailpit:1025: connection refused","user_email":"pessoa.teste@exemplo.invalid"}',
    `{${json("access_token", jwt)},${json("refresh_token", valores.refresh)}}`,
    ["Authorization:", "Bearer", jwt].join(" "),
    `{${json("token_hash", valores.json)},${json("confirmation_token", valores.confirma)},${json("otp", valores.otp)}}`,
  ].join("\n");
  const limpo = filtra(sujo);

  it.each([
    ["token na query", valores.token],
    ["token_hash", valores.hash],
    ["code do callback", valores.code],
    ["JWT", jwt.split(".")[0]!],
    ["refresh token", valores.refresh],
    ["token em JSON", valores.json],
    ["confirmation_token", valores.confirma],
    ["otp", valores.otp],
    ["e-mail completo", "pessoa.teste@exemplo.invalid"],
  ])("tira %s", (_nome, segredo) => {
    expect(limpo).not.toContain(segredo);
  });

  it("mantém o que diz a causa", () => {
    expect(limpo).toContain("smtp: dial tcp mailpit:1025: connection refused");
    expect(limpo).toContain('"level":"error"');
    expect(limpo).toContain("type=magiclink");
    expect(limpo).toContain("303");
    expect(limpo.split("\n").length).toBe(sujo.split("\n").length);
  });
});

describe("scripts/staging-ci.sh despeja os logs na falha", () => {
  const script = readFileSync("scripts/staging-ci.sh", "utf8");
  const mostra = script.slice(script.indexOf("mostra_logs() {"), script.indexOf("\n}\n", script.indexOf("mostra_logs() {")));

  it("mostra o estado dos containers e o Mailpit só por status e contagem", () => {
    expect(mostra).toMatch(/sb ps/);
    expect(mostra).toMatch(/api\/v1\/messages/);
    expect(mostra).toMatch(/"total":\[0-9\]\*/);
  });

  it("passa app, auth, kong e Mailpit pelo filtro, e do auth só as linhas de erro", () => {
    for (const nome of ["\\$APP", "auth-1", "kong-1", "\\$MAILPIT"]) {
      expect(mostra).toMatch(new RegExp(`docker logs[^\\n]*${nome}[^\\n]*\\| *(grep[^\\n]*\\| *)?filtra`));
    }
    expect(mostra).toMatch(/auth-1[^\n]*grep -iE/);
  });

  it("a subida do Supabase mostra os logs quando falha", () => {
    expect(script).toMatch(/sb up -d --wait --wait-timeout 300 db auth rest kong \|\| \{[^}]*mostra_logs; return 1; \}/);
  });
});
