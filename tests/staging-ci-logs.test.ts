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

// Revisão do #458: variações que o primeiro filtro deixava passar. Cada linha tem um valor falso que tem de sumir.
describe("filtra-log.sh pega as variações", () => {
  const v = (nome: string) => `falso${nome}`.padEnd(16, "7");
  const uuid = ["4f9a2b7c", "1111", "2222", "3333", "444455556666"].join("-");
  it.each([
    ["chave em maiúsculas", `GET /auth/v1/verify?${"TOKEN"}=${v("maius")}&type=magiclink`, v("maius")],
    ["URL-encoded", `redirect=%2Fentrar%3F${"token_hash"}%3D${v("encod")}%26type%3Dmagiclink`, v("encod")],
    ["&amp; no HTML", `href="/auth/v1/verify?type=magiclink&amp;${"token"}=${v("amp")}&amp;x=1"`, v("amp")],
    ["e-mail com %40", "to=pessoa.teste%40exemplo.invalid&x=1", "pessoa.teste"],
    ["chave JSON com maiúscula", `{"${"Token"}":"${v("jsonmai")}"}`, v("jsonmai")],
    ["BEARER em maiúsculas", `authorization: ${"BEARER"} ${v("bearer")}`, v("bearer")],
    ["chave no início da linha", `${"token"}=${v("inicio")}`, v("inicio")],
    ["corpo de formulário", `email=x&${"refresh_token"}=${v("form")}&grant_type=refresh_token`, v("form")],
    ["code com cara de credencial", `GET /auth/callback?${"code"}=${uuid}`, uuid],
    ["apikey com aspas simples", `'${"apikey"}=${v("aspas")}'`, v("aspas")],
    ["JSON escapado dentro de string", `"body":"{\\"${"token_hash"}\\":\\"${v("escap")}\\"}"`, v("escap")],
    ["JSON com aspas simples", `{'${"token"}': '${v("simples")}'}`, v("simples")],
    ["Authorization Basic", `Authorization: ${"Basic"} ${v("basic")}=`, v("basic")],
    ["token de depuração do Kong", `[notice] init(): [request-debug] token for request debugging: ${uuid}`, uuid],
    ["dupla codificação", `next=%252Fentrar%253F${"token"}%253D${v("dupla")}%2526x%253D1`, v("dupla")],
    ["e-mail com %2540", "to=pessoa.dupla%2540exemplo.invalid", "pessoa.dupla"],
  ])("tira: %s", (_nome, linha, segredo) => {
    const limpo = filtra(linha);
    expect(limpo).not.toContain(segredo);
    expect(limpo.trim()).not.toBe("");
  });

  it.each([
    ["error_code na query", "/entrar?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid"],
    ["code de erro na query", "/entrar?code=otp_expired"],
    ["a palavra basic num texto comum", "using basic configuration for smtp"],
    ["code de erro em JSON", '{"code":"otp_expired","msg":"Email link is invalid or has expired"}'],
    ["code numérico em JSON", '{"code":400,"error_code":"validation_failed"}'],
  ])("mantém o código de erro do GoTrue: %s", (_nome, linha) => {
    expect(filtra(linha).trim()).toBe(linha);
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

  // #457: o "container c42stg-kong-1 is unhealthy" não dizia por quê. A saída do healthcheck diz.
  it("mostra a saída do healthcheck de quem não está saudável, pelo filtro", () => {
    expect(mostra).toMatch(/State\.Health\.Log/);
    expect(mostra).toMatch(/--- saúde[^\n]*---/);
    const saude = mostra.slice(mostra.indexOf("--- saúde"));
    expect(saude.slice(0, saude.indexOf("echo \"---", 10))).toMatch(/\| *filtra/);
    // Container saudável não imprime nada: nem linha em branco (visto no CI do #504).
    expect(saude.slice(0, saude.indexOf("echo \"---", 10))).toMatch(/sed '\/\^\[\[:space:\]\]\*\$\/d'/);
  });

  // Revisão do #504: cortar antes de filtrar pode deixar meio JWT sem o ponto, que o filtro não reconhece.
  it("na saúde, filtra antes de cortar: o corte nunca deixa meio token sem máscara", () => {
    const saude = mostra.slice(mostra.indexOf("--- saúde"), mostra.indexOf("echo \"---", mostra.indexOf("--- saúde") + 10));
    expect(saude).toMatch(/\| *filtra *\| *cut -c1-300/);
    expect(saude).not.toMatch(/cut -c1-300 *\| *filtra/);
    const jwt = ["eyJ" + "falsocab".padEnd(40, "0"), "eyJ" + "falsocorpo".padEnd(40, "0"), "falsoassin".padEnd(20, "0")].join(".");
    const prefixo = `${"x".repeat(280)} Authorization `;
    const linha = `${prefixo}${jwt}`;
    const sobra = jwt.slice(0, 300 - prefixo.length); // o que o corte deixa do JWT: "eyJfa", sem ponto
    const corta = (ordem: string) =>
      execFileSync("bash", ["-c", ordem], { input: `${linha}\n`, encoding: "utf8" });
    // Cortar primeiro: sobra "eyJfa..." sem ponto, que passa pelo filtro.
    expect(corta("cut -c1-300 | bash scripts/staging-ci/filtra-log.sh")).toContain(sobra);
    // Filtrar primeiro: o JWT inteiro vira ***jwt antes do corte.
    const certo = corta("bash scripts/staging-ci/filtra-log.sh | cut -c1-300");
    expect(certo).not.toContain(sobra);
    expect(certo).toContain(`${prefixo}***`);
  });

  it("banco e rest também passam pelo filtro", () => {
    expect(mostra).toMatch(/docker logs[^\n]*\$DB[^\n]*\| *filtra/);
    expect(mostra).toMatch(/docker logs[^\n]*rest-1[^\n]*\| *filtra/);
  });

  // Falha em qualquer etapa (Mailpit, migrations, proxy, contas...) despeja os logs uma vez, antes da limpeza.
  it("falha em qualquer etapa despeja os logs uma vez, sem retry", () => {
    expect(mostra).toMatch(/: > "\$LOGS_MOSTRADOS"/);
    const depois = script.slice(script.indexOf("( set -e; monta_e_testa )"));
    expect(depois).toMatch(/if \[ "\$rc" != 0 \] && \[ ! -e "\$LOGS_MOSTRADOS" \]; then[^\n]*\n[^\n]*mostra_logs/);
    expect(depois.indexOf("mostra_logs")).toBeLessThan(depois.indexOf("exit \"$rc\""));
    expect(script).not.toMatch(/monta_e_testa[^\n]*\|\|[^\n]*monta_e_testa/);
  });

  it("a subida do Supabase mostra os logs quando falha", () => {
    expect(script).toMatch(/sb up -d --wait --wait-timeout 300 db auth rest kong \|\| \{[^}]*mostra_logs; return 1; \}/);
  });
});

// #457: o download das imagens já caiu por timeout no registro. Só o download se repete; subida e testes, nunca.
describe("scripts/staging-ci.sh repete só o download de imagem", () => {
  const script = readFileSync("scripts/staging-ci.sh", "utf8");
  const inicio = script.indexOf("baixa() {");
  const funcao = script.slice(inicio, script.indexOf("\n}\n", inicio) + 3);
  // O comando falso falha nas primeiras `falhas` chamadas; `sleep` vira nada para o teste não esperar.
  const roda = (falhas: number) =>
    execFileSync(
      "bash",
      ["-c", `set -euo pipefail; sleep() { :; }; n=0; pull() { n=$((n+1)); [ $n -gt ${falhas} ]; }\n${funcao}\nif baixa pull; then echo ok $n; else echo falhou $n; fi`],
      { encoding: "utf8" },
    );

  it("passa quando o registro volta antes da terceira tentativa", () => {
    expect(roda(2)).toContain("ok 3");
  });

  it("desiste na terceira falha", () => {
    expect(roda(3)).toContain("falhou 3");
  });

  it("baixa as imagens antes da subida e não repete a subida nem o Playwright", () => {
    expect(script.indexOf("baixa sb pull")).toBeGreaterThan(-1);
    expect(script.indexOf("baixa sb pull")).toBeLessThan(script.indexOf("sb up -d --wait"));
    expect(script).not.toMatch(/baixa [^\n]*(sb up|playwright|docker run)/);
  });
});
