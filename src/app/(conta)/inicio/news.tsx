import Link from "next/link";
import { instance } from "@config/instance";
import { courseWhen } from "@/modules/activities";
import type { NewsEntry } from "@/modules/houses";
import { TASKS_PATH } from "@/server/auth/routes";
import { buttonClass, cardClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";
import { Worth } from "../pontos/parts";
import { markNewsReadAction } from "./actions";

const text = instance.news;
const TEAM_SWAP_PATH = "/tarefas/troca-de-equipe";
const link = `${textLinkClass()} -ml-2 self-start justify-start text-left break-words`;

function brDate(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

// A área única de novidades da página inicial (#307, ADR 0022). Só apresentação: o que mostrar e em que ordem vem de
// `buildNewsFeed`. Primeiro os avisos derivados do estado (somem sozinhos quando o estado muda), depois as publicadas
// não lidas, cada uma com "Marcar como lida". Texto puro (o React escapa); link só https que passou pela regra.
export function NewsArea({ entries }: Readonly<{ entries: readonly NewsEntry[] }>) {
  if (entries.length === 0) return null;
  return (
    <section id="novidades" aria-labelledby="news-title" className={cardClass()} data-testid="news">
      <h2 id="news-title" className="text-xl font-bold">
        {text.title}
      </h2>
      <ul className="flex flex-col gap-5">
        {entries.map((entry) => (
          <Entry key={entry.kind === "news" ? entry.id : entry.kind} entry={entry} />
        ))}
      </ul>
    </section>
  );
}

function Entry({ entry }: Readonly<{ entry: NewsEntry }>) {
  switch (entry.kind) {
    case "national": {
      const activities = instance.activities;
      // Sem a leitura, avisa: sumir diria que a Nacional não pediu nada.
      if (entry.activities === null) {
        return (
          <li>
            <p role="alert" className={noticeClass("error")}>
              {activities.errors.load}
            </p>
          </li>
        );
      }
      return (
        <li className="flex flex-col gap-2 border-l-8 border-l-primary-ink pl-4" data-testid="national-activities">
          <h3 className="text-lg font-semibold">{activities.nationalCardTitle}</h3>
          <ul className="flex flex-col gap-1">
            {entry.activities.map((activity) => (
              <li key={activity.id} className="text-lg break-words">
                <strong>{activity.title}</strong> · {instance.teamWork.dueOn.replace("{date}", activity.dueOn.split("-").toReversed().join("/"))}
              </li>
            ))}
          </ul>
          <Link href={TASKS_PATH} className={`${buttonClass("primary", "md")} self-start`}>
            {activities.nationalCardLink}
          </Link>
        </li>
      );
    }
    case "team_swap":
      return (
        <li className="flex flex-col gap-1" data-testid="home-team-swap">
          <p className="text-lg text-ink-muted">{entry.state === "pending" ? instance.teamSwap.homePending : instance.teamSwap.homeOpen}</p>
          <Link href={TEAM_SWAP_PATH} className={link}>
            {instance.teamSwap.menuLink}
          </Link>
        </li>
      );
    case "messages": {
      const messages = instance.messages;
      return (
        <li className="flex flex-col gap-1" data-testid="home-unread-messages">
          <p className="text-lg">{entry.count === 1 ? messages.unreadOne : messages.unreadMany.replace("{count}", String(entry.count))}</p>
          <Link href="/mensagens" className={link}>
            {messages.unreadLink}
          </Link>
        </li>
      );
    }
    case "relocation":
      return (
        <li className="flex flex-col gap-1" data-testid="news-relocation">
          <p className="text-lg font-semibold">{instance.relocation.homeCard.replace("{unit}", entry.unit)}</p>
          <p className="text-lg text-ink-muted">{instance.relocation.homeCardHint.replace("{date}", brDate(entry.at))}</p>
        </li>
      );
    case "house_window":
      return (
        <li className="flex flex-col gap-1" data-testid="news-house-window">
          <h3 className="text-lg font-semibold">{text.windowOpenTitle}</h3>
          <p className="text-lg text-ink-muted">{text.windowOpenBody}</p>
          <Link href="/casa" className={link}>
            {text.windowOpenLink}
          </Link>
        </li>
      );
    case "courses": {
      const courses = instance.courses;
      return (
        <li className="flex flex-col gap-2" data-testid="news-courses">
          <h3 className="text-lg font-semibold">{courses.newsTitle}</h3>
          <p className="text-lg text-ink-muted">{courses.newsHint}</p>
          <ul className="flex flex-col gap-3">
            {entry.courses.map((course) => {
              const when = course.startsAt && course.endsAt ? courseWhen(course.startsAt, course.endsAt) : null;
              const house = instance.houses.find((h) => h.id === course.house)?.name;
              return (
                <li key={course.id} className="flex min-w-0 flex-col">
                  <Link href={`/casa#curso-${course.id}`} className={link}>
                    {course.title}
                  </Link>
                  {house && <p className="text-base">{courses.fromHouse.replace("{house}", house)}</p>}
                  <p className="text-base">
                    {when
                      ? `${courses.formats[course.format]} · ${courses.when}`.replace("{date}", when.date).replace("{start}", when.start).replace("{end}", when.end)
                      : courses.newsVideo.replace("{date}", course.dueOn.split("-").toReversed().join("/"))}
                  </p>
                  {course.place && <p className="text-base break-words">{courses.place.replace("{place}", () => course.place ?? "")}</p>}
                  <Worth points={course.points} badge={course.badgeName} />
                </li>
              );
            })}
          </ul>
          {entry.more > 0 && (
            <Link href="/casa#cursos" className={link}>
              {courses.newsMore.replace("{count}", String(entry.more))}
            </Link>
          )}
        </li>
      );
    }
    case "news":
      return (
        <li className="flex flex-col gap-2 border-t border-line pt-4" data-testid="news-item">
          <h3 className="text-lg font-semibold break-words">{entry.title}</h3>
          <p className="text-base text-ink-muted">{text.publishedOn.replace("{date}", brDate(entry.publishedAt))}</p>
          <p className="text-lg break-words">{entry.body}</p>
          <div className="flex flex-wrap items-center gap-3">
            {entry.link && (
              <a href={entry.link} target="_blank" rel="noopener noreferrer" className={link}>
                {text.linkLabel}
              </a>
            )}
            <form action={markNewsReadAction}>
              <input type="hidden" name="id" value={entry.id} />
              <SubmitButton className={buttonClass("secondary", "md")} pendingLabel={text.markReadSaving} aria-label={`${text.markRead}: ${entry.title}`}>
                {text.markRead}
              </SubmitButton>
            </form>
          </div>
        </li>
      );
  }
}
