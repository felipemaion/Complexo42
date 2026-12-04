// CSP com nonce por requisição (#152). O proxy gera um nonce novo a cada página e o Next o lê do
// cabeçalho da requisição (Content-Security-Policy ou o Report-Only) para marcar os próprios scripts e
// os do next/script. 'strict-dynamic' deixa esses scripts carregarem os que eles mesmos criam.
// Doc oficial: https://nextjs.org/docs/app/guides/content-security-policy
export const CSP_HEADER = "Content-Security-Policy";
export const CSP_REPORT_ONLY_HEADER = "Content-Security-Policy-Report-Only";
export const NONCE_HEADER = "x-nonce";

// Turnstile (#116): script e iframe da Cloudflare, os dois únicos de fora que o app usa
// (https://developers.cloudflare.com/turnstile/reference/content-security-policy/). Liberado em toda
// página, não só em /entrar: redirect de server action (excluir conta, trocar senha, sessão vencida)
// chega a /entrar por navegação no cliente, e aí vale a CSP da página onde a pessoa estava.
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

// Prévia incorporada do portfólio (#70, ADR 0007 §5): só destas origens vira iframe. Lista fechada, sem curinga;
// Instagram e TikTok ficam de fora até alguém confirmar. O componente da prévia deve usar esta mesma lista.
export const EMBED_ORIGINS: readonly string[] = ["https://www.youtube-nocookie.com"];

// Login com Google (#465): o GoTrue manda o navegador para cá. Única origem de fora no form-action.
const GOOGLE_AUTH_ORIGIN = "https://accounts.google.com";

// Origem pura (esquema, host e porta): nada de caminho, curinga, espaço ou ';' que abra outra diretiva. O host
// pode ser IPv6 entre colchetes ou ter _ (nome de serviço do Docker, ex.: supabase_kong).
const ORIGIN_FORMAT = /^https?:\/\/(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(:\d{1,5})?$/;

// Mesmo formato que o Next aceita ao ler o nonce: nada de aspas, espaço ou ';' que abra outra diretiva.
const NONCE_FORMAT = /^[A-Za-z0-9+/_-]+={0,2}$/;

export type CspOptions = {
  readonly nonce: string;
  readonly isDev: boolean;
  readonly isHttps: boolean;
  /** Origem do Auth público (SUPABASE_PUBLIC_URL), só quando não é a do site: desenvolvimento e testes. */
  readonly authOrigin?: string;
};

export function newNonce(): string {
  return btoa(crypto.randomUUID());
}

/** Com CSP_REPORT_ONLY=1 o navegador só avisa no console: para conferir no staging antes de bloquear. */
export function cspHeaderName(reportOnly: boolean): string {
  return reportOnly ? CSP_REPORT_ONLY_HEADER : CSP_HEADER;
}

export function buildCsp({ nonce, isDev, isHttps, authOrigin: pedida }: CspOptions): string {
  if (!NONCE_FORMAT.test(nonce)) throw new Error("csp_nonce_invalid");
  let authOrigin = pedida;
  if (authOrigin !== undefined && !ORIGIN_FORMAT.test(authOrigin)) {
    // Fora de desenvolvimento, configuração errada falha alto. Em desenvolvimento, a página abre sem a origem do
    // Auth no form-action (o login com Google fica barrado) e o erro aparece no console do servidor.
    if (!isDev) throw new Error("csp_auth_origin_invalid");
    console.error("csp_auth_origin_invalid: origem do Auth público ignorada no form-action", JSON.stringify(authOrigin));
    authOrigin = undefined;
  }
  const scripts = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    TURNSTILE_ORIGIN,
    // O React usa eval só em desenvolvimento, para mensagens de erro melhores.
    isDev ? "'unsafe-eval'" : "",
  ];
  const directives = [
    "default-src 'self'",
    `script-src ${scripts.filter(Boolean).join(" ")}`,
    // Estilos: o Next e o React põem style="" nos elementos; nonce não cobre atributo de estilo.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // O navegador nunca fala direto com o Supabase: tudo passa pelo servidor do app.
    "connect-src 'self'",
    `frame-src ${[TURNSTILE_ORIGIN, ...EMBED_ORIGINS].join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    // O form-action vale também para os redirecionamentos de um envio. O botão do Google é um <form method=get>
    // que vai a /auth/google -> <Auth público>/auth/v1/authorize -> Google (#465). Os demais são Server Actions.
    `form-action 'self' ${authOrigin ? `${authOrigin} ` : ""}${GOOGLE_AUTH_ORIGIN}`,
    // Em http local, upgrade-insecure-requests mandaria os recursos para https e quebraria a página.
    isHttps ? "upgrade-insecure-requests" : "",
  ];
  return directives.filter(Boolean).join("; ");
}
