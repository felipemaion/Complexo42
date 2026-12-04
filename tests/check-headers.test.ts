import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type OutgoingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

// scripts/check-headers.sh (#86) contra um servidor de mentira: o que o app e o kong.yml devolvem hoje
// passa; cada defeito que a borda poderia ter reprova com a linha certa.
type Site = {
  page?: OutgoingHttpHeaders;
  cookie?: string | null;
  cors?: string;
  scanStatus?: number;
  authStatus?: number;
  /** HTML de /entrar (#82: a faixa do ambiente de testes). */
  body?: string;
};

let nonceCount = 0;
const goodCsp = () =>
  `default-src 'self'; script-src 'self' 'nonce-n${++nonceCount}' 'strict-dynamic' https://challenges.cloudflare.com; ` +
  "style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com; object-src 'none'; " +
  "base-uri 'self'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com";
const goodPage = (): OutgoingHttpHeaders => ({
  "content-security-policy": goodCsp(),
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
});
const defined = (headers: OutgoingHttpHeaders) => Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined));

let server: Server | undefined;
afterEach(() => server?.close());

async function serve(site: Site): Promise<string> {
  server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path === "/entrar") {
      // A CSP muda a cada requisição (nonce), a não ser que o caso a fixe.
      res.writeHead(200, defined(site.page ?? goodPage()));
      res.end(site.body ?? "<html><body><main>entrar</main></body></html>");
      return;
    } else if (path === "/auth/google") {
      const cookie = site.cookie === undefined ? "sb-pkce=abc; Path=/; HttpOnly; SameSite=Lax" : site.cookie;
      res.writeHead(302, { location: "/auth/v1/authorize", ...(cookie ? { "set-cookie": cookie } : {}) });
    } else if (path === "/auth/v1/settings") {
      res.writeHead(site.authStatus ?? 502, site.cors ? { "access-control-allow-origin": site.cors } : {});
    } else {
      res.writeHead(site.scanStatus ?? 404);
    }
    res.end();
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

function check(url: string, ...ambiente: string[]): Promise<{ code: number; out: string }> {
  const args = ambiente.length > 0 ? ambiente : ["production"];
  return new Promise((resolve) => {
    execFile("bash", ["scripts/check-headers.sh", url, ...args], (err, stdout, stderr) =>
      resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
    );
  });
}

describe("scripts/check-headers.sh", () => {
  it("passa com os cabeçalhos de hoje", async () => {
    const { code, out } = await check(await serve({}));
    expect(out).not.toContain("ERRO");
    expect(out).toContain("nonce novo a cada requisição");
    expect(code).toBe(0);
  });

  it.each<[string, () => Site, RegExp]>([
    ["CSP só em Report-Only", () => ({ page: { ...goodPage(), "content-security-policy": undefined, "content-security-policy-report-only": goodCsp() } }), /Report-Only/],
    ["CSP sem object-src", () => ({ page: { ...goodPage(), "content-security-policy": "default-src 'self'; script-src 'nonce-x'" } }), /CSP sem object-src 'none'/],
    ["CSP com unsafe-eval", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace("'strict-dynamic'", "'strict-dynamic' 'unsafe-eval'") } }), /unsafe-eval/],
    ["nonce fixo", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace(/nonce-n\d+/, "nonce-fixo") } }), /nonce se repete/],
    ["sem Permissions-Policy", () => ({ page: { ...goodPage(), "permissions-policy": undefined } }), /Permissions-Policy sem camera/],
    ["X-Frame-Options trocado", () => ({ page: { ...goodPage(), "x-frame-options": "SAMEORIGIN" } }), /x-frame-options é 'SAMEORIGIN'/],
    // #465: form-action exatamente na cadeia do login com Google, e CORP same-origin.
    ["CSP sem form-action", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace(/; form-action [^;]*/, "") } }), /form-action é ''/],
    // #70: frame-src exatamente o Turnstile e a lista fechada das prévias.
    ["CSP sem frame-src", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace(/; frame-src [^;]*/, "") } }), /frame-src é ''/],
    ["frame-src largo", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace(/(frame-src [^;]*)/, "$1 https:") } }), /frame-src é '.*https:'/],
    ["frame-src sem a prévia", () => ({ page: { ...goodPage(), "content-security-policy": goodCsp().replace(" https://www.youtube-nocookie.com", "") } }), /frame-src é 'frame-src https:\/\/challenges\.cloudflare\.com'/],
    ["form-action largo", () => ({ page: { ...goodPage(), "content-security-policy": `${goodCsp()} https:` } }), /form-action é '.*https:'/],
    ["sem COOP", () => ({ page: { ...goodPage(), "cross-origin-opener-policy": undefined } }), /cross-origin-opener-policy é ''/],
    ["COOP frouxo", () => ({ page: { ...goodPage(), "cross-origin-opener-policy": "unsafe-none" } }), /cross-origin-opener-policy é 'unsafe-none'/],
    ["sem CORP", () => ({ page: { ...goodPage(), "cross-origin-resource-policy": undefined } }), /cross-origin-resource-policy é ''/],
    ["X-Powered-By", () => ({ page: { ...goodPage(), "x-powered-by": "Next.js" } }), /X-Powered-By presente/],
    ["cookie sem HttpOnly", () => ({ cookie: "sb-pkce=abc; Path=/; SameSite=Lax" }), /cookie sb-pkce sem HttpOnly/],
    ["cookie sem SameSite", () => ({ cookie: "sb-pkce=abc; Path=/; HttpOnly" }), /cookie sb-pkce sem SameSite=Lax/],
    ["Google sem cookie", () => ({ cookie: null }), /não pôs cookie/],
    ["CORS aberto no Auth", () => ({ cors: "*" }), /Access-Control-Allow-Origin: \*/],
    ["varredura achando arquivo", () => ({ scanStatus: 200 }), /\/\.env -> 200/],
    ["rate limit no Auth (CORS não conferido)", () => ({ authStatus: 429 }), /\/auth\/v1 respondeu 429/],
  ])("reprova: %s", async (_name, site, message) => {
    const { code, out } = await check(await serve(site()));
    expect(out).toMatch(message);
    expect(code).toBe(1);
  });

  // O log do Actions é público (#376): o host do ambiente não pode sair em nenhuma linha, nem na do curl.
  it("não imprime o host, passando ou reprovando", async () => {
    for (const site of [{}, { cors: "*" }, { scanStatus: 200 }, { cookie: null }]) {
      const { out } = await check(await serve(site));
      expect(out).not.toContain("127.0.0.1");
      server?.close();
    }
  });

  it("site fora do ar reprova alto e sem o host", async () => {
    const { code, out } = await check("http://127.0.0.1:1");
    expect(out).toMatch(/ERRO: \/entrar não respondeu/);
    expect(out).not.toContain("127.0.0.1");
    expect(code).toBe(1);
  });
});

// #82: o staging leva X-Robots-Tag noindex e a faixa (AMBIENTE_DE_TESTES=1); a produção, nenhum dos dois.
describe("check-headers.sh: X-Robots-Tag e faixa por ambiente", () => {
  const FAIXA = '<html><body><aside aria-label="Aviso do ambiente" data-ambiente="testes">AMBIENTE DE TESTES</aside></body></html>';
  // Getter: cada requisição recebe uma CSP com nonce novo, como no servidor de verdade.
  const site = (robots: string | string[] | undefined, body?: string) => (): Site => ({
    get page() {
      return { ...goodPage(), "x-robots-tag": robots };
    },
    body,
  });

  it("staging com noindex e a faixa passa; produção sem os dois passa", async () => {
    const staging = await check(await serve(site("noindex, nofollow", FAIXA)()), "staging");
    expect(staging.out).not.toContain("ERRO");
    expect(staging.out).toMatch(/ok: .*noindex/);
    expect(staging.out).toMatch(/ok: staging com a faixa/);
    expect(staging.code).toBe(0);
    server?.close();
    const producao = await check(await serve({}), "production");
    expect(producao.out).not.toContain("ERRO");
    expect(producao.out).toMatch(/ok: produção sem a faixa/);
    expect(producao.code).toBe(0);
  });

  it("noindex numa segunda linha do X-Robots-Tag também conta", async () => {
    const staging = await check(await serve(site(["nofollow", "noindex"], FAIXA)()), "staging");
    expect(staging.out).not.toContain("ERRO");
    expect(staging.code).toBe(0);
  });

  it.each<[string, () => Site, string, RegExp]>([
    ["staging sem X-Robots-Tag", site(undefined, FAIXA), "staging", /staging sem X-Robots-Tag noindex/],
    ["staging só com nofollow", site("nofollow", FAIXA), "staging", /staging sem X-Robots-Tag noindex/],
    ["staging sem a faixa", site("noindex"), "staging", /staging sem a faixa/],
    ["staging com a faixa só no texto, sem o atributo", site("noindex", "<aside>AMBIENTE DE TESTES</aside>"), "staging", /staging sem a faixa/],
    ["produção com noindex", site("noindex, nofollow"), "production", /produção com X-Robots-Tag noindex/],
    ["produção com NOINDEX maiúsculo", site("NOINDEX"), "production", /produção com X-Robots-Tag noindex/],
    ["produção com noindex só na segunda linha", site(["nofollow", "noindex"]), "production", /produção com X-Robots-Tag noindex/],
    ["produção com a faixa", site(undefined, FAIXA), "production", /produção com a faixa/],
    // HTML vazio não pode passar como "sem faixa" na produção.
    ["produção com /entrar sem HTML", site(undefined, ""), "production", /não consegui ler o HTML de \/entrar/],
  ])("reprova: %s", async (_nome, s, ambiente, linha) => {
    const { code, out } = await check(await serve(s()), ambiente);
    expect(out).toMatch(linha);
    expect(code).toBe(1);
  });

  it.each([[[]], [["teste"]], [["Staging"]]])("sem ambiente válido (%j) sai 2 sem consultar nada", async (args) => {
    const { code, out } = await new Promise<{ code: number; out: string }>((resolve) =>
      execFile("bash", ["scripts/check-headers.sh", "http://127.0.0.1:9", ...args], (err, stdout, stderr) =>
        resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
      ),
    );
    expect(out).toMatch(/staging\|production/);
    expect(out).not.toContain("não respondeu");
    expect(code).toBe(2);
  });

  it("o deploy e o staging de mentira passam o ambiente", () => {
    expect(readFileSync(".github/workflows/deploy.yml", "utf8")).toContain(
      'bash "$RUNNER_TEMP/check-headers.sh" "$SITE_URL" "$AMBIENTE"',
    );
    expect(readFileSync("scripts/staging-ci.sh", "utf8")).toContain('scripts/check-headers.sh" "$SITE" staging');
  });
});

describe("passo dos cabeçalhos no deploy.yml", () => {
  const passo = readFileSync(".github/workflows/deploy.yml", "utf8").split("- name: Conferir os cabeçalhos")[1] ?? "";

  it("lê o SITE_URL de um secret (mascarado), nunca de vars", () => {
    expect(passo).toContain("SITE_URL: ${{ secrets.SITE_URL }}");
    expect(passo).not.toContain("vars.SITE_URL");
  });

  it("falha alto sem o SITE_URL e mascara origem e host antes de qualquer curl", () => {
    const falta = passo.indexOf('[ -z "$SITE_URL" ]');
    const mascara = passo.indexOf("::add-mask::");
    expect(falta).toBeGreaterThan(-1);
    expect(mascara).toBeGreaterThan(falta);
    expect(passo).toMatch(/::add-mask::\$host/);
    expect(mascara).toBeLessThan(passo.indexOf("curl "));
  });

  // Produção ainda sem domínio (#376): pula com aviso, sem quebrar o deploy; no staging, falta é erro.
  it("sem SITE_URL, avisa e pula em production e falha nos outros ambientes", () => {
    const falta = passo.slice(passo.indexOf('[ -z "$SITE_URL" ]'), passo.indexOf("::add-mask::"));
    expect(falta).toMatch(/production[\s\S]*::warning::[\s\S]*exit 0/);
    expect(falta).toMatch(/::error::falta o secret SITE_URL[\s\S]*exit 1/);
  });
});
