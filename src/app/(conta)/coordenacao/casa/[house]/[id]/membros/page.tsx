import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { coordinationViewDeps, readHouseMembers, eraseNotice, readHouseSeries, readSeriesPending, sessionHouseClient, type SeriesPending } from "@/modules/houses";
import { screenAt } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, CloseDetailsButton, ConfirmDetails, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { shortDate } from "../../../../casas/format";
import { endHouseMembershipAction } from "./actions";
import { SeriesForm } from "./series-form";

const text = instance.coordination.houseMembers;

export const metadata: Metadata = { title: text.title };

// Membros da casa (#540, PR 7b), para quem coordena essa casa nesse território; os outros recebem 404. O banco recorta a
// lista pelo papel da tela (`house_members_in`); o contato fica no perfil de cada um (ADR 0010). Encerrar o vínculo
// (#702, ADR 0017) é em dois passos, e avisa quando a pessoa perde a coordenação; o banco decide e audita (R15).
export default async function HouseMembersPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ house: string; id: string }>; searchParams: Promise<{ encerrado?: string; erro?: string; serie?: string; erro_serie?: string }> }>) {
  const { house, id } = await params;
  const query = await searchParams;
  const endError = query.erro ? (lookupOwn(text.endErrors, query.erro) ?? text.endErrors.failed) : undefined;
  const seriesError = query.erro_serie ? (lookupOwn(instance.series.text.errors, query.erro_serie) ?? instance.series.text.errors.failed) : undefined;
  const { user, client: authClient } = await requireUserClient();
  const screenHref = `/coordenacao/casa/${house}/${id}`;
  const scope = screenAt(await readCoordinationScopes(authClient, user.id), screenHref);
  if (scope?.kind !== "house" || scope.houseKey === null) notFound();
  const houseKey = scope.houseKey;
  const client = await sessionHouseClient();
  if (!client) notFound();
  const members = await readHouseMembers(client, scope.houseKey, scope.unitId, coordinationViewDeps().crypto);
  const series = await readHouseSeries(client, scope.houseKey, scope.unitId);
  // A trilha (#762): só de quem está na primeira série e quem lê pode conferir.
  const pending = await readSeriesPending(client, houseKey, scope.unitId);
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="text-xl font-semibold">{scope.title}</p>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {query.encerrado === "1" && (
        <p role="status" className={noticeClass("success")} data-testid="house-member-ended">
          {text.endedNotice}
        </p>
      )}
      {endError && (
        <p role="alert" className={noticeClass("error")}>
          {endError}
        </p>
      )}
      {query.serie === "1" && (
        <p role="status" className={noticeClass("success")} data-testid="series-changed">
          {instance.series.text.changed}
        </p>
      )}
      {seriesError && (
        <p role="alert" className={noticeClass("error")}>
          {seriesError}
        </p>
      )}
      {members === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : members.length === 0 ? (
        <p className={noticeClass("info")}>{text.empty}</p>
      ) : (
        <section className={cardClass()} aria-labelledby="house-members-count">
          <p id="house-members-count" className="text-lg font-semibold">
            {members.length === 1 ? text.countOne : text.count.replace("{count}", String(members.length))}
          </p>
          <ul className="flex flex-col divide-y divide-line">
            {members.map((member) => (
              <li key={member.id} className="flex flex-col gap-1 py-3">
                <Link href={`/pessoas/${member.id}`} className={`${textLinkClass()} self-start text-lg`}>
                  {member.name ?? text.unreadableName}
                  {member.id === user.id && ` ${text.you}`}
                </Link>
                <p className="text-base text-ink-muted">
                  {text.unitLabel}: {member.unit} · {text.sinceLabel} {shortDate(member.since)}
                </p>
                {/* Série (#605): só em casa com séries; quem pode mudar vem do banco (ninguém muda a própria). */}
                {series.has(member.id) && (
                  <SeriesForm
                    house={houseKey}
                    unit={scope.unitId}
                    member={member.id}
                    name={member.name ?? text.unreadableName}
                    current={series.get(member.id)!.level}
                    editable={series.get(member.id)!.canChange}
                  />
                )}
                {pending.has(member.id) && <TrailSummary href={`${screenHref}/membros/${member.id}`} name={member.name ?? text.unreadableName} data={pending.get(member.id)!} />}
                {/* Ninguém encerra o próprio vínculo (o banco também recusa). */}
                {member.id !== user.id && (
                  <EndMembership house={houseKey} unit={scope.unitId} member={member.id} name={member.name ?? text.unreadableName} hasRole={member.hasRole} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link href={screenHref} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}

/** Encerrar em dois passos: o primeiro só abre a explicação (e o aviso do papel); o segundo, que diz de quem, confirma. */
function EndMembership({ house, unit, member, name, hasRole }: Readonly<{ house: string; unit: string; member: string; name: string; hasRole: boolean }>) {
  return (
    <ConfirmDetails
      summaryClassName={`${textLinkClass()} inline-flex min-h-11 items-center self-start text-base`}
      label={
        <>
          {text.endButton}
          <span className="sr-only">: {name}</span>
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-2" data-testid="house-member-end">
        <p className={noticeClass("info")} tabIndex={-1} data-focus-on-open>
          {text.endExplain.replaceAll("{name}", name)}
          {hasRole && (
            <>
              {" "}
              <strong data-testid="house-member-end-role">{text.endRoleWarning}</strong>
            </>
          )}
        </p>
        <form action={endHouseMembershipAction} className="flex flex-col gap-3 sm:flex-row">
          <input type="hidden" name="casa" value={house} />
          <input type="hidden" name="unidade" value={unit} />
          <input type="hidden" name="pessoa" value={member} />
          <SubmitButton className={buttonClass("danger", "lg")} pendingLabel={text.endSaving}>
            {text.endConfirm.replaceAll("{name}", name)}
          </SubmitButton>
          <CloseDetailsButton className={buttonClass("secondary", "lg")}>{text.endCancel}</CloseDetailsButton>
        </form>
      </div>
    </ConfirmDetails>
  );
}

/** A trilha de um membro na lista: o que pede atenção do líder e o caminho para conferir. */
function TrailSummary({ href, name, data }: Readonly<{ href: string; name: string; data: SeriesPending }>) {
  const trail = instance.series.trail.text;
  const eraseAt = eraseNotice(data.eraseAt);
  return (
    <div className="flex flex-col gap-1 text-base">
      {data.overdue && <p>{trail.memberOverdue}</p>}
      {!data.hasVideo && <p>{trail.memberNoVideo}</p>}
      {eraseAt && <p className="font-semibold">{trail.reviewBy.replace("{date}", shortDate(eraseAt))}</p>}
      <Link href={href} className={`${textLinkClass()} inline-flex min-h-11 items-center self-start`}>
        {data.delivered ? trail.reviewPending.replace("{count}", String(data.delivered)) : trail.reviewNone}
        <span className="sr-only">: {name}</span>
      </Link>
    </div>
  );
}
