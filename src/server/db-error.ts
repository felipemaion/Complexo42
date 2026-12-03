// Falha de leitura no banco que sobe até a página de erro (#429). Em produção o Next esconde a mensagem e só o `digest`
// chega ao navegador: aqui o servidor marca o limite de tempo (57014) para a tela dizer isso. Nada do banco vai junto.
import { randomBytes } from "node:crypto";
import { TIMEOUT_DIGEST_PREFIX } from "@/modules/ui/domain/error-digest";

const STATEMENT_TIMEOUT = "57014";

/** Devolve o mesmo erro; se `source` é o erro do banco por tempo esgotado, com um digest que o Next respeita. */
export function withDbDigest(error: Error, source: unknown): Error {
  if ((source as { code?: unknown } | null)?.code !== STATEMENT_TIMEOUT) return error;
  return Object.assign(error, { digest: `${TIMEOUT_DIGEST_PREFIX}${randomBytes(4).toString("hex")}` });
}

/**
 * O digest como vai para o log. O do Next é um número longo, que a máscara de telefone do log apagaria: ganha um "n" na
 * frente (a busca pelo número mostrado na tela continua achando a linha).
 */
export const logDigest = (digest: unknown): string => (typeof digest !== "string" ? "none" : /^\d+$/.test(digest) ? `n${digest}` : digest);

/**
 * Só códigos: `algo_failed` (com até 3 sufixos depois de ":"), SQLSTATE ou PGRST. Uma palavra solta pode ser um nome, e o
 * resto vira "other" (R11).
 */
export function errorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const isCode = /^(?:[a-z0-9]+(?:_[a-z0-9]+)*_failed(?::[A-Za-z0-9_]+){0,3}|(?=[A-Z]*\d)[0-9A-Z]{5}|PGRST\d+)$/.test(message);
  return isCode && message.length <= 80 ? message : "other";
}
