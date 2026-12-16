// O "pulso" de uma tela de mensagens (ADR 0023): o bastante para saber se mudou, sem texto nem nome. A tela calcula o
// dela do que já mostra; a consulta periódica calcula o do banco; diferentes, a tela se refaz.
export type Pulse = {
  version: string;
  /** Data da mensagem recebida mais nova; vazio se não há nenhuma. */
  incoming: string;
};

type Shown = { fromMe: boolean; at: string; read: boolean; erased: boolean };

const flag = (value: boolean) => (value ? "1" : "0");

function newestIncoming(list: readonly Shown[]): string {
  return list.filter((entry) => !entry.fromMe).reduce((newest, entry) => (newest === "" || Date.parse(entry.at) > Date.parse(newest) ? entry.at : newest), "");
}

/** Só a leitura das MINHAS conta: marcar como lida a que recebi não muda o que se vê. */
export function conversationPulse(messages: readonly (Shown & { id: string })[]): Pulse {
  const version = messages.map((m) => `${m.id}:${flag(m.fromMe && m.read)}${flag(m.erased)}`).sort().join();
  return { version, incoming: newestIncoming(messages) };
}

export function inboxPulse(items: readonly (Shown & { conversationId: string; unread: number })[]): Pulse {
  const version = items.map((i) => `${i.conversationId}:${i.at}:${i.unread}:${flag(i.fromMe && i.read)}${flag(i.erased)}`).join();
  return { version, incoming: newestIncoming(items) };
}

export function hasNewIncoming(previous: Pulse, next: Pulse): boolean {
  return next.incoming !== "" && (previous.incoming === "" || Date.parse(next.incoming) > Date.parse(previous.incoming));
}
