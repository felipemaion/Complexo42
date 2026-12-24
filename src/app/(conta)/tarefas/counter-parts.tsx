// Os contadores no topo da aba Tarefas (#719): quantas pedem atenção e, com um toque, só elas na lista. São links:
// funcionam sem JavaScript e pelo teclado. A palavra diz o que o número é; a cor só reforça.
import Link from "next/link";
import { instance } from "@config/instance";
import { counterValue, type CounterCounts, type TaskCounter } from "@/modules/team-work";
import { textLinkClass } from "@/modules/ui";
import { tasksPath } from "@/server/auth/routes";

const words = instance.teamWork.counters;
const boxClass = "flex min-h-target items-center gap-2 rounded-control border-2 px-2.5 text-base font-semibold sm:px-4";

const labelOf = (counter: TaskCounter, count: number) => (counter === "overdue" && count === 1 ? words.overdueOne : words[counter]);

/** `place`: a aba e a missão em que a pessoa está. O contador zerado não aparece, salvo se for o que está filtrando. */
export function TaskCounters({ counts, offered, current, place }: Readonly<{ counts: CounterCounts; offered: readonly TaskCounter[]; current?: TaskCounter; place: Readonly<{ aba?: string; missao?: string }> }>) {
  const shown = offered.filter((counter) => counts[counter] > 0 || counter === current);
  if (shown.length === 0) return null;
  return (
    <nav aria-label={words.title} className="flex min-w-0 flex-wrap items-center gap-2" data-testid="task-counters">
      {shown.map((counter) => {
        const count = counts[counter];
        const isCurrent = counter === current;
        return (
          <Link
            key={counter}
            href={tasksPath(isCurrent ? place : { ...place, so: counterValue(counter) })}
            aria-current={isCurrent ? "true" : undefined}
            className={`${boxClass} no-underline ${isCurrent ? "border-primary bg-soft" : "border-line bg-surface hover:border-ink-muted"}`}
          >
            <span className={`text-xl font-bold ${count > 0 && counter === "overdue" ? "text-danger" : ""}`}>{count}</span> {labelOf(counter, count)}
          </Link>
        );
      })}
      {current && (
        <Link href={tasksPath(place)} className={textLinkClass()}>
          {words.all}
        </Link>
      )}
    </nav>
  );
}
