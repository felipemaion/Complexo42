import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { BADGE_IMAGE_UPLOAD_PATH, BadgeImage, BadgeImageFields, badgeLimits, badgeThresholdMax, readManagedBadges } from "@/modules/badges";
import { sessionHouseClient } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, CreateDetails, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.badgesAdmin.title };

// Medalhas da coordenação (#35): criar e abrir. Quem não é monitor nem gestor recebe 404. Conforto, não segurança
// (R15): `create_badge` confere o escopo no banco.
// O envio (com a imagem, #503) é um POST de arquivo para a rota `imagem`.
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
                <BadgeImage badgeId={badge.id} name={badge.name} />
                <p className="text-lg font-bold break-words">{badge.name}</p>
                <p className="text-base text-ink-muted">{text.ofUnit.replace("{unit}", () => badge.unitName)}</p>
                <Link href={`/coordenacao/medalhas/${badge.id}`} className={buttonClass("secondary", "md")} aria-label={`${text.openLink}: ${badge.name}`}>
                  {text.openLink}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <CreateDetails key={badges.length} label={text.create.title} closeLabel={instance.teamWork.closeForm} open={Boolean(error)}>
        <form method="post" action={BADGE_IMAGE_UPLOAD_PATH} encType="multipart/form-data" aria-label={text.create.title} className={cardClass()}>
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
            <label htmlFor="badge-threshold" className="text-lg font-bold">
              {text.create.thresholdLabel}
            </label>
            <input id="badge-threshold" name="limite" type="number" inputMode="numeric" min={1} max={badgeThresholdMax} step={1} aria-describedby="badge-threshold-hint" className={fieldClass()} />
            <p id="badge-threshold-hint" className="text-base text-ink-muted">
              {text.create.thresholdHint}
            </p>
          </div>
          <BadgeImageFields text={text.image} />
          <button type="submit" className={buttonClass("primary", "lg")}>
            {text.create.button}
          </button>
        </form>
      </CreateDetails>
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
