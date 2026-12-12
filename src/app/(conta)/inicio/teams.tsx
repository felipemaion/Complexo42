import Link from "next/link";
import { instance } from "@config/instance";
import type { MyTask, TeamDigest } from "@/modules/team-work";
import { teamTaskPath, teamWorkPath } from "@/server/auth/routes";
import { cardClass, noticeClass, textLinkClass } from "@/modules/ui";
import { dateBr } from "../tarefas/forms";

const text = instance.teamWork;
const TEAM_SWAP_PATH = "/tarefas/troca-de-equipe";
// O link tem área de toque com recuo lateral: o recuo negativo alinha o texto dele com o resto do cartão.
const link = `${textLinkClass()} -ml-2 self-start justify-start text-left break-words`;

// "Minha equipe" no Início (#540; "Minhas equipes" só com duas ou mais): o dia a dia primeiro. Cada tarefa leva ao cartão dela na equipe, em um clique.
// Na janela de troca (#607), um aviso com o link para pedir; com pedido aguardando, o lembrete.
export function HomeTeams({ teams, swapNote = null }: Readonly<{ teams: TeamDigest<MyTask>[] | null; swapNote?: "open" | "pending" | null }>) {
  return (
    <section aria-labelledby="home-teams" className={cardClass()} data-testid="home-teams">
      <h2 id="home-teams" className="text-xl font-bold">
        {teams === null || teams.length <= 1 ? text.homeTeamTitle : text.teamsTitle}
      </h2>
      {teams === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      ) : teams.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.teamsEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-5">
          {teams.map((team) => (
            <li key={team.id} className="flex min-w-0 flex-col gap-2" data-testid="home-team">
              <h3 className="text-lg font-bold break-words">
                <Link href={teamWorkPath(team.id)} className={link}>
                  {team.name}
                </Link>
              </h3>
              <p className="text-base text-ink-muted">
                {team.openCount === 0 ? text.homeNoneOpen : team.openCount === 1 ? text.homeOpenOne : text.homeOpen.replace("{count}", String(team.openCount))}
              </p>
              {team.next.length > 0 && (
                <ul className="flex flex-col gap-3">
                  {team.next.map((task) => (
                    <li key={task.id} className="flex min-w-0 flex-col" data-testid="home-task">
                      <Link href={teamTaskPath(team.id, task.id)} className={link}>
                        {task.title}
                      </Link>
                      <span className="text-base text-ink-muted">
                        {text.status[task.status]} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {team.openCount > team.next.length && (
                <Link href={teamWorkPath(team.id)} className={link}>
                  {text.homeMore.replace("{count}", String(team.openCount))}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {swapNote && (
        <p className="flex flex-col gap-1 text-base" data-testid="home-team-swap">
          <span className="text-ink-muted">{swapNote === "pending" ? instance.teamSwap.homePending : instance.teamSwap.homeOpen}</span>
          <Link href={TEAM_SWAP_PATH} className={link}>
            {instance.teamSwap.menuLink}
          </Link>
        </p>
      )}
    </section>
  );
}
