// Peças da aba Tarefas para quem coordena e para "+ Tarefa para mim" (#673). Tudo funciona sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import type { TeamOverview } from "@/modules/team-work";
import { buttonClass, fieldClass, textLinkClass } from "@/modules/ui";
import { TASKS_PATH, TASKS_SCHEDULE_PATH, teamWorkPath } from "@/server/auth/routes";
import { Field, Hidden } from "./forms";
import { KeptForm, KeptSubmit } from "./kept-form";

const text = instance.teamWork;
/** No celular, as três abas cabem em uma linha a partir de 360 px: sem número (pode ter três dígitos), sem vão e com menos margem. */
const tabClass = "flex min-h-11 items-center border-b-2 px-1.5 font-semibold whitespace-nowrap no-underline sm:px-3";

export type TaskTab = "mine" | "run" | "schedule";

/** "Coordeno" só para quem coordena; "Cronograma" só com missão aberta para mostrar. */
export function TaskTabs({ current, mine, coordinated, hasMissions }: Readonly<{ current: TaskTab; mine: number; coordinated: number; hasMissions: boolean }>) {
  const tabs = [
    { key: "mine", href: TASKS_PATH, label: text.tabMine, count: mine, isShown: true },
    { key: "run", href: `${TASKS_PATH}?aba=coordeno`, label: text.tabRun, count: coordinated, isShown: coordinated > 0 },
    { key: "schedule", href: TASKS_SCHEDULE_PATH, label: text.tabSchedule, count: null, isShown: hasMissions },
  ].filter((tab) => tab.isShown);
  return (
    <nav aria-label={text.tabsLabel}>
      <ul className="flex flex-wrap border-b border-line sm:gap-2">
        {tabs.map((tab) => (
          <li key={tab.href}>
            <Link href={tab.href} aria-current={tab.key === current ? "page" : undefined} className={`${tabClass} ${tab.key === current ? "border-primary text-primary-ink" : "border-transparent text-ink-muted hover:text-ink"}`}>
              <span>
                {tab.label}
                {tab.count !== null && <span className="hidden sm:inline"> ({tab.count})</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function RunTeams({ teams }: Readonly<{ teams: readonly TeamOverview[] }>) {
  return (
    <>
      <Link href="/coordenacao/missoes" className={`${textLinkClass()} self-start`}>
        {instance.coordination.missions.fromTasks}
      </Link>
      <ul className="flex flex-col gap-3">
      {teams.map((team) => (
        <li key={team.id} className="flex min-w-0 flex-col gap-1 rounded-card border border-line bg-surface p-4" data-testid="run-team">
          <h3 className="text-lg font-bold break-words">
            <Link href={teamWorkPath(team.id)} className="flex min-h-target items-center underline decoration-line underline-offset-4">
              {team.name}
            </Link>
          </h3>
          {team.parentName && <p className="text-base break-words text-ink-muted">{team.parentName}</p>}
          <p className="text-base text-ink-muted">{text.runSummary.replace("{missions}", String(team.missions)).replace("{tasks}", String(team.tasks))}</p>
          {team.toApprove > 0 && <p className="text-base font-semibold">{text.runToApprove.replace("{count}", String(team.toApprove))}</p>}
        </li>
      ))}
      </ul>
    </>
  );
}

/** "+ Tarefa para mim": a pessoa é a responsável; a função do banco confere que ela é membro da equipe da missão (R15). */
export function TaskForMe({ userId, missions, open, mine, mission }: Readonly<{ userId: string; missions: readonly { id: string; label: string }[]; open: boolean; mine: string; mission?: string }>) {
  if (missions.length === 0) return <p className="text-base text-ink-muted">{text.forMeNoMission}</p>;
  return (
    <details className="min-w-0" open={open} data-testid="task-for-me">
      <summary className={`${buttonClass("secondary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
        <span aria-hidden="true">+</span>
        {text.forMe}
      </summary>
      {/* A chave são os ids da lista, e não o tamanho: nasceu uma tarefa, o formulário volta vazio e sem aviso. */}
      <KeptForm key={`${mission ?? ""}:${mine}`} errors={text.errors} className="flex flex-col gap-3 pt-3">
        <Hidden action="create_task" back={{ mission }} />
        <input type="hidden" name="pessoa" value={userId} />
        <Field label={text.forMeMission}>
          <select name="alvo" required className={fieldClass()} defaultValue={mission ?? (missions.length === 1 ? missions[0]!.id : "")}>
            <option value="" disabled>
              {text.choose}
            </option>
            {missions.map((mission) => (
              <option key={mission.id} value={mission.id}>
                {mission.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={text.titleLabel}>
          <input name="titulo" required pattern=".*\S.*" minLength={3} maxLength={120} className={fieldClass()} />
        </Field>
        <Field label={text.dueLabel}>
          <input type="date" name="prazo" required className={fieldClass()} />
        </Field>
        <p className="text-base text-ink-muted">{text.noPersonalData}</p>
        <KeptSubmit className={buttonClass("primary", "md")} pendingLabel={instance.activities.saving}>
          {text.createTask}
        </KeptSubmit>
      </KeptForm>
    </details>
  );
}
