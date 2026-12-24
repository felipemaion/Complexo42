// Presença de um curso presencial (#741), para quem o conduz; os outros recebem 404. Um formulário só, sem JavaScript.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readAttendanceList, readHouseCourses } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { buttonClass, cardClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { saveAttendanceAction } from "./actions";

const text = instance.courses.attendance;

export const metadata: Metadata = { title: text.title };

export default async function AttendancePage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { id } = await params;
  const query = await searchParams;
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const list = await readAttendanceList(client, id);
  if (list === null) notFound();
  const course = (await readHouseCourses(client))?.find((c) => c.id === id);
  const failure = query.erro === "forbidden" || query.erro === "invalid" ? text.errors[query.erro] : query.erro ? text.errors.failed : undefined;
  const present = list.filter((p) => p.present === true).length;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {course && <p className="text-xl font-semibold break-words">{course.title}</p>}
      {query.ok === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.saved}
        </p>
      )}
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {failure}
        </p>
      )}
      <p className="max-w-prose text-lg text-ink-muted">{text.hint}</p>
      {list.length === 0 ? (
        <p className={noticeClass("info")}>{text.empty}</p>
      ) : (
        <form action={saveAttendanceAction} className={cardClass()}>
          <input type="hidden" name="curso" value={id} />
          <p className="text-lg font-semibold">{text.count.replace("{present}", String(present)).replace("{total}", String(list.length))}</p>
          <ul className="flex flex-col divide-y divide-line">
            {list.map((person) => (
              <li key={person.id} className="py-2">
                <fieldset className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <legend className="float-left text-lg break-words">{person.name ?? text.unreadableName}</legend>
                  <div className="flex clear-left flex-wrap gap-x-4">
                    {(["sim", "nao", ""] as const).map((value) => (
                      <label key={value} className="flex min-h-11 items-center gap-2 text-base">
                        <input
                          type="radio"
                          name={`presenca_${person.id}`}
                          value={value}
                          defaultChecked={value === (person.present === null ? "" : person.present ? "sim" : "nao")}
                          className="size-6 accent-primary"
                        />
                        {text.options[value === "" ? "none" : value]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </li>
            ))}
          </ul>
          <SubmitButton className={`${buttonClass("primary", "lg")} sm:w-auto sm:self-start`} pendingLabel={instance.activities.saving}>
            {text.save}
          </SubmitButton>
        </form>
      )}
      <Link href="/casa#cursos" className={`${textLinkClass()} self-center`}>
        {text.back}
      </Link>
    </PageShell>
  );
}
