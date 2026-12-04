// O sharp carrega o binário da plataforma ao ser importado, então é carregado SÓ sob demanda, por quem converte
// imagem (foto do perfil, imagem de medalha): rotas que só leem não dependem dele. O rastreio do `standalone` o
// inclui só para as rotas de envio (next.config.ts).
import "server-only";

export async function loadSharp() {
  const { default: sharp } = await import("sharp");
  // Sem cache de arquivos do libvips: o servidor é pequeno e cada envio é uma imagem só.
  sharp.cache(false);
  return sharp;
}
