import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import {
  REGION_FIELDS,
  RegionCoordinatorForm,
  RegionCoverageForm,
  StateCoverageEditor,
  coordinatorLine,
  StateMapSvg,
  createRegionErrors,
  readAreaOwners,
  readRegionArea,
  readRegionsScreen,
  readStateMap,
  regionNameLengthChars,
  regionsHref,
} from "@/modules/regions";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import {
  createRegionAction,
  districtsAction,
  nameRegionCoordinatorAction,
  previewCoverageAction,
  previewStateCoverageAction,
  saveCoverageAction,
  saveStateCoverageAction,
} from "./actions";

export const metadata: Metadata = { title: instance.coordination.regions.title };

type Query = { estado?: string; regiao?: string; erro?: string; criada?: string };

// Regiões do estado (#528, ADR 0020). Só a coordenação do estado, ou a nacional, vê a tela; esconder é conforto:
// `create_region` e `grant_role_by_email` recusam quem não pode (R15).
export default async function RegionsPage({ searchParams }: Readonly<{ searchParams: Promise<Query> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(COORDINATION_PATH);
  const query = await searchParams;
  const screen = await readRegionsScreen(client, user.id, { stateId: query.estado, regionId: query.regiao });
  if (screen.states.length === 0) redirect(COORDINATION_PATH);
  const text = instance.coordination.regions;
  const { state, region } = screen;
  const createError = createRegionErrors.find((code) => code === query.erro);
  const [area, owners] =
    state && region
      ? await Promise.all([readRegionArea(client, state.id, region.id), readAreaOwners(client, screen.regions.map((item) => item.id))])
      : [null, []];
  // O mapa (#541) só no estado com regiões e com desenho; o resto do país segue pela lista de cada região.
  const regionIds = screen.regions.map((item) => item.id);
  const map = state && !region && regionIds.length > 0 ? await readStateMap(client, state.id, regionIds) : null;
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {screen.states.length > 1 && (
        <nav aria-label={text.statesTitle} className="flex flex-wrap gap-3">
          {screen.states.map((item) => (
            <Link key={item.id} href={regionsHref(item.id)} aria-current={item.id === state?.id ? "page" : undefined} className={textLinkClass()}>
              {item.name}
            </Link>
          ))}
        </nav>
      )}
      {state && !region && (
        <>
          {map && (
            <section className="flex flex-col gap-3" aria-labelledby="map-title">
              <h2 id="map-title" className="text-2xl font-bold">
                {text.map.title} · {state.name}
              </h2>
              <StateCoverageEditor
                stateId={state.id}
                regions={screen.regions}
                municipalities={map.municipalities}
                capital={map.capital}
                initial={map.regions}
                coordinators={Object.fromEntries(
                  Object.entries(map.coordinators).map(([id, names]) => [
                    id,
                    coordinatorLine(names, {
                      label: text.map.coordinates,
                      none: text.map.noCoordinator,
                      noName: text.noName,
                      more: text.map.moreCoordinators,
                      unnamed: text.map.unnamedCoordinators,
                    }),
                  ]),
                )}
                version={map.version}
                text={{ map: text.map, coverage: text.coverage }}
                actions={{ preview: previewStateCoverageAction, save: saveStateCoverageAction }}
              >
                <StateMapSvg uf={map.uf} />
              </StateCoverageEditor>
            </section>
          )}
          <section className="flex flex-col gap-3" aria-labelledby="regions-title">
            <h2 id="regions-title" className="text-2xl font-bold">
              {text.regionsTitle} · {state.name}
            </h2>
            {screen.regions.length === 0 ? (
              <p className="text-lg">{text.noRegions}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-lg">
                {screen.regions.map((region) => (
                  <li key={region.id}>
                    <Link href={regionsHref(state.id, region.id)} className={textLinkClass()}>
                      {region.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="flex flex-col gap-3" aria-labelledby="create-title">
            <h2 id="create-title" className="text-2xl font-bold">
              {text.createTitle}
            </h2>
            {createError && (
              <p role="alert" className={noticeClass("error")}>
                {text.createErrors[createError]}
              </p>
            )}
            <form action={createRegionAction} className={`${cardClass()} flex flex-col gap-4`}>
              <input type="hidden" name={REGION_FIELDS.state} value={state.id} />
              <label className="flex flex-col gap-2 text-lg font-semibold">
                {text.nameLabel}
                <input name={REGION_FIELDS.name} required minLength={regionNameLengthChars.min} className={fieldClass()} />
              </label>
              <button type="submit" className={buttonClass("primary", "lg")}>
                {text.createButton}
              </button>
            </form>
          </section>
        </>
      )}
      {state && region && (
        <>
          <h2 className="text-2xl font-bold">{region.name}</h2>
          {query.criada === "1" && (
            <p role="status" className={noticeClass("success")}>
              {text.createdNotice}
            </p>
          )}
          <section className="flex flex-col gap-3" aria-labelledby="coordinator-title">
            <h3 id="coordinator-title" className="text-xl font-bold">
              {text.coordinatorTitle}
            </h3>
            {/* Quem já coordena (lido pela RLS): confirma o pedido neutro sem dizer nada de quem não foi nomeado. */}
            {area && area.coordinators.length === 0 ? (
              <p className="text-lg">{text.noCoordinators}</p>
            ) : (
              <ul aria-label={text.coordinatorsList} className="flex flex-col gap-1 text-lg">
                {area?.coordinators.map((name, index) => <li key={index}>{name ?? text.noName}</li>)}
              </ul>
            )}
            <div className={cardClass()}>
              <RegionCoordinatorForm action={nameRegionCoordinatorAction} regionId={region.id} text={text.coordinator} />
            </div>
          </section>
          {area && (
            <section className="flex flex-col gap-3" aria-labelledby="coverage-title">
              <h3 id="coverage-title" className="text-xl font-bold">
                {text.coverageTitle}
              </h3>
              <div className={cardClass()}>
                <RegionCoverageForm
                  regionId={region.id}
                  municipalities={area.municipalities}
                  initial={area.coverage}
                  coveredDistricts={area.coveredDistricts}
                  stateId={state.id}
                  owners={owners}
                  units={[state, ...screen.regions]}
                  text={text.coverage}
                  actions={{ preview: previewCoverageAction, save: saveCoverageAction, districts: districtsAction }}
                />
              </div>
            </section>
          )}
          <Link href={regionsHref(state.id)} className={`${textLinkClass()} self-center`}>
            {text.backToRegions}
          </Link>
        </>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
