import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { REGION_FIELDS, RegionCoordinatorForm, createRegionErrors, readRegionsScreen, regionNameLengthChars, regionsHref } from "@/modules/regions";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { createRegionAction, nameRegionCoordinatorAction } from "./actions";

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
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {screen.states.length > 1 && (
        <nav aria-label={text.statesTitle} className="flex flex-wrap gap-3">
          {screen.states.map((state) => (
            <Link key={state.id} href={regionsHref(state.id)} aria-current={state.id === state?.id ? "page" : undefined} className={textLinkClass()}>
              {state.name}
            </Link>
          ))}
        </nav>
      )}
      {state && !region && (
        <>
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
                <input name={REGION_FIELDS.name} required minLength={regionNameLengthChars.min} maxLength={regionNameLengthChars.max} className={fieldClass()} />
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
            <div className={cardClass()}>
              <RegionCoordinatorForm action={nameRegionCoordinatorAction} regionId={region.id} text={text.coordinator} />
            </div>
          </section>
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
