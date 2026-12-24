// Rotas do login e regra de acesso por rota (#9). Puro: sem Next, sem rede.

export const LOGIN_PATH = "/entrar";
export const HOME_PATH = "/inicio";
/** A área da conta (#540): a lista de tudo o que é configuração da própria pessoa. */
export const ACCOUNT_PATH = "/conta";
/** Formulário do perfil (#12): quem ainda não tem perfil vai para cá a partir da página inicial. */
export const PROFILE_PATH = `${ACCOUNT_PATH}/dados`;
/** "Minhas tarefas" (#431). */
export const TASKS_PATH = "/tarefas";
/** A aba Tarefas com o que a URL guarda (#719): aba, missão, contador, a tarefa aberta e "Nova tarefa". */
export function tasksPath(query: Readonly<{ aba?: string; missao?: string; so?: string; ver?: string; tarefa?: string; nova?: string }>): string {
  const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])));
  return params.size > 0 ? `${TASKS_PATH}?${params}` : TASKS_PATH;
}
/** O cronograma de todas as missões juntas (#719). */
export const TASKS_SCHEDULE_PATH = `${TASKS_PATH}?aba=cronograma`;
/** O mesmo, com quantas missões a pessoa já pediu (#836): as desta semana em diante e as de antes. */
export const tasksSchedulePath = ({ upcoming, late }: Readonly<{ upcoming?: number; late?: number }>): string => `${TASKS_SCHEDULE_PATH}${upcoming ? `&ver=${upcoming}` : ""}${late ? `&antigas=${late}` : ""}`;
/** "Minhas tarefas" só de uma missão (#719). */
export const tasksOfMissionPath = (missionId: string): string => `${TASKS_PATH}?missao=${missionId}`;
export const ACTIVITIES_PATH = "/coordenacao/atividades";
export const activityPath = (activityId: string): string => `${ACTIVITIES_PATH}/${activityId}`;
/** Modelos de missão (ADR 0025): a lista e o editor de um modelo. */
export const TEMPLATES_PATH = `${TASKS_PATH}/modelos`;
export const templatePath = (templateId: string): string => `${TEMPLATES_PATH}/${templateId}`;
export const templateUsePath = (templateId: string): string => `${templatePath(templateId)}/usar`;
export const teamWorkPath = (teamId: string): string => `${TASKS_PATH}/equipes/${teamId}`;
/** A tarefa na página da equipe: a âncora é o `id` do cartão dela (`taskAnchor`). */
export const taskAnchor = (taskId: string): string => `tarefa-${taskId}`;
export const teamTaskPath = (teamId: string, taskId: string): string => `${teamWorkPath(teamId)}#${taskAnchor(taskId)}`;
/** A linha do tempo da equipe (#433); com `?missao=`, só a de uma missão. */
export const teamActivitiesPath = (teamId: string): string => `${teamWorkPath(teamId)}/atividades`;
export const teamTimelinePath = (teamId: string, missionId?: string): string => `${teamWorkPath(teamId)}/linha-do-tempo${missionId ? `?missao=${missionId}` : ""}`;
/** O quadro de uma missão (#432). */
export const missionBoardPath = (teamId: string, missionId: string): string => `${teamWorkPath(teamId)}/missoes/${missionId}`;
/** A lista da missão (ADR 0024 §5): tabela no desktop, cartões no celular. */
export const missionListPath = (teamId: string, missionId: string): string => `${missionBoardPath(teamId, missionId)}/lista`;
/** O cronograma da missão (ADR 0024 §5): Gantt a partir de 768 px, linha do tempo no celular. */
export const missionSchedulePath = (teamId: string, missionId: string): string => `${missionBoardPath(teamId, missionId)}/cronograma`;
/** O perfil de uma pessoa (#305), com o "ver contato" quando a regra do ADR 0010 deixa. */
export const personPath = (personId: string): string => `/pessoas/${personId}`;
export const CALLBACK_PATH = "/auth/callback";
/** Início do login com Google: um GET que termina em redirect para o /auth/v1/authorize (navegação real). */
export const GOOGLE_PATH = "/auth/google";
/** Criar, trocar ou remover a senha (ADR 0018). Exige sessão: o link de recuperação termina aqui. */
export const PASSWORD_PATH = `${ACCOUNT_PATH}/senha`;
/** Página intermediária do link mágico: o GET só mostra o botão; o login é um POST. */
export const CONFIRM_PATH = "/auth/confirmar";
/** Depois do primeiro dos dois links da troca de e-mail (#450). */
export const EMAIL_CHANGE_PENDING_PATH = `${CONFIRM_PATH}?aviso=falta-o-outro`;
/** Encerra a sessão quando o acesso foi bloqueado ou a checagem falhou. */
export const SIGNOUT_PATH = "/auth/sair";
/** Tela de quem está na lista de espera (ADR 0008 §1, página da #26). */
export const WAITLIST_PATH = "/espera";
/** Tela de quem foi bloqueado (#703): só baixar os dados, excluir a conta e sair. */
export const BLOCKED_PATH = "/bloqueado";
/** Despedida depois de excluir a conta (#18): a sessão já acabou quando ela abre. */
export const ACCOUNT_DELETED_PATH = "/conta-excluida";

// Tudo o que não está aqui exige sessão (negado por padrão). /espera é só texto fixo, sem dado
// de ninguém (#26), e precisa abrir mesmo sem sessão válida. /conta-excluida também é só texto
// fixo (#18). `/api/healthz` nem passa pelo
// proxy (veja o matcher em src/proxy.ts).
/** O termo vigente para ler antes de entrar (B2, UX 16/12). */
export const PRIVACY_PATH = "/privacidade";

const PUBLIC_PATHS: ReadonlySet<string> = new Set(["/", LOGIN_PATH, PRIVACY_PATH, CALLBACK_PATH, GOOGLE_PATH, CONFIRM_PATH, SIGNOUT_PATH, WAITLIST_PATH, ACCOUNT_DELETED_PATH]);

/**
 * Caminhos de link de e-mail de versões antigas (e do Supabase Auth direto): carregam token de uso único na
 * query. Nunca viram `next` nem são repassados: respondem com um redirect para /entrar sem query e o aviso
 * "link antigo, peça outro" (`erro=legacy_link`).
 */
const LEGACY_AUTH_PATHS: ReadonlySet<string> = new Set(["/verify", "/callback", "/auth/v1/verify", "/auth/verify", "/auth/confirm"]);

function stripTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function isLegacyAuthPath(path: string): boolean {
  return LEGACY_AUTH_PATHS.has(stripTrailingSlash(path));
}

/** Lista central de parâmetros de query que carregam credencial (token de uso único, code, sessão). */
const CREDENTIAL_PARAMS: ReadonlySet<string> = new Set([
  "token",
  "token_hash",
  "code",
  "access_token",
  "refresh_token",
  "id_token",
  "provider_token",
  "provider_refresh_token",
]);
/** `type=` dos links de e-mail do Supabase Auth: com eles o `token_hash` é de uso único. */
const CREDENTIAL_TYPES: ReadonlySet<string> = new Set(["magiclink", "recovery", "signup", "invite", "email_change", "email"]);

/** A query (`?a=b&...`) leva alguma credencial? Chaves e valores sem diferenciar maiúsculas. */
export function hasCredentialQuery(search: string): boolean {
  for (const [key, value] of new URLSearchParams(search)) {
    const name = key.toLowerCase();
    if (CREDENTIAL_PARAMS.has(name)) return true;
    if (name === "type" && CREDENTIAL_TYPES.has(value.toLowerCase())) return true;
  }
  return false;
}

export function isPublicPath(path: string): boolean {
  return PUBLIC_PATHS.has(stripTrailingSlash(path));
}

/**
 * Destino depois do login, vindo do parâmetro `next`. Só caminho interno, SEM query nem fragmento (a query
 * pode carregar token de uso único; nada dela vira destino): o pathname já
 * NORMALIZADO (sem `.`/`..`) precisa começar com uma barra só. Sem isso, `/.//mal.example`
 * viraria `//mal.example`, que o navegador lê como outro site. Idempotente: aplicar de novo
 * devolve o mesmo valor.
 */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 512) return HOME_PATH;
  // Barra invertida (navegadores tratam como `/`) e caracteres de controle, crus ou codificados.
  if (/[\\\u0000-\u001f\u007f]|%5c|%0[0-9a-f]|%1[0-9a-f]|%7f/i.test(raw)) return HOME_PATH;
  const base = "http://origem.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return HOME_PATH;
  }
  const path = url.pathname;
  if (url.origin !== base || !/^\/(?!\/)/.test(path) || path.includes("\\")) return HOME_PATH;
  if (path === LOGIN_PATH || path.startsWith("/auth/")) return HOME_PATH;
  return path;
}

export type RouteDecision = { action: "next" } | { action: "redirect"; to: string };

/** Decide, no proxy, se a requisição segue ou é redirecionada. */
export function decideRoute(path: string, search: string, authenticated: boolean): RouteDecision {
  const legacyLink = `${LOGIN_PATH}?erro=legacy_link`;
  // Link antigo ou /entrar com credencial na URL: nunca ecoa a query (log de acesso, histórico, Location).
  if (isLegacyAuthPath(path) || (stripTrailingSlash(path) === LOGIN_PATH && hasCredentialQuery(search))) {
    return { action: "redirect", to: legacyLink };
  }
  if (!authenticated && !isPublicPath(path)) {
    // Só o caminho: a query de quem não entrou pode ter token de uso único e nunca vai para o /entrar.
    return { action: "redirect", to: `${LOGIN_PATH}?next=${encodeURIComponent(path)}` };
  }
  if (authenticated && path === LOGIN_PATH) return { action: "redirect", to: HOME_PATH };
  return { action: "next" };
}

/**
 * O que /espera faz com quem a abre (#195), a partir do que o portão de acesso decidiu
 * (`accessRedirect`: null = pode seguir): já liberado vai para dentro (a página é de quem ESPERA);
 * quem segue esperando fica; bloqueado ou com falha na checagem segue o destino do portão.
 */
export function waitlistPageTarget(accessTarget: string | null): string | null {
  if (accessTarget === null) return HOME_PATH;
  return accessTarget === WAITLIST_PATH ? null : accessTarget;
}

/**
 * O que /bloqueado faz com quem a abre (#703): a página é só de quem o portão de acesso manda para ela. Liberado vai
 * para dentro; em espera ou com falha na checagem, segue o destino do portão.
 */
export function blockedPageTarget(accessTarget: string | null): string | null {
  if (accessTarget === null) return HOME_PATH;
  return accessTarget === BLOCKED_PATH ? null : accessTarget;
}

/** Respostas de login e as que gravam cookie não podem ficar em cache compartilhado (L3). */
export function needsNoStore(path: string, setsCookie: boolean): boolean {
  return setsCookie || path === LOGIN_PATH || path.startsWith("/auth/") || isLegacyAuthPath(path);
}
