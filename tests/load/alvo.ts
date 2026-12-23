// Trava de alvo da carga (#75): sem k6 aqui, para o vitest cobrir. Lista do que PODE, não do que não pode: só o
// endereço local, ou o staging quando quem roda o nomeia de propósito. Produção nunca passa.
const LOCAIS = new Set(["127.0.0.1", "localhost", "host.docker.internal"]);

export type Permissao = { staging?: string | undefined; confirmaStaging?: string | undefined };

/** Devolve a origem aceita; lança se o alvo não for local nem o staging confirmado. */
export function alvoPermitido(alvo: string | undefined, permissao: Permissao = {}): string {
  const m = /^(https?):\/\/([a-z0-9.-]+)(:\d+)?\/?$/.exec((alvo ?? "").toLowerCase());
  if (!m) throw new Error("ALVO tem de ser uma origem http(s), sem caminho nem usuário (ex.: http://127.0.0.1:3000)");
  const [, protocolo, host, porta = ""] = m;
  const origem = `${protocolo}://${host}${porta}`;
  if (LOCAIS.has(host!)) return origem;
  const staging = (permissao.staging ?? "").toLowerCase();
  if (staging && host === staging && protocolo === "https" && permissao.confirmaStaging === "sim") return origem;
  throw new Error(`recusado: ${host} não é local nem o staging confirmado (STAGING_HOST + CONFIRMO_STAGING=sim). Produção nunca.`);
}
