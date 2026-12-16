// Posições do cronograma (Gantt) de uma missão, em pixels, para a tela desenhar em HTML e SVG sem biblioteca. Puro:
// recebe as linhas já ordenadas por `scheduleTasks` e a escala; não sabe de cor, texto nem situação.
import { addDays, daysBetween, mondayOf } from "./schedule";

/** Uma linha de `scheduleTasks`: `threatenedBy` diz quais setas são de conflito, pela mesma regra do prazo em risco. */
export type GanttRow = Readonly<{ task: Readonly<{ id: string; dueOn: string; dependsOn: readonly string[] }>; start: string; threatenedBy: readonly string[] }>;

export type GanttScale = Readonly<{
  dayWidthPx: number;
  rowHeightPx: number;
  barHeightPx: number;
  /** A faixa das datas, acima da primeira linha. */
  headerHeightPx: number;
  /** Quanto a seta anda na horizontal antes de dobrar. */
  arrowGapPx: number;
  /** Largura mínima desenhada: a tarefa de um dia não vira um ponto. O eixo e as setas acompanham. */
  minBarWidthPx?: number;
}>;

export type GanttBar = Readonly<{ id: string; row: number; x: number; y: number; width: number; height: number }>;
export type GanttArrow = Readonly<{
  from: string;
  to: string;
  /** Pontos de uma linha em cotovelos, do fim da anterior ao começo da seguinte. */
  points: (readonly [number, number])[];
  /** A anterior ameaça o prazo da seguinte (`threatenedBy`). */
  isConflict: boolean;
}>;

export type GanttLayout = Readonly<{
  firstDay: string;
  lastDay: string;
  width: number;
  height: number;
  weeks: Readonly<{ date: string; x: number }>[];
  bars: GanttBar[];
  arrows: GanttArrow[];
  todayX: number;
  missionDueX: number;
}>;

const DAYS_FROM_MONDAY_TO_SUNDAY = 6;

function arrowPoints(from: GanttBar, to: GanttBar, scale: GanttScale): (readonly [number, number])[] {
  const startX = from.x + from.width;
  const startY = from.y + from.height / 2;
  const endX = to.x;
  const endY = to.y + to.height / 2;
  const gap = scale.arrowGapPx;
  if (endX - startX >= 2 * gap) return [[startX, startY], [startX + gap, startY], [startX + gap, endY], [endX, endY]];
  // Sem espaço para dobrar uma vez: vai até a divisa da linha de destino (a de cima; a de baixo se o destino vier
  // antes), volta para antes da barra e entra pela esquerda.
  const rowTop = scale.headerHeightPx + to.row * scale.rowHeightPx;
  const turnY = to.row > from.row ? rowTop : rowTop + scale.rowHeightPx;
  return [[startX, startY], [startX + gap, startY], [startX + gap, turnY], [endX - gap, turnY], [endX - gap, endY], [endX, endY]];
}

/** O eixo vai da segunda-feira antes do primeiro dia ao domingo depois do último, contando hoje e o prazo da missão. */
export function ganttLayout(rows: readonly GanttRow[], dates: Readonly<{ today: string; missionDue: string }>, scale: GanttScale): GanttLayout {
  const allDays = [dates.today, dates.missionDue, ...rows.flatMap((r) => [r.start, r.task.dueOn])].toSorted();
  const firstDay = mondayOf(allDays[0] ?? dates.today);
  const lastDay = addDays(mondayOf(allDays.at(-1) ?? dates.today), DAYS_FROM_MONDAY_TO_SUNDAY);
  const xOf = (date: string): number => daysBetween(firstDay, date) * scale.dayWidthPx;
  const dayCount = daysBetween(firstDay, lastDay) + 1;

  const bars = rows.map((r, row): GanttBar => ({
    id: r.task.id,
    row,
    x: xOf(r.start),
    y: scale.headerHeightPx + row * scale.rowHeightPx + (scale.rowHeightPx - scale.barHeightPx) / 2,
    width: Math.max((daysBetween(r.start, r.task.dueOn) + 1) * scale.dayWidthPx, scale.minBarWidthPx ?? 0),
    height: scale.barHeightPx,
  }));
  const barById = new Map(bars.map((b) => [b.id, b]));

  const arrows = rows.flatMap((r) =>
    r.task.dependsOn.flatMap((fromId): GanttArrow[] => {
      const fromBar = barById.get(fromId);
      const toBar = barById.get(r.task.id);
      if (!fromBar || !toBar) return [];
      return [{ from: fromId, to: r.task.id, points: arrowPoints(fromBar, toBar, scale), isConflict: r.threatenedBy.includes(fromId) }];
    }),
  );

  const weeks = Array.from({ length: dayCount / 7 }, (_, index) => {
    const date = addDays(firstDay, index * 7);
    return { date, x: xOf(date) };
  });

  return {
    firstDay,
    lastDay,
    width: Math.max(dayCount * scale.dayWidthPx, ...bars.map((b) => b.x + b.width)),
    height: scale.headerHeightPx + rows.length * scale.rowHeightPx,
    weeks,
    bars,
    arrows,
    todayX: xOf(dates.today),
    missionDueX: xOf(dates.missionDue) + scale.dayWidthPx,
  };
}
