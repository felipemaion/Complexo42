import { describe, expect, it } from "vitest";
import { buildCsp, CSP_HEADER, CSP_REPORT_ONLY_HEADER, cspHeaderName, newNonce } from "./csp";
import { EMBED_ORIGINS } from "@/lib/embed-origins";

// Contrato da CSP (#152): o que o proxy manda em toda página.
const directives = (csp: string) =>
  Object.fromEntries(
    csp.split(";").map((part) => {
      const [name = "", ...values] = part.trim().split(/\s+/);
      return [name, values];
    }),
  ) as Record<string, string[]>;

const base = { nonce: "bm9uY2UtdGVzdGU=", isDev: false, isHttps: true };
const TURNSTILE = "https://challenges.cloudflare.com";

describe("CSP com nonce (#152)", () => {
  it("scripts: só com o nonce da requisição e 'strict-dynamic', nunca 'unsafe-inline' nem eval em produção", () => {
    // Arrange / Act
    const csp = directives(buildCsp(base));

    // Assert
    expect(csp["script-src"]).toEqual(["'self'", "'nonce-bm9uY2UtdGVzdGU='", "'strict-dynamic'", TURNSTILE]);
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
    expect(csp["default-src"]).toEqual(["'self'"]);
  });

  it("eval só em desenvolvimento", () => {
    // Arrange / Act
    const dev = directives(buildCsp({ ...base, isDev: true }));

    // Assert
    expect(dev["script-src"]).toContain("'unsafe-eval'");
  });

  it("fecha o que não é usado: plugins, base, ser embutido em outro site e conexões para fora", () => {
    // Arrange / Act
    const csp = directives(buildCsp(base));

    // Assert
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["base-uri"]).toEqual(["'self'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["connect-src"]).toEqual(["'self'"]);
  });

  // #70: prévia incorporada do portfólio só de domínios em lista fechada (ADR 0007 §5). Instagram e TikTok seguem
  // "a confirmar" e ficam de fora até alguém decidir.
  it("frame-src: o Turnstile e a lista fechada das prévias, nada além", () => {
    expect(EMBED_ORIGINS).toEqual(["https://www.youtube-nocookie.com"]);
    const frames = directives(buildCsp(base))["frame-src"] ?? [];
    expect(frames).toEqual([TURNSTILE, ...EMBED_ORIGINS]);
    for (const origem of frames) expect(origem, origem).toMatch(/^https:\/\/[a-z0-9.-]+$/);
    for (const largo of ["*", "https:", "data:", "blob:", "'self'", "https://www.youtube.com", "https://youtube.com"]) {
      expect(frames, largo).not.toContain(largo);
    }
  });

  it("Turnstile em toda página e só ele como frame: /entrar também abre sem recarregar, com a CSP da página anterior", () => {
    // Arrange: redirect de server action (excluir conta, trocar senha, sessão vencida) leva a /entrar
    // por navegação no cliente; o navegador mantém a CSP do documento em que a pessoa estava.
    // Act
    const csp = directives(buildCsp(base));

    // Assert
    expect(csp["frame-src"]).toContain(TURNSTILE);
    expect(csp["script-src"]).toContain(TURNSTILE);
  });

  // #465: form-action fecha o envio de formulário (e os redirecionamentos dele) à cadeia do login com Google:
  // /auth/google (próprio site) -> <Auth público>/auth/v1/authorize -> accounts.google.com.
  it("form-action só no próprio site e no Google, e no Auth público quando ele é outra origem", () => {
    expect(directives(buildCsp(base))["form-action"]).toEqual(["'self'", "https://accounts.google.com"]);
    expect(directives(buildCsp({ ...base, authOrigin: "http://127.0.0.1:54321" }))["form-action"]).toEqual([
      "'self'",
      "http://127.0.0.1:54321",
      "https://accounts.google.com",
    ]);
  });

  it("form-action nunca aceita esquema inteiro nem curinga, e recusa origem do Auth malformada", () => {
    const valores = directives(buildCsp({ ...base, authOrigin: "https://auth.exemplo.invalid" }))["form-action"] ?? [];
    for (const v of valores) expect(v).not.toMatch(/^(https?:|\*)$|\*/);
    for (const ruim of ["https://a.invalid; script-src *", "https://a.invalid/caminho", "javascript:x", "*"]) {
      expect(() => buildCsp({ ...base, authOrigin: ruim }), ruim).toThrow("csp_auth_origin_invalid");
    }
  });

  it("origem do Auth com IPv6 entre colchetes ou host com _ (nome de serviço do Docker) é aceita", () => {
    for (const origem of ["http://[::1]:54321", "http://[2001:db8::1]", "http://supabase_kong:8000", "https://a-b.c_d.invalid"]) {
      expect(directives(buildCsp({ ...base, authOrigin: origem }))["form-action"], origem).toContain(origem);
    }
  });

  it("em desenvolvimento, origem do Auth ruim não derruba a página: registra e fica só com 'self' e o Google", () => {
    const erros: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void erros.push(args);
    try {
      const csp = directives(buildCsp({ ...base, isDev: true, authOrigin: "https://a.invalid; script-src *" }));
      expect(csp["form-action"]).toEqual(["'self'", "https://accounts.google.com"]);
      expect(csp["script-src"]).not.toContain("*");
      expect(String(erros[0]?.[0])).toContain("csp_auth_origin_invalid");
    } finally {
      console.error = original;
    }
    // Fora de desenvolvimento continua recusando.
    expect(() => buildCsp({ ...base, isDev: false, authOrigin: "https://a.invalid; script-src *" })).toThrow("csp_auth_origin_invalid");
  });

  it("upgrade-insecure-requests só com HTTPS (em http local quebraria os recursos)", () => {
    expect(buildCsp(base)).toContain("upgrade-insecure-requests");
    expect(buildCsp({ ...base, isHttps: false })).not.toContain("upgrade-insecure-requests");
  });

  it("recusa nonce fora do formato (não deixa injetar diretiva)", () => {
    expect(() => buildCsp({ ...base, nonce: "abc'; script-src *" })).toThrow("csp_nonce_invalid");
  });

  it("nonce novo a cada chamada, no formato que o Next reconhece", () => {
    // Arrange / Act
    const first = newNonce();

    // Assert
    expect(first).toMatch(/^[A-Za-z0-9+/_-]+={0,2}$/);
    expect(newNonce()).not.toBe(first);
  });

  it("modo só aviso troca o nome do cabeçalho", () => {
    expect(cspHeaderName(false)).toBe(CSP_HEADER);
    expect(cspHeaderName(true)).toBe(CSP_REPORT_ONLY_HEADER);
  });
});
