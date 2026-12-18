import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readTeamMemberActivities } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { readTeamWork } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { dateBr, OverdueMark } from "../../../forms";

const text = instance.activities;

export const metadata: Metadata = { title: text.teamLink };

const houseName = (key: string) => instance.houses.find((house) => house.id === key)?.name ?? key;

// As atividades dos membros atuais (#704, ADR 0021 §7), por pessoa. Só para quem conduz a equipe: o 404 é conforto (R15),
// o banco devolve vazio para os demais.
export default async function TeamActivitiesPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  if (!team?.canRun) notFound();
  const rows = await readTeamMemberActivities(client, team.id);
  const people = team.people.flatMap((person) => {
    const items = rows?.filter((row) => row.personId === person.id) ?? [];
    return items.length === 0 ? [] : [{ ...person, items }];
  });
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{text.teamLink}</h1>
      <p className="text-lg break-words">{team.name}</p>
      <p className="text-base text-ink-muted">{text.teamHint}</p>
      {rows === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.load}
        </p>
      ) : people.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.teamEmpty}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-4">
          {people.map((person) => (
            <li key={person.id} className={`${cardClass()} min-w-0`} data-testid="member-activities">
              <h2 className="text-xl font-bold break-words">{person.name ?? text.unnamed}</h2>
              <ul className="flex min-w-0 flex-col gap-3">
                {person.items.map((item) => (
                  <li key={item.activityId} className="flex min-w-0 flex-col gap-1 border-t border-line pt-3">
                    <span className="self-start rounded-control border-2 border-line bg-soft px-2 text-base font-semibold">
                      {text.teamOrigins[item.origin].replace("{house}", () => houseName(item.house ?? ""))}
                      {!item.required && ` · ${instance.courses.optional}`}
                    </span>
                    <p className="text-lg font-semibold break-words">{item.title}</p>
                    {/* O curso aberto de outra casa é optativo para o membro: não atrasa (#740). */}
                    {item.required && <OverdueMark dueOn={item.dueOn} status={item.response} />}
                    <p className="text-base break-words text-ink-muted">
                      {text.responses[item.response ?? "todo"]} · {instance.teamWork.dueOn.replace("{date}", dateBr(item.dueOn))}
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {team.name}
      </Link>
    </PageShell>
  );
}
