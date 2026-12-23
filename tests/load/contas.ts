// Apaga as contas da carga uma a uma, regravando as que faltam: se cair no meio, a próxima execução retoma.
export type Conta = { id: string };

/** Conta já apagada numa execução interrompida. Só o 404 do próprio Auth: endereço errado também dá 404. */
export const jaApagada = (erro: unknown) => erro instanceof Error && /: 404 .*user_not_found/.test(erro.message);

export async function apagaContas<T extends Conta>(contas: T[], apaga: (id: string) => Promise<unknown>, grava: (restam: T[]) => void) {
  for (let i = 0; i < contas.length; i += 1) {
    try {
      await apaga(contas[i]!.id);
    } catch (erro) {
      if (!jaApagada(erro)) throw erro;
    }
    grava(contas.slice(i + 1));
  }
}
