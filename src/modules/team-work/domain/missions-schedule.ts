// O cronograma de todas as missões juntas (#719, ADR 0024 §5): um eixo só, em porcentagem da largura, para caber na tela
// sem rolar para o lado. Regras puras de tela (R15).
import { missionSummary, type MissionSummary } from "./mission-view";
import type { OpenMission } from "./missions-overview";
import { addDays, daysBetween, mondayOf, scheduleTasks, type PlannedTask, type ScheduledTask } from "./schedule";

export type ScheduleTask = PlannedTask & Readonly<{ missionId: string; assigneeId: string | null }>;
/** Onde a barra fica no eixo, de 0 a 100. `isCutStart` e `isCutEnd`: ela continua além da borda. */
export type Span = Readonly<{ left: number; width: number; isCutStart: boolean; isCutEnd: boolean }>;
export type ScheduleAxis = Readonly<{ first: string; last: string; ticks: Readonly<{ date: string; left: number }>[]; today: number }>;
export type MissionGroup = Readonly<{ mission: OpenMission; summary: MissionSummary; entries: ScheduledTask<ScheduleTask>[]; start: string }>;
export type MissionsSchedule = Readonly<{ groups: MissionGroup[]; axis: ScheduleAxis }>;

/** O eixo não passa destes limites: com uma missão de prazo longe, a tarefa de poucos dias viraria um ponto. */
const MAX_PAST_DAYS = 28;
const MAX_FUTURE_DAYS = 84;
/** Até aqui, uma marca por semana; depois, uma por mês, para as datas não se encostarem. */
const MAX_WEEKLY_DAYS = 70;

const min = (a: string, b: string): string => (a < b ? a : b);
const max = (a: string, b: string): string => (a > b ? a : b);
const leftOf = (first: string, last: string, date: string): number => (daysBetween(first, date) / (daysBetween(first, last) + 1)) * 100;

function tickDates(first: string, last: string): string[] {
  const days = Array.from({ length: daysBetween(first, last) + 1 }, (_, index) => addDays(first, index));
  return days.filter((date, index) => (days.length <= MAX_WEEKLY_DAYS ? index % 7 === 0 : date.endsWith("-01")));
}

function scheduleAxis(groups: readonly MissionGroup[], today: string): ScheduleAxis {
  const starts = groups.map((group) => group.start);
  const ends = groups.flatMap((group) => [group.mission.dueOn, ...group.entries.map((entry) => entry.task.dueOn)]);
  const first = mondayOf(max(starts.reduce(min, today), addDays(today, -MAX_PAST_DAYS)));
  const last = addDays(mondayOf(min(ends.reduce(max, today), addDays(today, MAX_FUTURE_DAYS))), 6);
  return { first, last, ticks: tickDates(first, last).map((date) => ({ date, left: leftOf(first, last, date) })), today: leftOf(first, last, today) };
}

/** Do início ao fim do último dia, cortada nas bordas do eixo. Nulo quando fica toda fora dele: a data está no texto. */
export function spanOn(axis: ScheduleAxis, start: string, dueOn: string): Span | null {
  if (dueOn < axis.first || start > axis.last) return null;
  const left = leftOf(axis.first, axis.last, max(start, axis.first));
  return { left, width: leftOf(axis.first, axis.last, addDays(min(dueOn, axis.last), 1)) - left, isCutStart: start < axis.first, isCutEnd: dueOn > axis.last };
}

/** As missões por prazo, cada uma com as suas tarefas, no mesmo eixo. A missão começa na primeira tarefa; sem tarefa, só o dia do prazo. */
export function missionsSchedule(missions: readonly OpenMission[], tasks: readonly ScheduleTask[], today: string): MissionsSchedule {
  const groups = missions
    .toSorted((a, b) => a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title, "pt-BR"))
    .map((mission): MissionGroup => {
      const entries = scheduleTasks<ScheduleTask>(tasks.filter((task) => task.missionId === mission.id), today);
      return { mission, entries, summary: missionSummary(entries), start: entries.map((entry) => entry.start).reduce(min, mission.dueOn) };
    });
  return { groups, axis: scheduleAxis(groups, today) };
}
