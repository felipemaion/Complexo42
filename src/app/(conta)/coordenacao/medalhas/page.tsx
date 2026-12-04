import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { badgeIcons, badgeLimits, readManagedBadges } from "@/modules/badges";
import { sessionHouseClient } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { createBadgeAction } from "./actions";

export const metadata: Metadata = { title: instance.badgesAdmin.title };

// Medalhas da coordenação (#35): criar e abrir. Quem não é monitor nem gestor recebe 404. Conforto, não segurança
// (R15): `create_badge` confere o escopo no banco.
export default async function BadgesPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { units, badges } = await readManagedBadges(client, user.id);
  if (units.length === 0) notFound();
  const text = instance.badgesAdmin;
  const error = lookupOwn(text.errors, (await searchParams).erro);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      <form action={createBadgeAction} className={cardClass()}>
        <h2 className="text-xl font-bold">{text.create.title}</h2>
        <p id="badge-public" className={noticeClass("info")}>
          {text.publicWarning}
        </p>
        <div className="flex flex-col gap-2">
          <label htmlFor="badge-unit" className="text-lg font-bold">
            {text.create.unitLabel}
          </label>
          <select id="badge-unit" name="unidade" required className={fieldClass()}>
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="badge-name" className="text-lg font-bold">
            {text.create.nameLabel}
          </label>
          <input id="badge-name" name="nome" type="text" required minLength={badgeLimits.name.min} maxLength={badgeLimits.name.max} autoComplete="off" aria-describedby="badge-public" className={fieldClass()} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="badge-description" className="text-lg font-bold">
            {text.create.descriptionLabel}
          </label>
          <textarea id="badge-description" name="descricao" rows={3} maxLength={badgeLimits.description.max} aria-describedby="badge-public" className={fieldClass()} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="badge-icon" className="text-lg font-bold">
            {text.create.iconLabel}
          </label>
          <select id="badge-icon" name="icone" required className={fieldClass()}>
            {badgeIcons.map((icon) => (
              <option key={icon} value={icon}>
                {`${text.icons[icon].symbol} ${text.icons[icon].label}`}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={buttonClass("primary", "lg")}>
          {text.create.button}
        </button>
      </form>
      <section aria-labelledby="badges-list" className="flex flex-col gap-3">
        <h2 id="badges-list" className="text-xl font-bold">
          {text.listTitle}
        </h2>
        {badges.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.empty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {badges.map((badge) => (
              <li key={badge.id} className={`${cardClass()} min-w-0`} data-testid="badge-item">
                <p className="text-lg font-bold break-words">
                  <span aria-hidden="true">{text.icons[badge.icon].symbol} </span>
                  {badge.name}
                </p>
                <p className="text-base text-ink-muted">{text.ofUnit.replace("{unit}", badge.unitName)}</p>
                <Link href={`/coordenacao/medalhas/${badge.id}`} className={buttonClass("secondary", "md")} aria-label={`${text.openLink}: ${badge.name}`}>
                  {text.openLink}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
