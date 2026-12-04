// Conceder medalha no perfil da pessoa (#35). Só aparece para quem tem medalha do próprio escopo para dar a esta
// pessoa (ou acabou de tentar). Conforto, não segurança (R15): `grant_badge` confere quem pode e quem pode receber.
import Link from "next/link";
import { instance } from "@config/instance";
import { badgeLimits, readGrantableBadges } from "@/modules/badges";
import type { HouseClient } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, fieldClass, noticeClass, textLinkClass } from "@/modules/ui";
import { grantBadgeAction } from "../../coordenacao/medalhas/actions";

export async function GrantBadge({ client, userId, profileId, outcome }: Readonly<{ client: HouseClient; userId: string; profileId: string; outcome: string | undefined }>) {
  const badges = await readGrantableBadges(client, userId, profileId);
  const text = instance.badgesAdmin;
  const message = userId === profileId ? undefined : lookupOwn(text.grant.outcomes, outcome);
  if (badges.length === 0 && !message) return null;
  return (
    <section className={cardClass()} aria-labelledby="conceder-medalha">
      <h2 id="conceder-medalha" className="text-2xl font-semibold">
        {text.grant.title}
      </h2>
      {message && (
        <p role={outcome === "ok" ? "status" : "alert"} className={noticeClass(outcome === "ok" ? "success" : "error")}>
          {message}
        </p>
      )}
      {outcome === "ok" && (
        <Link href="/coordenacao/medalhas" className={textLinkClass()}>
          {text.grant.listLink}
        </Link>
      )}
      {badges.length > 0 && (
        <form action={grantBadgeAction} className="flex flex-col gap-4">
          <input type="hidden" name="pessoa" value={profileId} />
          <div className="flex flex-col gap-2">
            <label htmlFor="grant-badge" className="text-lg font-bold">
              {text.grant.badgeLabel}
            </label>
            <select id="grant-badge" name="medalha" required defaultValue="" className={fieldClass()}>
              <option value="" disabled>
                {text.grant.choose}
              </option>
              {badges.map((badge) => (
                <option key={badge.id} value={badge.id}>
                  {`${text.icons[badge.icon].symbol} ${badge.name} (${badge.unitName})`}
                </option>
              ))}
            </select>
          </div>
          <p id="grant-public" className={noticeClass("info")}>
            {text.publicWarning}
          </p>
          <div className="flex flex-col gap-2">
            <label htmlFor="grant-reason" className="text-lg font-bold">
              {text.grant.reasonLabel}
            </label>
            <textarea id="grant-reason" name="justificativa" required rows={3} minLength={badgeLimits.reason.min} maxLength={badgeLimits.reason.max} aria-describedby="grant-public" className={fieldClass()} />
          </div>
          <button type="submit" className={buttonClass("primary", "lg")}>
            {text.grant.button}
          </button>
        </form>
      )}
    </section>
  );
}
