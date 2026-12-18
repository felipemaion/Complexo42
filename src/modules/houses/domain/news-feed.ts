// O que a área única de novidades da página inicial mostra (#307, ADR 0022). Primeiro, os avisos derivados do estado,
// sem duplicar estado (cada um some quando o estado muda): a atividade da Nacional por entregar, a troca de equipe e a
// troca de casa. Depois, as novidades publicadas que a pessoa ainda não marcou como lidas, as mais novas primeiro.
// Função pura: o que vem do banco entra tipado; o link passa de novo pela regra antes de virar `href`.

export type NewsItem = { id: string; title: string; body: string; link: string | null; publishedAt: string };
/** A atividade da Nacional ainda por entregar (#527), só o que o aviso mostra. */
export type NationalPending = { id: string; title: string; dueOn: string };
export type TeamSwapNotice = "open" | "pending";
export type NewsEntry =
  | { kind: "national"; activities: readonly NationalPending[] | null }
  | { kind: "team_swap"; state: TeamSwapNotice }
  | { kind: "house_window" }
  | { kind: "messages"; count: number }
  /** Remanejamento recente (#743, ADR 0028): a unidade nova e a data, sem quem remanejou. */
  | { kind: "relocation"; unit: string; at: string }
  | ({ kind: "news" } & NewsItem);

type FeedInput = {
  /** As da Nacional por entregar; `null` se a leitura falhou (o aviso diz a falha em vez de sumir). */
  national: readonly NationalPending[] | null;
  teamSwap: TeamSwapNotice | null;
  windowOpen: boolean;
  /** Mensagens diretas não lidas (ADR 0023); zero não avisa. */
  unreadMessages?: number;
  /** O último remanejamento dos últimos 14 dias; nulo, sem aviso. */
  relocation?: { unit: string; at: string } | null;
  items: readonly NewsItem[];
};

/** O teto de novidades publicadas na página inicial. */
export const newsFeedLimit = 5;

// A mesma regra do banco (20261128340000): só https, domínio com ponto e sufixo de letras, sem usuário nem espaço.
const LINK = /^https:\/\/([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(:[0-9]{1,5})?(\/[^\s<>"]*)?$/i;

/** O link só se for https com domínio válido; qualquer outra coisa vira `null` (a novidade continua, sem o link). */
export function safeNewsLink(link: string | null): string | null {
  return link !== null && link.length <= 300 && LINK.test(link) ? link : null;
}

export function buildNewsFeed({ national, teamSwap, windowOpen, unreadMessages = 0, relocation = null, items }: FeedInput): NewsEntry[] {
  const derived: NewsEntry[] = [
    ...(relocation ? [{ kind: "relocation" as const, unit: relocation.unit, at: relocation.at }] : []),
    ...(unreadMessages > 0 ? [{ kind: "messages" as const, count: unreadMessages }] : []),
    ...(national === null || national.length > 0 ? [{ kind: "national" as const, activities: national }] : []),
    ...(teamSwap ? [{ kind: "team_swap" as const, state: teamSwap }] : []),
    ...(windowOpen ? [{ kind: "house_window" as const }] : []),
  ];
  const published = items.slice(0, newsFeedLimit).map((item): NewsEntry => ({ kind: "news", ...item, link: safeNewsLink(item.link) }));
  return [...derived, ...published];
}
