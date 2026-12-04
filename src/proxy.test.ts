import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

// O matcher decide o que passa pelo proxy de login. Arquivos públicos (imagens, ícones, healthz) não
// podem ser redirecionados para /entrar: o logo da própria página de entrada e o favicon carregam sem sessão.
const guarded = new RegExp(`^${config.matcher[0]}$`);
const passesThroughProxy = (path: string) => guarded.test(path);

describe("matcher do proxy de login", () => {
  it("não intercepta arquivos públicos: estáticos do Next, favicon, healthz, imagens das casas e ícones do app", () => {
    for (const path of [
      "/_next/static/chunks/app.js",
      "/_next/image",
      "/favicon.ico",
      "/api/healthz",
      "/casas/app-logo-128.webp",
      "/emails/magic-link",
      "/emails/email-change",
      "/casas/outra-512.png",
      "/icon.png",
      "/apple-icon.png",
    ]) {
      expect(passesThroughProxy(path), path).toBe(false);
    }
  });

  it("continua protegendo as páginas e o que só parece público", () => {
    for (const path of ["/inicio", "/casa", "/entrar", "/coordenacao", "/casas", "/casas-x/a.png", "/emails", "/emails-x/magic-link", "/email/magic-link", "/icon.png.x", "/api/healthz-x", "/favicon.ico.x"]) {
      expect(passesThroughProxy(path), path).toBe(true);
    }
  });
});

describe("proxy(): credencial na URL nunca vai para a resposta (Location)", () => {
  const location = async (url: string) => {
    const response = await proxy(new NextRequest(url));
    return { status: response.status, to: response.headers.get("location") ?? "" };
  };

  it("/verify antigo (token na query) vira /entrar sem query, com o aviso de link antigo", async () => {
    const out = await location("http://localhost/verify?token=segredo123&type=magiclink");
    expect(out.status).toBe(307);
    expect(out.to).toBe("http://localhost/entrar?erro=legacy_link");
    expect(out.to).not.toContain("segredo123");
  });

  it("rota desconhecida e protegida guarda só o caminho em next; token, code e sessão ficam de fora", async () => {
    for (const query of ["token=segredo123", "code=abc", "access_token=a&refresh_token=b", "token_hash=h&type=recovery"]) {
      const out = await location(`http://localhost/qualquer/coisa?${query}`);
      expect(out.to, query).toBe("http://localhost/entrar?next=%2Fqualquer%2Fcoisa");
    }
  });

  it("/entrar com token na query é limpo", async () => {
    const out = await location("http://localhost/entrar?token=segredo123&type=magiclink");
    expect(out.to).toBe("http://localhost/entrar?erro=legacy_link");
  });
});

describe("proxy(): o token do link mágico sai da URL (#422)", () => {
  it("GET com o link: 303 para o endereço limpo, token só no cookie HttpOnly da rota, sem cache", async () => {
    const response = await proxy(new NextRequest("http://localhost/auth/confirmar?token_hash=hash-de-teste&type=email"));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://localhost/auth/confirmar");
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/magic_link=email\.hash-de-teste\.[0-9a-f-]{36};/);
    expect(cookie).toMatch(/Path=\/auth\/confirmar/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
  });

  it("sem link na query, ou no POST do botão, segue normal e não mexe no cookie", async () => {
    for (const request of [new NextRequest("http://localhost/auth/confirmar"), new NextRequest("http://localhost/auth/confirmar?token_hash=x", { method: "POST" })]) {
      const response = await proxy(request);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });
});

describe("proxy(): erro do provedor na raiz ou em /entrar (#291)", () => {
  const location = async (url: string) => (await proxy(new NextRequest(url))).headers.get("location") ?? "";
  const shown = "http://localhost/entrar?erro=failed";

  it("vira /entrar com a mensagem fixa, sem nada do que veio na query", async () => {
    for (const url of [
      "http://localhost/?error=invalid_request&error_code=bad_oauth_state&error_description=texto-de-fora",
      "http://localhost/entrar?error=access_denied",
      "http://localhost/entrar?error_description=texto-de-fora&next=%2Finicio",
      "http://localhost/?error=",
    ]) {
      expect(await location(url), url).toBe(shown);
    }
  });

  it("não mexe na raiz e em /entrar sem erro do provedor, nem em outras rotas com `error`", async () => {
    for (const url of ["http://localhost/", "http://localhost/entrar?erro=rate_limited", "http://localhost/entrar?error_code=x"]) {
      expect(await location(url), url).toBe("");
    }
    expect(await location("http://localhost/auth/callback?error=access_denied")).toBe("");
  });
});
