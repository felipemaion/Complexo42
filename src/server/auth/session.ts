import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { isWaitingForRegistration } from "@/modules/access";
import { accessStatuses, type AccessStatus } from "@/modules/profiles";
import { log } from "@/server/log";
import { checkAccess } from "./access";
import { AUTH_COOKIE_NAME, createAuthClient, hasAuthCookie, type AuthClient } from "./client";
import { getAuthConfig, type AuthConfig } from "./config";
import { consentRedirect } from "./consent";
import { onFirstLogin } from "./first-login";
import { houseRedirect } from "./house-gate";
import { maskEmail } from "./mask";
import { BLOCKED_PATH, blockedPageTarget, LOGIN_PATH, SIGNOUT_PATH, WAITLIST_PATH, waitlistPageTarget } from "./routes";
import { withDbDigest } from "@/server/db-error";

// Sessão nas páginas, server actions e rotas (#9). O cliente usa a chave anon + o JWT do
// usuário que está no cookie: a RLS continua valendo (R14).

/** Cliente de auth da requisição atual. `via: "public"` só para montar o endereço do Google. */
export async function requestAuthClient(config: AuthConfig, via: "internal" | "public" = "internal"): Promise<AuthClient> {
  const store = await cookies();
  // Rate limit por IP no GoTrue (ADR 0009 §6): sem isto, todo pedido feito pelo servidor
  // pareceria vir do mesmo IP. Só com TRUST_CF_CONNECTING_IP: o cabeçalho só é confiável se
  // apenas a Cloudflare alcança a origem (garantia do servidor, #86).
  const ip = config.trustCfConnectingIp ? (await headers()).get("cf-connecting-ip") : null;
  return createAuthClient({
    url: via === "public" ? config.publicUrl : config.internalUrl,
    anonKey: config.anonKey,
    secure: config.siteUrl.startsWith("https:"),
    ...(ip ? { headers: { "CF-Connecting-IP": ip } } : {}),
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch (error) {
          // Server Component não grava cookie; o proxy já renovou a sessão nesta requisição. Fica
          // o rastro (só o nome do erro, nunca nome ou valor de cookie) para notar se virar rotina.
          log.warn("auth_cookie_set_failed", { code: error instanceof Error ? error.name : "unknown" });
        }
      },
    },
  });
}

export type CurrentUser = { id: string; maskedEmail: string };
type Session = { client: AuthClient; user: CurrentUser } | null;

/** Sessão conferida no GoTrue (não só o cookie). Uma vez por requisição. */
const getSession = cache(async (): Promise<Session> => {
  // cookies() antes de tudo: torna a página dinâmica (nada de pré-renderizar no build).
  const store = await cookies();
  const config = getAuthConfig();
  if (!config || !hasAuthCookie(store.getAll().map((c) => c.name))) return null;
  const client = await requestAuthClient(config);
  const { data } = await client.auth.getUser();
  if (!data.user) return null;
  // Só a versão mascarada sai daqui: o e-mail inteiro nunca chega à tela.
  return { client, user: { id: data.user.id, maskedEmail: maskEmail(data.user.email ?? "") } };
});

const statusRow = z.object({ access_status: z.enum(accessStatuses) }).nullable();

async function readAccessStatus(client: AuthClient, userId: string): Promise<AccessStatus | null> {
  const { data, error } = await client.from("profiles").select("access_status").eq("id", userId).maybeSingle();
  if (error) throw withDbDigest(new Error(`profile_read_failed:${error.code ?? "unknown"}`), error);
  return statusRow.parse(data)?.access_status ?? null;
}

/**
 * Sessão + portão de acesso (M2), SEM o portão do termo: só a tela do termo (#11) usa esta.
 * `pending`/sem perfil/`waitlisted` chama o gancho do primeiro login; quem segue `waitlisted` vai para a espera; `blocked` vai para a tela
 * do bloqueio (#703); qualquer falha encerra a sessão.
 */
export const requireAccessUser = cache(async (): Promise<CurrentUser> => {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  const blocked = await accessRedirect(session.client, session.user.id);
  if (blocked) redirect(blocked);
  return session.user;
});

/** Como `requireAccessUser`, com o cliente da pessoa (R14). Para o termo e o seu aceite. */
export async function requireAccessUserClient(): Promise<{ user: CurrentUser; client: AuthClient }> {
  const user = await requireAccessUser();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  return { user, client: session.client };
}

/**
 * Sessão + portão de acesso, SEM o do termo, o da casa, o da espera e o do bloqueio: para o titular exercer o direito
 * de acesso aos próprios dados (LGPD art. 18) também em espera (#130) e bloqueado (#703, decisão da #130, opção A).
 * Quem está `waitlisted` ou `blocked` passa; se a leitura do status falhou, a sessão é encerrada. Nunca `service_role`.
 */
export async function requireHolderClient(): Promise<{ user: CurrentUser; client: AuthClient }> {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  // `accessRedirect` manda a espera para /espera e o bloqueio para /bloqueado: aqui os dois passam. A falha sai pelo logout.
  const denied = await accessRedirect(session.client, session.user.id);
  if (denied && denied !== WAITLIST_PATH && denied !== BLOCKED_PATH) redirect(denied);
  return { user: session.user, client: session.client };
}

/**
 * Sessão + acesso + termo (#11), SEM a casa: só a tela da casa e as ações da escolha da casa usam esta
 * (ADR 0017), senão ninguém chegaria a elas. Quem não aceitou a versão atual do termo vai para a tela do termo.
 */
export const requireUserBeforeHouse = cache(async (): Promise<CurrentUser> => {
  const user = await requireAccessUser();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  const pending = await consentRedirect(session.client, user.id);
  if (pending) redirect(pending);
  return user;
});

/**
 * Para toda página autenticada (o proxy já redireciona; isto é a segunda barreira): o portão de
 * acesso de `requireAccessUser`, o termo de consentimento (#11) e, por último, a casa (ADR 0017): quem ainda
 * não tem a casa aceita vai para /casa, o próximo passo, antes do perfil e do resto da plataforma.
 */
export const requireUser = cache(async (): Promise<CurrentUser> => {
  const user = await requireUserBeforeHouse();
  const pending = await pendingHouseRedirect();
  if (pending) redirect(pending);
  return user;
});

/** Para onde a casa manda a pessoa (null: tem casa), uma vez por requisição; só depois de `requireUserBeforeHouse`. */
export const pendingHouseRedirect = cache(async (): Promise<string | null> => {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  return houseRedirect(session.client, session.user.id);
});

/**
 * Igual a `requireUser`, mas devolve também o cliente do Supabase com o JWT da pessoa (R14),
 * para as páginas e server actions que leem ou gravam dados dela. Nunca `service_role`.
 */
export async function requireUserClient(): Promise<{ user: CurrentUser; client: AuthClient }> {
  const user = await requireUser();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  return { user, client: session.client };
}

/** Como `requireUserClient`, sem a casa: para as ações da escolha da casa (ADR 0017). */
export async function requireUserClientBeforeHouse(): Promise<{ user: CurrentUser; client: AuthClient }> {
  const user = await requireUserBeforeHouse();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  return { user, client: session.client };
}

/**
 * Portão de acesso logo depois do login (callback e confirmação do link) e em requireUser.
 * Devolve para onde mandar a pessoa quando ela não pode seguir, ou null se pode.
 */
export async function accessRedirect(client: AuthClient, userId: string): Promise<string | null> {
  let decision;
  try {
    decision = await checkAccess({
      readStatus: () => readAccessStatus(client, userId),
      resolve: () => onFirstLogin(client),
    });
  } catch (err) {
    // Só o código: a mensagem do erro nunca leva e-mail (R11), mas não arriscamos.
    const code = err instanceof Error ? ((err as { code?: unknown }).code ?? err.message.split(":")[0]) : "unknown";
    log.error("auth_access_check_failed", { reason: String(code).slice(0, 64) });
    return `${SIGNOUT_PATH}?motivo=failed`;
  }
  if (decision === "waitlist") return WAITLIST_PATH;
  // Bloqueado (#703, decisão da #130, opção A): a tela dele só tem baixar os dados, excluir a conta e sair.
  if (decision === "blocked") return BLOCKED_PATH;
  return null;
}

/** Para onde /bloqueado manda quem a abre (#703), ou null para ficar: a página é só de quem está bloqueado. */
export async function blockedPageRedirect(): Promise<string | null> {
  const session = await getSession();
  if (!session) return LOGIN_PATH;
  return blockedPageTarget(await accessRedirect(session.client, session.user.id));
}

/**
 * Para onde /espera manda quem a abre (#195), ou null para ficar. Sem sessão a página segue pública
 * (só texto fixo); com sessão, o portão de acesso decide: quem já foi liberado vai para dentro.
 */
export async function waitlistPageRedirect(): Promise<string | null> {
  const session = await getSession();
  if (!session) return null;
  return waitlistPageTarget(await accessRedirect(session.client, session.user.id));
}

/**
 * O motivo da espera de quem abre /espera (#701): falta só o cadastro abrir, ou (também sem sessão) a análise da
 * coordenação. Se a leitura falha, fica o texto da análise: a página não cai por causa do motivo.
 */
export async function waitlistReason(): Promise<"registration" | "review"> {
  const session = await getSession();
  if (!session) return "review";
  try {
    return (await isWaitingForRegistration(session.client)) ? "registration" : "review";
  } catch (err) {
    log.warn("waitlist_reason_failed", { reason: String((err as { code?: unknown }).code ?? "unknown").slice(0, 32) });
    return "review";
  }
}

/**
 * Para a exclusão da conta (#18): a sessão conferida no GoTrue, SEM o portão de acesso. Quem
 * está na espera, ou ainda não tem perfil, também tem o direito de excluir (LGPD art. 18, VI).
 * Devolve o access token da sessão só para a tela saber a hora do login; quem decide é o banco,
 * com o mesmo JWT. Nunca `service_role`.
 */
export async function requireSessionClient(): Promise<{ client: AuthClient; accessToken: string | null }> {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  const { data } = await session.client.auth.getSession();
  return { client: session.client, accessToken: data.session?.access_token ?? null };
}

/** Encerra a sessão neste aparelho (cookies apagados mesmo se o GoTrue não responder). */
export async function endSession(): Promise<void> {
  const config = getAuthConfig();
  try {
    if (config) await (await requestAuthClient(config)).auth.signOut({ scope: "local" });
  } finally {
    await clearAuthCookies();
  }
}

/** Apaga os cookies de sessão mesmo se o GoTrue não responder ao logout. */
export async function clearAuthCookies(): Promise<void> {
  const store = await cookies();
  for (const { name } of store.getAll()) if (name.startsWith(AUTH_COOKIE_NAME)) store.delete(name);
}
