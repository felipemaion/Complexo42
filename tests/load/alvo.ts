// Trava de alvo da carga (#75): sem k6 aqui, para o vitest cobrir. Lista do que PODE, não do que não pode: só o
// endereço local, o staging quando quem roda o nomeia de propósito, ou o Kong interno de um ambiente de testes (para
// `preparar` e `limpar` rodarem no servidor). Produção nunca passa.
const LOCAIS = new Set(["127.0.0.1", "localhost", "host.docker.internal"]);
// Nome do Kong na rede interna de cada ambiente, produção inclusive: só o AMBIENTE_DE_TESTES=1 os distingue.
const KONG_INTERNO = "http://kong:8000";

export type Permissao = {
  staging?: string | undefined;
  confirmaStaging?: string | undefined;
  ambienteDeTestes?: string | undefined;
};

export const ehLocal = (origem: string) => LOCAIS.has(origem.replace(/^https?:\/\//, "").replace(/:\d+$/, ""));

/** Nome do cenário a rodar. Fora do local ele é obrigatório, e `alem` e `soak` não rodam: o staging é a demo. */
export function nomeDoCenario(nome: string | undefined, origem: string): string {
  if (ehLocal(origem)) return nome || "esperado";
  if (!nome) throw new Error("fora do local, diga o CENARIO (-e CENARIO=fumaca ou esperado)");
  if (nome === "alem" || nome === "soak") throw new Error(`o cenário ${nome} roda só no local`);
  return nome;
}

/**
 * O alvo é um ambiente de testes? `STAGING_HOST` igual ao `ALVO` não basta: quem cola o endereço da produção nos dois
 * passa por `alvoPermitido`. Só o ambiente de testes manda `noindex` na tela de entrada (src/proxy.ts).
 */
export const ehAmbienteDeTestes = (status: number, cabecalhos: Record<string, string>) =>
  status === 200 && /\bnoindex\b/.test(cabecalhos["X-Robots-Tag"] ?? "");

/** Devolve a origem aceita; lança se o alvo não for local nem o staging confirmado. */
export function alvoPermitido(alvo: string | undefined, permissao: Permissao = {}): string {
  const m = /^(https?):\/\/([a-z0-9.-]+)(:\d+)?\/?$/.exec((alvo ?? "").toLowerCase());
  if (!m) throw new Error("ALVO tem de ser uma origem http(s), sem caminho nem usuário (ex.: http://127.0.0.1:3000)");
  const [, protocolo, host, porta = ""] = m;
  const origem = `${protocolo}://${host}${porta}`;
  if (LOCAIS.has(host!)) return origem;
  if (origem === KONG_INTERNO && permissao.ambienteDeTestes === "1" && permissao.confirmaStaging === "sim") return origem;
  const staging = (permissao.staging ?? "").toLowerCase();
  if (staging && host === staging && protocolo === "https" && permissao.confirmaStaging === "sim") return origem;
  throw new Error(`recusado: ${host} não é local nem o staging confirmado (STAGING_HOST + CONFIRMO_STAGING=sim). Produção nunca.`);
}
