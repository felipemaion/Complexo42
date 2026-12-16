import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { managedNewsShown, newsDateBounds, readManagedNews, readNewsUnits } from "@/modules/houses";
import { ScopeAllLink, scopeForPath, scopeParam } from "@/modules/navigation";
import { readCoordinationScopes, readSubtreeUnitIds } from "@/modules/navigation/server";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, CreateDetails, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { readNewsAccess } from "./access";
import { archiveNewsAction, publishNewsAction } from "./actions";

export const metadata: Metadata = { title: instance.news.admin.title };

const errorKeys = ["invalid", "forbidden", "failed"] as const;
type ErrorKey = (typeof errorKeys)[number];

function day(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

function houseName(key: string): string {
  return instance.houses.find((house) => house.id === key)?.name ?? key;
}

// Publicar e arquivar novidades da página inicial (#307, ADR 0022). Entram o gestor (para a unidade e as de baixo) e o
// líder de casa (só para a própria casa); os outros recebem 404. Conforto, não segurança (R15): `publish_news` e
// `archive_news` conferem no banco. A lista é a do que a pessoa pode arquivar (`list_managed_news`).
export default async function NewsAdminPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; ok?: string; escopo?: string; de?: string }> }>) {
  const session = await requireUserClient();
  const access = await readNewsAccess(session);
  if (!access) notFound();
  const { user, houseClient, manager, leaderTargets } = access;
  const query = await searchParams;
  // O recorte do escopo (#661): na casa, a unidade e a casa; nos demais, a unidade e as de baixo. A lista de novidades
  // vem recortada do banco, antes do limite (#685).
  const scope = scopeForPath(await readCoordinationScopes(session.client, user.id), "/coordenacao/novidades", query.escopo);
  const newsScope = scope ? { unitId: scope.unitId, houseKey: scope.houseKey } : null;
  const [allUnits, managed, within] = await Promise.all([
    manager ? readNewsUnits(houseClient, user.id) : [],
    readManagedNews(houseClient, newsScope),
    scope && scope.kind !== "house" ? readSubtreeUnitIds(houseClient, scope.unitId) : null,
  ]);
  const inScope = (unitId: string, houseKey: string | null) =>
    !scope || (scope.kind === "house" ? unitId === scope.unitId && houseKey === scope.houseKey : Boolean(within?.has(unitId)));
  const units = scope?.kind === "house" ? [] : allUnits.filter((unit) => inScope(unit.id, null));
  const { news, more } = managed;
  const escopo = scope ? scopeParam(scope.href) : null;
  const text = instance.news.admin;
  const dates = newsDateBounds();
  const houseOptions = leaderTargets.filter((target) => inScope(target.unitId, target.houseKey)).map((target) => ({
    value: `${target.unitId}|${target.houseKey}`,
    label: text.houseOption.replace("{house}", houseName(target.houseKey)).replace("{unit}", () => target.unitName),
  }));
  const error = errorKeys.find((key): key is ErrorKey => key === query.erro);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {escopo && <ScopeAllLink href="/coordenacao/novidades" />}
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {query.ok === "publicada" && (
        <p role="status" className={noticeClass("success")}>
          {text.published}
        </p>
      )}
      {query.ok === "arquivada" && (
        <p role="status" className={noticeClass("success")}>
          {text.archived}
        </p>
      )}
      <section aria-labelledby="news-list" className="flex flex-col gap-3">
        <h2 id="news-list" className="text-xl font-bold">
          {text.listTitle}
        </h2>
        {news.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.empty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {news.map((item) => (
              <li key={item.id} className={cardClass()} data-testid="news-admin-item">
                <p className="text-lg font-bold">{item.title}</p>
                <p className="text-base text-ink-muted">
                  {[
                    item.unitName,
                    item.houseKey ? text.houseLabel.replace("{house}", houseName(item.houseKey)) : null,
                    day(item.publishedAt),
                    item.expiresAt ? text.expiresOn.replace("{date}", day(item.expiresAt)) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <form action={archiveNewsAction}>
                  <input type="hidden" name="id" value={item.id} />
                  {escopo && <input type="hidden" name="escopo" value={escopo} />}
                  <button type="submit" className={buttonClass("secondary", "md")}>
                    {text.archiveButton}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        {more && (
          <p className={noticeClass("info")} data-testid="news-admin-more">
            {text.more.replace("{count}", String(managedNewsShown))}
          </p>
        )}
      </section>
      {units.length === 0 && houseOptions.length === 0 ? (
        <p className={noticeClass("info")}>{text.unitsEmpty}</p>
      ) : (
        <CreateDetails key={news[0]?.id ?? ""} label={text.createToggle} closeLabel={instance.teamWork.closeForm} open={Boolean(error) && query.de === "criar"}>
          <form action={publishNewsAction} aria-label={text.createToggle} className={cardClass()}>
            {escopo && <input type="hidden" name="escopo" value={escopo} />}
            <div className="flex flex-col gap-2">
              <label htmlFor="news-unit" className="text-lg font-bold">
                {text.unitLabel}
              </label>
              <select id="news-unit" name="unidade" required className={fieldClass()}>
                {units.length > 0 && (
                  <optgroup label={text.unitGroup}>
                    {units.map((unit) => (
                      <option key={unit.id} value={unit.id}>
                        {unit.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {houseOptions.length > 0 && (
                  <optgroup label={text.houseGroup}>
                    {houseOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="news-title" className="text-lg font-bold">
                {text.titleLabel}
              </label>
              <input id="news-title" name="titulo" type="text" required maxLength={80} autoComplete="off" className={fieldClass()} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="news-body" className="text-lg font-bold">
                {text.bodyLabel}
              </label>
              <textarea id="news-body" name="texto" required maxLength={280} rows={4} className={fieldClass()} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="news-link" className="text-lg font-bold">
                {text.linkLabel}
              </label>
              <input id="news-link" name="link" type="url" maxLength={300} autoComplete="off" placeholder="https://" className={fieldClass()} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="news-expires" className="text-lg font-bold">
                {text.expiresLabel}
              </label>
              <input
                id="news-expires"
                name="validade"
                type="date"
                required
                min={dates.min}
                max={dates.max}
                defaultValue={dates.initial}
                aria-describedby="news-expires-help"
                className={fieldClass()}
              />
              <p id="news-expires-help" className={noticeClass("info")} data-testid="news-expiry-notice">
                {manager ? `${text.expiryNotice} ${text.expiryLegacy}` : text.expiryNotice}
              </p>
            </div>
            <button type="submit" className={buttonClass("primary", "lg")}>
              {text.publishButton}
            </button>
          </form>
        </CreateDetails>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
