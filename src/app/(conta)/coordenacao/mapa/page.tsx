import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { ScopeAllLink, scopeForPath } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { bandFill, MAP_BANDS, readMemberMap, rmspMap, spDistrictsMap, type MapArea, readMapCoverage } from "@/modules/member-map";
import { requireUserClient } from "@/server/auth/session";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.memberMap.title, robots: { index: false, follow: false } };

const text = instance.memberMap;
type Geo = { viewBox: string; areas: readonly { code: number; d: string }[] };

function MapFigure({ id, title, geo, areas }: Readonly<{ id: string; title: string; geo: Geo; areas: MapArea[] }>) {
  const byCode = new Map(areas.map((a) => [a.code, a]));
  return (
    <section aria-labelledby={id} className={`${cardClass()} min-w-0`} data-testid={`map-${id}`}>
      <h2 id={id} className="text-2xl font-bold">
        {title}
      </h2>
      {/* O desenho é complemento: a mesma informação está na lista abaixo, em texto. */}
      <svg viewBox={geo.viewBox} role="img" aria-labelledby={id} className="h-auto w-full max-w-3xl self-center">
        {geo.areas.map((shape) => {
          const area = byCode.get(shape.code);
          // Contorno da cor de borda de campo (3:1 sobre o fundo) e de 1 px na tela: área sem gente tem a cor do fundo,
          // e só o contorno a mostra (relatório de UX 2026-12-16, A11).
          return (
            <path key={shape.code} d={shape.d} style={{ fill: bandFill(area?.band ?? null) }} className="stroke-field" strokeWidth={1} vectorEffect="non-scaling-stroke" data-code={shape.code} data-band={area?.band ?? ""}>
              <title>{`${area?.name ?? shape.code}: ${area?.band ?? text.noBand}`}</title>
            </path>
          );
        })}
      </svg>
      <details className="min-w-0">
        <summary className="cursor-pointer py-2 text-base font-semibold">{text.listSummary}</summary>
        <table className="w-full text-left text-base">
          <thead>
            <tr>
              <th scope="col" className="py-1 pr-4">
                {text.placeColumn}
              </th>
              <th scope="col" className="py-1">
                {text.bandColumn}
              </th>
            </tr>
          </thead>
          <tbody>
            {areas.map((a) => (
              <tr key={a.code} className="border-t border-line" data-testid="map-row">
                <td className="py-1 pr-4 break-words">{a.name}</td>
                <td className="py-1 whitespace-nowrap">{a.band ?? text.noBand}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

// Mapa dos membros (#24): por município da RMSP e por distrito da capital, a faixa de pessoas ativas no escopo de quem
// vê. O banco (`member_map`) decide quem pode (monitor ou gestor) e só devolve faixas; quem não pode recebe 404.
export default async function MemberMapPage({ searchParams }: Readonly<{ searchParams: Promise<{ escopo?: string }> }>) {
  const { user, client: authClient } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const scope = scopeForPath(await readCoordinationScopes(authClient, user.id), "/coordenacao/mapa", (await searchParams).escopo);
  const covered = scope ? await readMapCoverage(client, scope.unitId) : true;
  const [rmsp, sp] = await Promise.all([readMemberMap(client, "rmsp", scope?.unitId), readMemberMap(client, "sp", scope?.unitId)]);
  if ((!rmsp.ok && rmsp.error === "forbidden") || (!sp.ok && sp.error === "forbidden")) notFound();
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {scope && <ScopeAllLink href="/coordenacao/mapa" />}
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {!covered ? (
        <p className={noticeClass("info")}>{text.notCovered}</p>
      ) : !rmsp.ok || !sp.ok ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : (
        <>
          <section aria-labelledby="map-legend" className={cardClass()}>
            <h2 id="map-legend" className="text-xl font-bold">
              {text.legendTitle}
            </h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-2" data-testid="map-legend">
              {MAP_BANDS.map((band) => (
                <li key={band} className="flex items-center gap-2 text-base">
                  <span aria-hidden="true" className="inline-block size-5 rounded-sm border border-line" style={{ background: bandFill(band) }} />
                  {band}
                </li>
              ))}
            </ul>
            <p className="text-base text-ink-muted">{text.fewNote}</p>
          </section>
          <MapFigure id="rmsp" title={text.rmspTitle} geo={rmspMap} areas={rmsp.areas} />
          <MapFigure id="sp" title={text.spTitle} geo={spDistrictsMap} areas={sp.areas} />
        </>
      )}
      <p className="text-base text-ink-muted">{text.source}</p>
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
