// O token do link mágico sai da URL na primeira resposta (#422): o GET de /auth/confirmar o guarda num cookie `HttpOnly`,
// curto e preso a essa rota, e redireciona para o endereço limpo. O POST do botão "Entrar" lê o cookie. Sem JavaScript
// funciona igual, e o token não fica na barra, no histórico nem no `Referer`.
//
// O cookie é um só por navegador, então cada link ganha um nonce, que a página leva no formulário: se outra aba (ou uma
// navegação forçada por outro site) trocar o cookie depois de a página ser montada, o POST é recusado, em vez de entrar
// na conta do outro link.
import { magicLinkParamsSchema } from "./flows";
import { CONFIRM_PATH } from "./routes";

export const MAGIC_LINK_COOKIE = "magic_link";
export const MAGIC_LINK_NONCE_FIELD = "nonce";

/** Tempo para a pessoa tocar em "Entrar"; passado isso, o link do e-mail pode ser aberto de novo. */
const MAX_AGE_SECONDS = 600;
const NONCE = /^[0-9a-f-]{36}$/;

type LinkParams = ReturnType<typeof magicLinkParamsSchema.parse>;
type PendingLink = { params: LinkParams; nonce: string };

/** `Secure` sai do mesmo lugar no proxy e na action, mesmo com o Auth sem configuração. */
const isSecureSite = (): boolean => (process.env.SITE_URL ?? "").startsWith("https:");

/** `Lax`: o link chega de outro site (o e-mail), e o cookie precisa valer no redirecionamento; em POST de fora ele não vai. */
export function magicLinkCookie(link: PendingLink | null) {
  return {
    name: MAGIC_LINK_COOKIE,
    value: link ? `${link.params.type}.${link.params.token_hash}.${link.nonce}` : "",
    options: { httpOnly: true, secure: isSecureSite(), sameSite: "lax" as const, path: CONFIRM_PATH, maxAge: link ? MAX_AGE_SECONDS : 0 },
  };
}

export function parseMagicLinkCookie(value: string | undefined): PendingLink | null {
  const [type, token_hash, nonce, extra] = value?.split(".") ?? [];
  const params = magicLinkParamsSchema.safeParse({ type, token_hash });
  return extra === undefined && params.success && NONCE.test(nonce ?? "") ? { params: params.data, nonce: nonce! } : null;
}

/** A query traz um link a recolher? Devolve o cookie a gravar (vazio quando o link é inválido), ou null se não há link. */
export function cookieFromQuery(query: URLSearchParams) {
  if (!query.has("token_hash") && !query.has("type")) return null;
  const params = magicLinkParamsSchema.safeParse({ token_hash: query.get("token_hash"), type: query.get("type") });
  return magicLinkCookie(params.success ? { params: params.data, nonce: crypto.randomUUID() } : null);
}

type CookieStore = { get(name: string): { value: string } | undefined; set(name: string, value: string, options: ReturnType<typeof magicLinkCookie>["options"]): unknown };

/** Tira o link do cookie (apaga sempre, antes de qualquer outra coisa) e só o entrega ao formulário da própria página. */
export function takeMagicLink(store: CookieStore, formNonce: unknown): LinkParams | null {
  const link = parseMagicLinkCookie(store.get(MAGIC_LINK_COOKIE)?.value);
  const spent = magicLinkCookie(null);
  store.set(spent.name, spent.value, spent.options);
  return link && link.nonce === formNonce ? link.params : null;
}
