import Link from "next/link";
import { instance } from "@config/instance";
import type { Activity } from "@/modules/activities";
import { TASKS_PATH } from "@/server/auth/routes";
import { buttonClass, cardClass, noticeClass } from "@/modules/ui";

// O destaque da Nacional no Início (#527): só o que a pessoa ainda não entregou.
export function NationalCard({ activities }: Readonly<{ activities: readonly Activity[] | null }>) {
  const text = instance.activities;
  // Sem a leitura, avisa: sumir diria que a Nacional não pediu nada.
  if (activities === null) {
    return (
      <p role="alert" className={noticeClass("error")}>
        {text.errors.load}
      </p>
    );
  }
  if (activities.length === 0) return null;
  return (
    <section aria-labelledby="national" className={`${cardClass()} border-l-8 border-l-primary-ink`} data-testid="national-activities">
      <h2 id="national" className="text-xl font-bold">
        {text.nationalCardTitle}
      </h2>
      <ul className="flex flex-col gap-1">
        {activities.map((activity) => (
          <li key={activity.id} className="text-lg break-words">
            <strong>{activity.title}</strong> · {instance.teamWork.dueOn.replace("{date}", activity.dueOn.split("-").toReversed().join("/"))}
          </li>
        ))}
      </ul>
      <Link href={TASKS_PATH} className={buttonClass("primary", "lg")}>
        {text.nationalCardLink}
      </Link>
    </section>
  );
}
