import Link from "next/link";
import { instance } from "@config/instance";
import { eraseNotice, type SeriesPending } from "@/modules/houses";
import { textLinkClass } from "@/modules/ui";
import { shortDate } from "../../../../casas/format";

/** A trilha de uma pessoa na lista: o que pede atenção de quem confere e o caminho. Sem `data`, ela já passou da trilha. */
export function TrailSummary({ href, name, data }: Readonly<{ href: string; name: string; data?: SeriesPending | null }>) {
  const trail = instance.series.trail.text;
  const eraseAt = eraseNotice(data?.eraseAt ?? null);
  return (
    <div className="flex flex-col gap-1 text-base">
      {data?.overdue && <p>{trail.memberOverdue}</p>}
      {data && !data.hasVideo && <p>{trail.memberNoVideo}</p>}
      {eraseAt && <p className="font-semibold">{trail.reviewBy.replace("{date}", shortDate(eraseAt))}</p>}
      <Link href={href} className={`${textLinkClass()} inline-flex min-h-11 items-center self-start`}>
        {data?.delivered ? trail.reviewPending.replace("{count}", String(data.delivered)) : trail.reviewNone}
        <span className="sr-only">: {name}</span>
      </Link>
    </div>
  );
}
