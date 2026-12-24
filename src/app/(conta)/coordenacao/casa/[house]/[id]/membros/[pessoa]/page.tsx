// A trilha de um membro, para quem a confirma (#762, ADR 0029 §6). Abrir a página lê os links e a análise, e o banco
// registra a leitura: por isso é uma página própria, e não um quadro na lista.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { instance } from "@config/instance";
import { coordinationViewDeps, eraseNotice, readHouseMembers, readHouseSeries, readSeriesTrail, sessionHouseClient, trailComplete } from "@/modules/houses";
import { screenAt } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { shortDate } from "../../../../../casas/format";
import { reviewSeriesItemAction, setSeriesAction, setSeriesVideoAction } from "../actions";

const trail = instance.series.trail;
const text = trail.text;

export const metadata: Metadata = { title: text.title };

export default async function MemberTrailPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ house: string; id: string; pessoa: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { house, id, pessoa } = await params;
  const query = await searchParams;
  const { user, client: authClient } = await requireUserClient();
  const scope = screenAt(await readCoordinationScopes(authClient, user.id), `/coordenacao/casa/${house}/${id}`);
  if (scope?.kind !== "house" || scope.houseKey === null) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const members = await readHouseMembers(client, scope.houseKey, scope.unitId, coordinationViewDeps().crypto);
  const member = members?.find((m) => m.id === pessoa);
  if (!member) notFound();
  const series = (await readHouseSeries(client, scope.houseKey, scope.unitId)).get(member.id);
  if (!series?.canChange) notFound();
  const data = await readSeriesTrail(client, member.id);
  const [first, next] = instance.series.levels;
  const inTrail = series.level === first?.key;
  const failure = query.erro ? (lookupOwn(text.errors, query.erro) ?? text.errors.failed) : undefined;
  const hidden = { casa: scope.houseKey, unidade: scope.unitId, pessoa: member.id };
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.leaderTitle.replace("{name}", member.name ?? instance.coordination.houseMembers.unreadableName)}</h1>
      {(query.ok === "1" || query.ok === "video") && (
        <p role="status" className={noticeClass("success")}>
          {query.ok === "video" ? text.videoSaved : text.reviewed}
        </p>
      )}
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {failure}
        </p>
      )}
      {/* O próximo passo, sem voltar à lista. Quem decide se pode é o banco. */}
      {data && inTrail && next && trailComplete(data.items) && (
        <section className={cardClass()} aria-labelledby="trail-complete" data-testid="trail-complete">
          <h2 id="trail-complete" className="text-2xl font-bold">
            {text.complete}
          </h2>
          <p className="text-lg">{text.completeHint.replace("{name}", member.name ?? instance.coordination.houseMembers.unreadableName)}</p>
          <form action={setSeriesAction}>
            <input type="hidden" name="casa" value={hidden.casa} />
            <input type="hidden" name="unidade" value={hidden.unidade} />
            <input type="hidden" name="pessoa" value={hidden.pessoa} />
            <input type="hidden" name="mudanca" value={`${next.key}|trail_done`} />
            <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
              {text.promote.replace("{series}", next.name)}
            </SubmitButton>
          </form>
        </section>
      )}
      {data && inTrail && (
        <form action={setSeriesVideoAction} className={cardClass()}>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="flex flex-col gap-1 font-semibold">
            {text.videoField}
            <input type="url" name="video" maxLength={300} placeholder="https://" defaultValue={data.videoUrl ?? ""} className={fieldClass()} />
          </label>
          <SubmitButton className={`${buttonClass("secondary", "lg")} self-start`} pendingLabel={text.sending}>
            {text.videoSave}
          </SubmitButton>
        </form>
      )}
      {data === null || data.items.length === 0 ? (
        <p className={noticeClass("info")}>{data === null ? text.unavailable : text.nothing}</p>
      ) : (
        data.items.map((item) => (
          <section key={item.item} className={cardClass()} data-testid={`review-${item.item}`}>
            <h2 className="text-2xl font-bold">{lookupOwn(text.items, item.item)}</h2>
            <p className="text-base text-ink-muted">
              {item.status === "delivered" ? text.toConfirm : text.status[item.status].replace("{reason}", item.returnReason ? (lookupOwn(trail.returnReasons, item.returnReason) ?? "") : "")}
            </p>
            {item.status === "delivered" && eraseNotice(item.keepUntil) && <p className="text-base font-semibold">{text.reviewBy.replace("{date}", shortDate(item.keepUntil!))}</p>}
            {item.item === "networks" && (
              <ul className="flex flex-col gap-1">
                {data.links.map((link) => (
                  <li key={link.network}>
                    {instance.linkChecks.networks.find((n) => n.key === link.network)?.label}:{" "}
                    {link.url ? (
                      <a href={link.url} target="_blank" rel="noopener noreferrer" className={`${textLinkClass()} break-all`}>
                        {link.url}
                      </a>
                    ) : (
                      text.unreadable
                    )}
                  </li>
                ))}
              </ul>
            )}
            {item.columns.length > 0 && <p className="text-lg">{item.columns.map((c) => lookupOwn(trail.columns, c)).join(", ")}</p>}
            {item.analysis && <p className="max-w-prose text-lg whitespace-pre-wrap">{item.analysis}</p>}
            {item.profileReason && <p className="text-lg">{lookupOwn(trail.profileReasons, item.profileReason)}</p>}
            {item.status === "delivered" && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <ReviewForm hidden={{ ...hidden, item: item.item }}>
                  <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
                    {text.confirm}
                  </SubmitButton>
                </ReviewForm>
                <ReviewForm hidden={{ ...hidden, item: item.item }}>
                  <label className="flex flex-col gap-1 font-semibold">
                    {text.returnLabel}
                    <select name="motivo" required defaultValue="" className={fieldClass()}>
                      <option value="" disabled>
                        {instance.series.text.choose}
                      </option>
                      {Object.entries(trail.returnReasons).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <SubmitButton className={buttonClass("secondary", "lg")} pendingLabel={text.sending}>
                    {text.returnButton}
                  </SubmitButton>
                </ReviewForm>
              </div>
            )}
          </section>
        ))
      )}
      <Link href={`/coordenacao/casa/${house}/${id}/membros`} className={`${textLinkClass()} self-center`}>
        {instance.coordination.houseMembers.title}
      </Link>
    </PageShell>
  );
}

function ReviewForm({ hidden, children }: Readonly<{ hidden: Readonly<Record<string, string>>; children: ReactNode }>) {
  return (
    <form action={reviewSeriesItemAction} className="flex flex-col gap-2">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {children}
    </form>
  );
}
