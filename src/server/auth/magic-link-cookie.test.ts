import { afterEach, describe, expect, it, vi } from "vitest";
import { cookieFromQuery, magicLinkCookie, parseMagicLinkCookie, takeMagicLink } from "./magic-link-cookie";

const params = { token_hash: "hash-de-teste", type: "email" } as const;
const nonce = "0f8fad5b-d9cb-469f-a165-70867728950e";
const link = { params, nonce };

function storeWith(value: string | undefined) {
  const set = vi.fn();
  return { store: { get: () => (value === undefined ? undefined : { value }), set }, set };
}

describe("cookie do link mágico (#422)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("HttpOnly, Lax, curto e preso a /auth/confirmar; ida e volta", () => {
    vi.stubEnv("SITE_URL", "https://app.exemplo.org");
    const cookie = magicLinkCookie(link);
    expect(cookie.options).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/auth/confirmar", maxAge: 600 });
    expect(parseMagicLinkCookie(cookie.value)).toEqual(link);
    vi.stubEnv("SITE_URL", "http://127.0.0.1:3000");
    expect(magicLinkCookie(null).options).toMatchObject({ secure: false, maxAge: 0 });
  });

  it("valor ausente, adulterado ou sem nonce não vale", () => {
    const bad = [undefined, "", "email", "email.hash-de-teste", `email.curto.${nonce}`, `outro.hash-de-teste.${nonce}`, `email.hash-de-teste.${nonce}.x`, "email.hash-de-teste.abc", `email.<x>aaaaaaaa.${nonce}`];
    for (const value of bad) expect(parseMagicLinkCookie(value), String(value)).toBeNull();
  });

  it("cada link recolhido ganha um nonce novo; query sem link não mexe; link inválido apaga", () => {
    const first = parseMagicLinkCookie(cookieFromQuery(new URLSearchParams(params))!.value)!;
    const second = parseMagicLinkCookie(cookieFromQuery(new URLSearchParams(params))!.value)!;
    expect(first.params).toEqual(params);
    expect(first.nonce).not.toBe(second.nonce);
    expect(cookieFromQuery(new URLSearchParams("x=1"))).toBeNull();
    expect(cookieFromQuery(new URLSearchParams("token_hash=%3Cx%3E&type=recovery"))).toMatchObject({ value: "", options: { maxAge: 0 } });
  });

  it("o formulário da própria página recebe o link; o cookie é apagado", () => {
    const { store, set } = storeWith(magicLinkCookie(link).value);
    expect(takeMagicLink(store, nonce)).toEqual(params);
    expect(set).toHaveBeenCalledWith("magic_link", "", expect.objectContaining({ maxAge: 0, path: "/auth/confirmar" }));
  });

  it("nonce de outra página, ausente ou sem cookie: recusa, e apaga do mesmo jeito", () => {
    for (const [value, form] of [[magicLinkCookie(link).value, "11111111-1111-1111-1111-111111111111"], [magicLinkCookie(link).value, null], [undefined, nonce], ["lixo", nonce]] as const) {
      const { store, set } = storeWith(value);
      expect(takeMagicLink(store, form)).toBeNull();
      expect(set).toHaveBeenCalledOnce();
    }
  });
});
