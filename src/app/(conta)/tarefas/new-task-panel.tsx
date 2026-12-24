// "+ Nova tarefa" em "Coordeno" (#719): quem conduz escolhe a missão e cria ali mesmo. São dois passos porque os responsáveis
// possíveis dependem da equipe da missão, e assim funciona sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { counterValue, type TeamWork } from "@/modules/team-work";
import { buttonClass, noticeClass, textLinkClass } from "@/modules/ui";
import { TASKS_PATH } from "@/server/auth/routes";
import { CreateTaskForm, NoMembers } from "./create-parts";
import { dateBr, Field, inputClass } from "./forms";
import { placePath, type TaskPlace } from "./place";
import { SidePanel } from "./side-panel";

const text = instance.teamWork;
const words = text.newTaskPanel;
export const NEW_TASK_ID = "nova-tarefa";

export type MissionOption = Readonly<{ id: string; title: string; dueOn: string; teamId: string; teamName: string }>;

export function NewTaskLink({ place }: Readonly<{ place: TaskPlace }>) {
  return (
    <Link id={NEW_TASK_ID} href={placePath({ ...place, task: undefined, create: "1" })} scroll={false} className={`${buttonClass("primary", "md")} w-fit`}>
      <span aria-hidden="true">+ </span>
      {text.newTask}
    </Link>
  );
}

function ChooseMission({ missions, place }: Readonly<{ missions: readonly MissionOption[]; place: TaskPlace }>) {
  const teams = [...new Map(missions.map((mission) => [mission.teamId, mission.teamName]))].toSorted((a, b) => a[1].localeCompare(b[1], "pt-BR"));
  return (
    <form action={TASKS_PATH} className="flex min-w-0 flex-col gap-3">
      <input type="hidden" name="aba" value="coordeno" />
      {place.only && <input type="hidden" name="so" value={counterValue(place.only)} />}
      <Field label={text.forMeMission}>
        <select name="nova" required defaultValue="" className={inputClass}>
          <option value="" disabled>
            {text.choose}
          </option>
          {teams.map(([id, name]) => (
            <optgroup key={id} label={name}>
              {missions
                .filter((mission) => mission.teamId === id)
                .map((mission) => (
                  <option key={mission.id} value={mission.id}>
                    {mission.title}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </Field>
      <button type="submit" className={buttonClass("primary", "md")}>
        {words.next}
      </button>
    </form>
  );
}

/** `mission`: a escolhida; sem ela, o primeiro passo. `team` nulo com a missão escolhida: a leitura falhou. */
export function NewTaskPanel({ missions, mission, team, me, place }: Readonly<{ missions: readonly MissionOption[]; mission?: MissionOption; team: TeamWork | null; me: string; place: TaskPlace }>) {
  const members = team?.people.filter((person) => person.isMember) ?? [];
  return (
    <SidePanel title={text.newTask} place={place} returnTo={NEW_TASK_ID} testId="new-task-panel">
      {missions.length === 0 ? (
        <p className="text-base">{words.noMission}</p>
      ) : !mission ? (
        <ChooseMission missions={missions} place={place} />
      ) : (
        <>
          <div className="flex min-w-0 flex-col">
            <p className="text-base font-semibold break-words">{mission.title}</p>
            <p className="text-base break-words text-ink-muted">{words.missionLine.replace("{team}", () => mission.teamName).replace("{date}", dateBr(mission.dueOn))}</p>
            {missions.length > 1 && (
              <Link href={placePath({ ...place, create: "1" })} scroll={false} className={`${textLinkClass()} w-fit`}>
                {words.change}
              </Link>
            )}
          </div>
          {!team ? (
            <p role="alert" className={noticeClass("error")}>
              {text.errors.failed}
            </p>
          ) : members.length === 0 ? (
            <NoMembers teamId={team.id} />
          ) : (
            <CreateTaskForm missionId={mission.id} people={members} canRun={team.canRun} me={me} back={place} />
          )}
        </>
      )}
    </SidePanel>
  );
}
