// Ambiente de testes (#82, ADR 0009 §2): staging e produção rodam a mesma imagem, e só esta variável
// do servidor os distingue na tela. Lida a cada requisição, nunca no build.

/** Só "1" liga: qualquer outro valor (ou nenhum) é tratado como produção. */
export function isTestEnvironment(): boolean {
  return process.env.AMBIENTE_DE_TESTES === "1";
}

export const NOINDEX = "noindex, nofollow";
export const DISALLOW_ALL_ROBOTS = "User-agent: *\nDisallow: /\n";
