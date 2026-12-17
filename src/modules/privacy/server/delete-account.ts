// Exclusão da própria conta no servidor (issue #18). Chama `delete_own_account` com o JWT da
// pessoa (R14; nunca service_role, R6): o banco só apaga `auth.uid()` e confere de novo a
// reautenticação. Com ela vai o HMAC do e-mail verificado da sessão (#703), calculado aqui com a chave do servidor:
// se a conta está bloqueada, o banco tira esse e-mail da lista de autorizados na mesma transação. Nada da pessoa vai
// para log (R11): nem o id, nem o e-mail, nem o HMAC; só códigos.
import "server-only";
import { emailBlindIndex } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import { deleteAccountFormSchema } from "../domain/delete-account";
import type { DeleteAccountClient, DeleteOwnAccountResult } from "../types";

export type DeleteDeps = {
  log: Logger;
  /** HMAC do e-mail verificado da sessão, ou null sem e-mail. Lança se não puder calcular (falha fechada). */
  emailHmac(client: DeleteAccountClient): Promise<string | null>;
};

/** O e-mail vem de `auth.getUser()` (conferido no servidor de Auth), nunca do navegador, como em `resolve_access`. */
async function sessionEmailHmac(client: DeleteAccountClient): Promise<string | null> {
  const { data, error } = await client.auth.getUser();
  if (error) throw new Error("session_user");
  const email = data.user?.email;
  return email ? emailBlindIndex(email) : null;
}

const defaultDeps: DeleteDeps = { log: appLog, emailHmac: sessionEmailHmac };

/** Só o código do erro (Postgres/PostgREST), nunca a mensagem. */
function errorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code.slice(0, 16) : "unknown";
}

/**
 * Confere a palavra de confirmação e exclui a conta de quem está logado. `reauth_required`
 * quando o último login tem mais de 10 minutos (o banco decide).
 */
export async function deleteOwnAccount(
  client: DeleteAccountClient,
  input: { confirmation: unknown },
  deps: DeleteDeps = defaultDeps,
): Promise<DeleteOwnAccountResult> {
  if (!deleteAccountFormSchema.safeParse(input).success) return { status: "invalid_confirmation" };
  let emailHmac: string | null;
  try {
    emailHmac = await deps.emailHmac(client);
  } catch {
    deps.log.error("account_delete_failed", { reason: "email_hmac" });
    return { status: "failed" };
  }
  const { error } = await client.rpc("delete_own_account", emailHmac ? { p_email_hmac: emailHmac } : {});
  if (error) {
    const code = errorCode(error);
    if (code === "PT401") {
      deps.log.warn("account_delete_reauth_required");
      return { status: "reauth_required" };
    }
    deps.log.error("account_delete_failed", { reason: code });
    return { status: "failed" };
  }
  deps.log.info("account_deleted");
  return { status: "deleted" };
}
