// O sharp carrega o binário da plataforma ao ser importado, então é carregado SÓ sob demanda, por quem converte
// imagem (foto do perfil, imagem de medalha): rotas que só leem não dependem dele. O rastreio do `standalone` o
// inclui só para as rotas de envio (next.config.ts).
import "server-only";

/** Conversões ao mesmo tempo no processo, foto e medalha somadas: cada uma pode ocupar ~96 MB (24 Mpx em RGBA). */
export const maxImageConversions = 2;

type Slots = { active: number; waiting: (() => void)[] };
// No `globalThis`: o limite é do processo, mesmo que cada rota carregue sua cópia do módulo.
const slots = ((globalThis as { imageSlots?: Slots }).imageSlots ??= { active: 0, waiting: [] });

/** Roda `work` quando houver vaga, em ordem de chegada. Quem termina (ou falha) passa a vaga ao próximo. */
export async function withImageSlot<T>(work: () => Promise<T>): Promise<T> {
  if (slots.active < maxImageConversions) slots.active += 1;
  else await new Promise<void>((resolve) => slots.waiting.push(resolve));
  try {
    return await work();
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.active -= 1;
  }
}

export async function loadSharp() {
  const { default: sharp } = await import("sharp");
  // Sem cache de arquivos do libvips: o servidor é pequeno e cada envio é uma imagem só.
  sharp.cache(false);
  return sharp;
}
