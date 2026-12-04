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

function check(url: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile("bash", ["scripts/check-headers.sh", url], (err, stdout, stderr) =>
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
