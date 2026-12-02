import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { readManagedTeams } from "@/modules/teams";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { createTeamAction } from "./actions";

export const metadata: Metadata = { title: instance.teams.title };

const errorKeys = ["invalid", "forbidden", "not_member", "failed"] as const;

// Equipes da coordenação (#28, #29): criar e abrir. Quem não tem papel de monitor ou gestor recebe 404. Conforto, não
// segurança (R15): `create_team` e as demais funções conferem o escopo no banco.
export default async function TeamsPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { parents, teams } = await readManagedTeams(client, user.id);
  if (parents.length === 0 && teams.length === 0) notFound();
  const query = await searchParams;
  const text = instance.teams;
  const error = errorKeys.find((key) => key === query.erro);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {query.ok === "arquivada" && (
        <p role="status" className={noticeClass("success")}>
          {text.done.archived}
        </p>
      )}
      {parents.length === 0 ? (
        <p className={noticeClass("info")}>{text.parentsEmpty}</p>
      ) : (
        <form action={createTeamAction} className={cardClass()}>
          <h2 className="text-xl font-bold">{text.createTitle}</h2>
          <div className="flex flex-col gap-2">
            <label htmlFor="team-parent" className="text-lg font-bold">
              {text.parentLabel}
            </label>
            <select id="team-parent" name="pai" required className={fieldClass()}>
              {parents.map((parent) => (
                <option key={parent.id} value={parent.id}>
                  {parent.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="team-name" className="text-lg font-bold">
              {text.nameLabel}
            </label>
            <input id="team-name" name="nome" type="text" required minLength={2} maxLength={80} autoComplete="off" className={fieldClass()} />
          </div>
          <button type="submit" className={buttonClass("primary", "lg")}>
            {text.createButton}
          </button>
        </form>
      )}
      <section aria-labelledby="teams-list" className="flex flex-col gap-3">
        <h2 id="teams-list" className="text-xl font-bold">
          {text.listTitle}
        </h2>
        {teams.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.empty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {teams.map((team) => (
              <li key={team.id} className={cardClass()} data-testid="team-item">
                <p className="text-lg font-bold">{team.name}</p>
                {team.parentName && <p className="text-base text-ink-muted">{text.inUnit.replace("{unit}", team.parentName)}</p>}
                <Link href={`/coordenacao/equipes/${team.id}`} className={buttonClass("secondary", "md")} aria-label={`${text.openLink}: ${team.name}`}>
                  {text.openLink}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
