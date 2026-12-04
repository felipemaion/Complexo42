import { describe, expect, it, vi } from "vitest";
import { AUTH_COOKIE_NAME, createAuthClient, expiredAuthCookies, hasAuthCookie, type CookieToSet } from "./client";

// Usa o @supabase/ssr de verdade, sem rede: montar o endereço do Google não chama o GoTrue.
describe("createAuthClient (#9)", () => {
  const anonKey = "sb_publishable_teste";

  it("Google: endereço na origem pública, com PKCE e verificador em cookie httpOnly de nome fixo", async () => {
    const set: CookieToSet[] = [];
    const client = createAuthClient({
      url: "https://app.exemplo.org",
      anonKey,
      secure: true,
      cookies: { getAll: () => [], setAll: (list) => void set.push(...list) },
    });
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: "https://app.exemplo.org/auth/callback", skipBrowserRedirect: true },
    });
    expect(error).toBeNull();
    const url = new URL(data.url as string);
    expect(url.origin + url.pathname).toBe("https://app.exemplo.org/auth/v1/authorize");
    expect(url.searchParams.get("provider")).toBe("google");
    expect(url.searchParams.get("redirect_to")).toBe("https://app.exemplo.org/auth/callback");
    expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get("code_challenge_method")).toBe("s256");

    const verifier = set.find((c) => c.name.startsWith(`${AUTH_COOKIE_NAME}-code-verifier`));
    expect(verifier?.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  });

  it("sem cookie de sessão, getUser não chama a rede", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const client = createAuthClient({ url: "http://127.0.0.1:9", anonKey, secure: false, cookies: { getAll: () => [], setAll: () => {} } });
    const { data } = await client.auth.getUser();
    expect(data.user).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("reconhece o cookie de sessão, inclusive em pedaços", () => {
    expect(hasAuthCookie([`${AUTH_COOKIE_NAME}.0`, "outro"])).toBe(true);
    expect(hasAuthCookie(["sb-outro-auth-token"])).toBe(false);
  });
});

describe("expiredAuthCookies: limpar a sessão vencida", () => {
  it("expira o cookie de sessão (inteiro ou em pedaços) e deixa os outros em paz, inclusive o verificador do login em andamento", () => {
    const list = expiredAuthCookies(["a", `${AUTH_COOKIE_NAME}`, `${AUTH_COOKIE_NAME}.0`, `${AUTH_COOKIE_NAME}.1`, `${AUTH_COOKIE_NAME}-code-verifier`, `${AUTH_COOKIE_NAME}x`], true);
    expect(list.map((c) => c.name)).toEqual([AUTH_COOKIE_NAME, `${AUTH_COOKIE_NAME}.0`, `${AUTH_COOKIE_NAME}.1`]);
    for (const cookie of list) {
      expect(cookie.value).toBe("");
      expect(cookie.options).toMatchObject({ maxAge: 0, path: "/", httpOnly: true, secure: true, sameSite: "lax" });
    }
  });

  it("sem cookie de sessão, nada a limpar", () => {
    expect(expiredAuthCookies(["a", "b"], false)).toEqual([]);
  });
});

// #500: o Next troca o `fetch` global por um que deduplica GETs (React `cache`) e guarda a chave (com os cabeçalhos: o
// JWT de quem chamou) e uma cópia da resposta. O cliente Supabase sai disso pelo `signal` (a saída documentada do Next):
// cada chamada vai ao fetch de verdade, nada fica guardado, e a resposta de uma chamada nunca serve a outra.
describe("noStoreFetch (#500)", async () => {
  const { noStoreFetch, SUPABASE_AUTH_TIMEOUT_MS, SUPABASE_FETCH_TIMEOUT_MS } = await import("./client");
  const { createDedupeFetch } = (await import("next/dist/server/lib/dedupe-fetch.js")) as { createDedupeFetch: (f: typeof fetch) => typeof fetch };

  function withNextFetch(real: typeof fetch) {
    const original = globalThis.fetch;
    globalThis.fetch = createDedupeFetch(real);
    return () => void (globalThis.fetch = original);
  }

  it("passa um signal com teto e cache no-store", async () => {
    const seen: RequestInit[] = [];
    const restore = withNextFetch(async (_input, init) => (seen.push(init ?? {}), new Response("[]")));
    try {
      await noStoreFetch("http://rest/v1/profiles", { headers: { authorization: "Bearer a" } });
    } finally {
      restore();
    }
    expect(seen[0]?.cache).toBe("no-store");
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(SUPABASE_FETCH_TIMEOUT_MS).toBeGreaterThan(8_000);
  });

  it("o teto vale sempre: com o signal de quem chama, o que disparar primeiro aborta", async () => {
    const seen: RequestInit[] = [];
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => (timeouts.push(ms), realTimeout(ms)));
    const restore = withNextFetch(async (_input, init) => (seen.push(init ?? {}), new Response("[]")));
    const mine = new AbortController();
    try {
      await noStoreFetch("http://rest/v1/profiles", { signal: mine.signal });
    } finally {
      restore();
      spy.mockRestore();
    }
    expect(timeouts).toEqual([SUPABASE_FETCH_TIMEOUT_MS]);
    const passed = seen[0]!.signal!;
    expect(passed).not.toBe(mine.signal);
    expect(passed.aborted).toBe(false);
    mine.abort();
    expect(passed.aborted).toBe(true);
  });

  it("o Auth (link, código e recuperação, que esperam o SMTP) tem teto maior: 30 s", async () => {
    const timeouts: number[] = [];
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => (timeouts.push(ms), realTimeout(ms)));
    const restore = withNextFetch(async () => new Response("{}"));
    try {
      await noStoreFetch("http://kong:8000/auth/v1/otp", { method: "POST", body: "{}" });
      await noStoreFetch(new URL("http://kong:8000/auth/v1/recover"), { method: "POST", body: "{}" });
      await noStoreFetch(new Request("http://kong:8000/rest/v1/profiles"));
    } finally {
      restore();
      spy.mockRestore();
    }
    expect(SUPABASE_AUTH_TIMEOUT_MS).toBe(30_000);
    expect(timeouts).toEqual([SUPABASE_AUTH_TIMEOUT_MS, SUPABASE_AUTH_TIMEOUT_MS, SUPABASE_FETCH_TIMEOUT_MS]);
  });

  it("não deduplica: a mesma URL vai duas vezes ao fetch de verdade, e cada pessoa recebe a SUA resposta", async () => {
    let calls = 0;
    const restore = withNextFetch(async (_input, init) => {
      calls++;
      const who = new Headers(init?.headers).get("authorization");
      return new Response(JSON.stringify({ who }));
    });
    try {
      const a = await (await noStoreFetch("http://rest/v1/me", { headers: { authorization: "Bearer pessoa-a" } })).json();
      const b = await (await noStoreFetch("http://rest/v1/me", { headers: { authorization: "Bearer pessoa-b" } })).json();
      const a2 = await (await noStoreFetch("http://rest/v1/me", { headers: { authorization: "Bearer pessoa-a" } })).json();
      expect([a, b, a2]).toEqual([{ who: "Bearer pessoa-a" }, { who: "Bearer pessoa-b" }, { who: "Bearer pessoa-a" }]);
      expect(calls).toBe(3);
    } finally {
      restore();
    }
  });

  it("controle: sem o signal, o fetch do Next devolve uma CÓPIA e guarda a outra; com o noStoreFetch, a resposta é a própria", async () => {
    const original = new Response("[]");
    const restore = withNextFetch(async () => original);
    try {
      const deduped = await globalThis.fetch("http://rest/v1/me", { headers: { authorization: "Bearer x" } });
      expect(deduped).not.toBe(original);
      const direct = await noStoreFetch("http://rest/v1/me", { headers: { authorization: "Bearer x" } });
      expect(direct).toBe(original);
    } finally {
      restore();
    }
  });

  it("a consulta do cliente Supabase chega ao fetch com signal e no-store", async () => {
    const seen: RequestInit[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => (seen.push(init ?? {}), new Response("[]", { headers: { "content-type": "application/json" } }))) as typeof fetch;
    try {
      const client = createAuthClient({ url: "https://app.exemplo.org", anonKey: "k", secure: true, cookies: { getAll: () => [], setAll: () => {} } });
      await client.from("profiles").select("id");
    } finally {
      globalThis.fetch = original;
    }
    expect(seen).toHaveLength(1);
    expect(seen[0]?.cache).toBe("no-store");
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });
});
