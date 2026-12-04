import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readPersonHistory, type HistoryPeriod } from "@/modules/teams";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.personHistory.title, robots: { index: false, follow: false } };

const text = instance.personHistory;
const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
// Fora do escopo vem só o dia (AAAA-MM-DD): formata sem passar por Date, que leria meia-noite UTC e mostraria o dia anterior.
const dayOnly = (ymd: string) => ymd.split("-").reverse().join("/");

function Period({ period }: Readonly<{ period: HistoryPeriod }>) {
  if (!period.inScope) {
    const when = text.period.replace("{from}", dayOnly(period.joinedOn)).replace("{to}", period.leftOn ? dayOnly(period.leftOn) : text.current);
    return (
      <li className={cardClass()} data-testid="history-period" data-in-scope="false">
        <p className="text-lg font-semibold">{text.otherTeam}</p>
        <p className="text-base text-ink-muted">{when}</p>
      </li>
    );
  }
  const when = text.period.replace("{from}", day(period.joinedAt)).replace("{to}", period.leftAt ? day(period.leftAt) : text.current);
  return (
    <li className={cardClass()} data-testid="history-period" data-in-scope="true">
      <p className="text-lg font-semibold break-words">{period.unit}</p>
      <p className="text-base text-ink-muted">{when}</p>
      {period.reason && (
        <p className="text-base">
          {text.reasonLabel}: {text.reasons[period.reason]}
        </p>
      )}
      <p className="text-base break-words">
        {text.spokespersonsLabel}: {period.spokespersons.length === 0 ? text.noSpokesperson : period.spokespersons.map((n) => n ?? text.unnamed).join(", ")}
      </p>
    </li>
  );
}

// Histórico de equipes de uma pessoa (#69): só para a coordenação com escopo sobre alguma unidade do histórico; quem não
// pode recebe 404 (o banco responde 42501). O [id] é o uuid da pessoa; outro formato também dá 404, sem ir ao banco.
export default async function PersonHistoryPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const history = await readPersonHistory(client, id, decryptField);
  if (!history.ok && history.error !== "failed") notFound();
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {!history.ok ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : history.periods.length === 0 ? (
        <p className="text-lg text-ink-muted">{text.empty}</p>
      ) : (
        <ol className="flex flex-col gap-3" data-testid="history">
          {/* A ordem vem do banco (por data); o índice basta como chave e não depende das datas. */}
          {history.periods.map((period, index) => (
            <Period key={index} period={period} />
          ))}
        </ol>
      )}
      <Link href="/coordenacao/pessoas" className={`${textLinkClass()} self-center`}>
        {instance.skills.search.title}
      </Link>
    </PageShell>
  );
}
