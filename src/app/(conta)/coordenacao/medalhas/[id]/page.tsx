import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { awardsShown, BADGE_IMAGE_UPLOAD_PATH, BadgeImage, BadgeImageFields, badgeLimits, readBadge, type Award } from "@/modules/badges";
import { sessionHouseClient } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { revokeBadgeAction } from "../actions";

export const metadata: Metadata = { title: instance.badgesAdmin.title };

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "America/Sao_Paulo" });
const doneKeys = { criada: "created", revogada: "revoked", imagem: "image" } as const;

function AwardItem({ badgeId, award, isOwn }: Readonly<{ badgeId: string; award: Award; isOwn: boolean }>) {
  const text = instance.badgesAdmin.detail;
  const name = award.name ?? text.unnamed;
  return (
    <li className={`${cardClass()} min-w-0`} data-testid="badge-award" data-person-id={award.profileId}>
      <p className="text-lg font-bold break-words">
        <Link href={`/pessoas/${award.profileId}`} className={textLinkClass()}>
          {name}
        </Link>
      </p>
      <p className="text-base text-ink-muted">{text.awarded.replace("{seq}", String(award.seq)).replace("{date}", date.format(new Date(award.awardedAt)))}</p>
      <p className="text-base break-words">{award.reason}</p>
      {award.revokedAt ? (
        <p className="text-base break-words text-ink-muted">
          {text.revokedOn.replace("{date}", date.format(new Date(award.revokedAt)))} {award.revokedReason}
        </p>
      ) : (
        // Ninguém revoga a própria medalha (o banco recusa): o formulário nem aparece.
        !isOwn && (
          <details>
            <summary className={`${textLinkClass()} cursor-pointer`}>{`${text.revokeSummary}: ${name}`}</summary>
            <form action={revokeBadgeAction} className="mt-3 flex flex-col gap-2">
              <input type="hidden" name="medalha" value={badgeId} />
              <input type="hidden" name="concessao" value={award.id} />
              <label htmlFor={`revoke-${award.id}`} className="text-lg font-bold">
                {text.revokeLabel}
              </label>
              <textarea id={`revoke-${award.id}`} name="motivo" required rows={2} minLength={badgeLimits.reason.min} maxLength={badgeLimits.reason.max} aria-describedby="badge-public" className={fieldClass()} />
              <button type="submit" className={buttonClass("secondary", "md")}>
                {text.revokeButton}
              </button>
            </form>
          </details>
        )
      )}
    </li>
  );
}

// A medalha (#35): quem recebeu, com a justificativa, e a revogação. Medalha fora do escopo de quem olha dá 404.
export default async function BadgePage({ params, searchParams }: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const badge = await readBadge(client, user.id, id, decryptField);
  if (!badge) notFound();
  const query = await searchParams;
  const text = instance.badgesAdmin;
  const error = lookupOwn(text.errors, query.erro);
  const done = lookupOwn(doneKeys, query.ok);
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{badge.name}</h1>
      <BadgeImage badgeId={badge.id} name={badge.name} />
      <p className="text-lg text-ink-muted">{text.ofUnit.replace("{unit}", () => badge.unitName)}</p>
      {badge.description && <p className="max-w-prose text-lg break-words">{badge.description}</p>}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {done && (
        <p role="status" className={noticeClass("success")}>
          {text.done[done]}
        </p>
      )}
      <details>
        <summary className={`${textLinkClass()} cursor-pointer`}>{text.image.replaceTitle}</summary>
        <form method="post" action={BADGE_IMAGE_UPLOAD_PATH} encType="multipart/form-data" className={`${cardClass()} mt-3`}>
          <input type="hidden" name="medalha" value={badge.id} />
          <p className="text-base">{text.image.replaceHint}</p>
          <BadgeImageFields text={text.image} />
          <button type="submit" className={buttonClass("primary", "lg")}>
            {text.image.replaceButton}
          </button>
        </form>
      </details>
      {badge.rule !== "manual" ? (
        <p className="max-w-prose text-base text-ink-muted">
          {(lookupOwn(text.detail.automaticHints, badge.rule) ?? text.detail.automaticHints.other).replace("{points}", String(badge.threshold ?? ""))}
        </p>
      ) : (
        <>
          <p className="max-w-prose text-base text-ink-muted">{text.detail.grantHint}</p>
          <Link href="/coordenacao/pessoas" className={buttonClass("secondary", "md")}>
            {text.detail.findPeople}
          </Link>
        </>
      )}
      <section aria-labelledby="badge-awards" className="flex flex-col gap-3">
        <h2 id="badge-awards" className="text-xl font-bold">
          {text.detail.awardsTitle}
        </h2>
        <p id="badge-public" className={noticeClass("info")}>
          {text.publicWarning}
        </p>
        {badge.awards.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.detail.awardsEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {badge.awards.map((award) => (
              <AwardItem key={award.id} badgeId={badge.id} award={award} isOwn={award.profileId === user.id} />
            ))}
          </ul>
        )}
        {badge.awards.length === awardsShown && <p className="text-base text-ink-muted">{text.detail.truncated.replace("{max}", String(awardsShown))}</p>}
      </section>
      <Link href="/coordenacao/medalhas" className={`${textLinkClass()} self-center`}>
        {text.detail.backLink}
      </Link>
    </PageShell>
  );
}
