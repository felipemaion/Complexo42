import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { awardOrderField, awardShownField, readMyBadges } from "@/modules/badges";
import { MedalCard } from "@/modules/badges/components/medal-card";
import { sessionHouseClient } from "@/modules/houses";
import { badgeOrderField, badgeShownField, defaultBadgePrefs, readOwnBadgePrefs } from "@/modules/public-profile";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUser } from "@/server/auth/session";
import { saveAwardPrefsAction, saveBadgePrefsAction } from "./actions";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.publicProfile.prefs.title };

// Medalhas do perfil público (#305): o dono escolhe quais aparecem e em que ordem (número menor primeiro).
export default async function BadgePrefsPage({ searchParams }: Readonly<{ searchParams: Promise<{ salvo?: string; erro?: string }> }>) {
  const user = await requireUser();
  const client = await sessionHouseClient();
  const text = instance.publicProfile;
  const query = await searchParams;
  const prefs = client ? await readOwnBadgePrefs(client, user.id) : [...defaultBadgePrefs];
  const medals = client ? await readMyBadges(client) : null;
  const errorText = query.erro ? (text.prefs.errors[query.erro as keyof typeof text.prefs.errors] ?? text.prefs.errors.failed) : null;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.prefs.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.prefs.intro}</p>
      {query.salvo === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.prefs.saved}
        </p>
      )}
      {errorText && (
        <p role="alert" className={noticeClass("error")}>
          {errorText}
        </p>
      )}
      <form action={saveBadgePrefsAction} className={cardClass()}>
        {prefs.map((pref, index) => (
          <fieldset key={pref.kind} className="flex flex-col gap-2">
            <legend className="text-xl font-semibold">{text.badgeKinds[pref.kind]}</legend>
            <label className="flex min-h-12 items-center gap-3 text-lg">
              <input type="checkbox" name={badgeShownField(pref.kind)} defaultChecked={pref.shown} className="size-6 accent-primary" />
              {text.prefs.showLabel}
            </label>
            <label className="flex flex-col gap-1 text-lg font-semibold">
              {text.prefs.orderLabel}
              <input name={badgeOrderField(pref.kind)} type="number" min={1} max={99} required defaultValue={index + 1} className={fieldClass()} />
            </label>
          </fieldset>
        ))}
        <button type="submit" className={buttonClass("primary", "lg")}>
          {text.prefs.saveButton}
        </button>
      </form>
      <section aria-labelledby="medalhas-recebidas" className="flex flex-col gap-3">
        <h2 id="medalhas-recebidas" className="text-2xl font-semibold">
          {text.prefs.medals.title}
        </h2>
        {medals === null ? (
          <p role="alert" className={noticeClass("error")}>
            {text.medals.failed}
          </p>
        ) : medals.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.prefs.medals.empty}</p>
        ) : (
          <form action={saveAwardPrefsAction} className="flex flex-col gap-3">
            <ul className="flex flex-col gap-3">
              {medals.map((medal, index) => (
                <li key={medal.awardId} className={`${cardClass()} min-w-0`} data-testid="own-medal" data-award-id={medal.awardId}>
                  <input type="hidden" name="medalha" value={medal.awardId} />
                  <MedalCard medal={medal} />
                  <label className="flex min-h-12 items-center gap-3 text-lg">
                    <input type="checkbox" name={awardShownField(medal.awardId)} defaultChecked={medal.shown} className="size-6 accent-primary" />
                    <span>
                      {text.prefs.showLabel}
                      <span className="sr-only">: {medal.name}</span>
                    </span>
                  </label>
                  <label className="flex flex-col gap-1 text-lg font-semibold">
                    <span>
                      {text.prefs.medals.orderLabel}
                      <span className="sr-only">: {medal.name}</span>
                    </span>
                    <input name={awardOrderField(medal.awardId)} type="number" min={1} max={999} required defaultValue={index + 1} className={fieldClass()} />
                  </label>
                </li>
              ))}
            </ul>
            <button type="submit" className={buttonClass("primary", "lg")}>
              {text.prefs.medals.saveButton}
            </button>
          </form>
        )}
      </section>
      <Link href={HOME_PATH} className={textLinkClass()}>
        {text.prefs.backLink}
      </Link>
    </PageShell>
  );
}
