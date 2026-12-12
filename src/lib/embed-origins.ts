// Prévia incorporada do portfólio (#70, ADR 0007 §5): só destas origens vira iframe, e a CSP (`frame-src`) usa a mesma
// lista. Fechada, sem curinga; Instagram e TikTok ficam de fora até alguém confirmar.
export const EMBED_ORIGINS: readonly string[] = ["https://www.youtube-nocookie.com"];
