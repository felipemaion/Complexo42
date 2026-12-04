import { createServerClient } from "@supabase/ssr";

// Cliente do Supabase Auth do lado do servidor (#9). Não existe cliente no navegador: o
// navegador só segue redirecionamentos para /auth/v1 (ADR 0009 §1) e guarda o cookie.

/**
 * Nome fixo do cookie de sessão. Sem ele, o @supabase/ssr deriva o nome do host da URL, e a URL
 * interna (kong) e a pública dariam nomes diferentes, perdendo o verificador PKCE.
 */
export const AUTH_COOKIE_NAME = "sb-app-auth-token";

export type CookieToSet = { name: string; value: string; options?: Record<string, unknown> };
export type CookieAdapter = {
  getAll(): { name: string; value: string }[];
  /** `headers`: cabeçalhos anti-cache que o @supabase/ssr pede para a resposta que grava cookie. */
  setAll(cookies: CookieToSet[], headers: Record<string, string>): void;
};

export type AuthClientOptions = {
  url: string;
  anonKey: string;
  cookies: CookieAdapter;
  /** Cookie só por HTTPS (produção e staging). */
  secure: boolean;
  /** Cabeçalhos extras para o GoTrue (ex.: IP do cliente, para o rate limit por IP). */
  headers?: Record<string, string>;
};

/** Teto de cada chamada ao Supabase: acima do `statement_timeout` do papel (8 s), para o banco responder primeiro. */
export const SUPABASE_FETCH_TIMEOUT_MS = 15_000;
/**
 * Teto das chamadas ao Auth (`/auth/v1/`): o pedido de link/código e a recuperação de senha esperam o envio do e-mail
 * pelo SMTP, que pode demorar mais que o banco. Se passar disso, a tela mostra o erro genérico de envio, e a pessoa pede
 * de novo (o Auth tem limite de envio por e-mail).
 */
export const SUPABASE_AUTH_TIMEOUT_MS = 30_000;

function timeoutFor(input: RequestInfo | URL): number {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return url.includes("/auth/v1/") ? SUPABASE_AUTH_TIMEOUT_MS : SUPABASE_FETCH_TIMEOUT_MS;
}

/**
 * O `fetch` do cliente Supabase fora da deduplicação do Next (#500). O Next troca o `fetch` global por um que guarda, para
 * cada GET sem `signal`, a chave (com os cabeçalhos: o `apikey` e o JWT de quem chamou) e uma cópia da resposta, numa
 * lista que sobrevivia à requisição: ~0,2 MB por página, até o Node morrer por falta de heap, e com tokens de várias pessoas
 * vivos na memória. Passar um `signal` é a saída documentada do Next (a chamada vai direto ao fetch de verdade), e o
 * timeout ainda põe teto em chamada pendurada, SEMPRE: se quem chama passou um `signal`, vale o que disparar primeiro.
 * `cache: "no-store"`: nada de cache de dados para resposta de uma pessoa.
 */
export const noStoreFetch: typeof fetch = (input, init) => {
  const timeout = AbortSignal.timeout(timeoutFor(input));
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(input, { ...init, cache: "no-store", signal });
};

export function createAuthClient({ url, anonKey, cookies, secure, headers }: AuthClientOptions) {
  return createServerClient(url, anonKey, {
    // httpOnly: nenhum script do navegador lê a sessão (não há cliente Supabase no navegador).
    cookieOptions: { name: AUTH_COOKIE_NAME, httpOnly: true, secure, sameSite: "lax", path: "/" },
    cookies,
    global: { fetch: noStoreFetch, ...(headers ? { headers } : {}) },
  });
}

export type AuthClient = ReturnType<typeof createAuthClient>;

/**
 * Cookies de sessão para EXPIRAR no navegador (sessão vencida): o cookie inteiro ou em pedaços (`.0`, `.1`...).
 * O verificador do login em andamento (`-code-verifier`) e os cookies de fora ficam em paz.
 */
export function expiredAuthCookies(names: Iterable<string>, secure: boolean): CookieToSet[] {
  const sessionCookie = new RegExp(`^${AUTH_COOKIE_NAME}(\\.\\d+)?$`);
  const out: CookieToSet[] = [];
  for (const name of names) {
    if (sessionCookie.test(name)) out.push({ name, value: "", options: { maxAge: 0, path: "/", httpOnly: true, secure, sameSite: "lax" } });
  }
  return out;
}

export function hasAuthCookie(names: Iterable<string>): boolean {
  for (const name of names) if (name.startsWith(AUTH_COOKIE_NAME)) return true;
  return false;
}
