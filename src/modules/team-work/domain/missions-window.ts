// Quais missões o cronograma de todas elas mostra (#836): a partir da semana atual, em páginas. As de prazo anterior que
// continuam abertas não somem: a tela diz quantas são e as mostra a pedido. Regra pura de tela (R15).
import type { OpenMission } from "./missions-overview";
import { mondayOf } from "./schedule";

export const MISSIONS_PAGE = 20;

/** `nextId`: a primeira missão, de cima para baixo, das que a próxima página traz; nulo quando já estão todas na tela. */
type Part = Readonly<{ total: number; shown: number; nextId: string | null }>;
/** `openId`: a que vem aberta. Fica a mesma quando chegam outras, para nada se fechar na mão da pessoa. */
export type MissionsWindow = Readonly<{ missions: OpenMission[]; openId: string | null; upcoming: Part; late: Part }>;

/** O número da URL, arredondado para páginas inteiras; qualquer outro valor é `undefined`. */
export function parseShown(value: string | undefined): number | undefined {
  if (!value || !/^\d{1,5}$/.test(value)) return undefined;
  return Math.ceil(Number(value) / MISSIONS_PAGE) * MISSIONS_PAGE || undefined;
}

/** `upcoming` e `late`: quantas de cada parte a pessoa já pediu. As antigas entram da mais recente para trás. */
export function missionsWindow(all: readonly OpenMission[], today: string, asked: Readonly<{ upcoming?: number; late?: number }> = {}): MissionsWindow {
  const sorted = all.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title, "pt-BR") || a.id.localeCompare(b.id));
  const monday = mondayOf(today);
  const late = sorted.filter((mission) => mission.dueOn < monday);
  const upcoming = sorted.filter((mission) => mission.dueOn >= monday);
  // Cabendo tudo em uma página, nada fica escondido; sem nenhuma desta semana em diante, as antigas são a lista.
  const lateFirst = sorted.length <= MISSIONS_PAGE || upcoming.length === 0 ? MISSIONS_PAGE : 0;
  const lateShown = Math.min(late.length, Math.max(asked.late ?? 0, lateFirst));
  const upcomingShown = Math.min(upcoming.length, Math.max(asked.upcoming ?? 0, MISSIONS_PAGE));
  const lateFrom = late.length - lateShown;
  const missions = [...late.slice(lateFrom), ...upcoming.slice(0, upcomingShown)];
  return {
    missions,
    openId: (upcoming[0] ?? late[Math.max(0, late.length - MISSIONS_PAGE)])?.id ?? null,
    upcoming: { total: upcoming.length, shown: upcomingShown, nextId: upcoming[upcomingShown]?.id ?? null },
    late: { total: late.length, shown: lateShown, nextId: lateFrom > 0 ? late[Math.max(0, lateFrom - MISSIONS_PAGE)]!.id : null },
  };
}
