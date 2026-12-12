import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import {
  COORDINATION_PATH,
  HouseLeaderForm,
  ROLE_REVOKE_FIELD,
  RoleGrantForm,
  readCoordinationMenu,
  readHouseLeadersScreen,
  readRoleGrantsScreen,
} from "@/modules/access";
import { requireUserClient } from "@/server/auth/session";
import { shortDate } from "../casas/format";
import { grantHouseLeaderAction, grantRoleAction, revokeRoleAction } from "./actions";
import { cardClass, noticeClass, PageShell, TableScroll, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.coordination.roles.title };

const revokeErrors = ["forbidden", "failed"] as const;

// Papéis por escopo (#22, ADR 0002): dar um papel pelo e-mail numa unidade abaixo da sua, e
// listar e retirar os que se pode revogar. Esconder a tela de quem não é gestor é só conforto:
// `grant_role_by_email` e a RLS de `role_assignments` recusam quem não pode (R15).
export default async function RoleGrantsPage({ searchParams }: Readonly<{ searchParams: Promise<{ erro?: string; retirado?: string }> }>) {
  const { user, client } = await requireUserClient();
  if (!(await readCoordinationMenu(client, user.id)).waitlist) redirect(COORDINATION_PATH);
  const query = await searchParams;
  const [screen, houseLeaders] = await Promise.all([readRoleGrantsScreen(client, user.id), readHouseLeadersScreen(client, user.id)]);
  const houseName = (key: string) => instance.houses.find((house) => house.id === key)?.name ?? key;
  const text = instance.coordination.roles;
  const revokeError = revokeErrors.find((code) => code === query.erro);
  // O coordenador regional fala da região; o estadual e o nacional, de "território" (#540).
  const leaderText = houseLeaders.regional ? text.houseLeaders : { ...text.houseLeaders, ...text.houseLeaders.territory, regionLabel: text.houseLeaders.territory.unitLabel };
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {query.retirado === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.revokedNotice}
        </p>
      )}
      {revokeError && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[revokeError]}
        </p>
      )}
      <section className="flex flex-col gap-3" aria-labelledby="grant-title">
        <h2 id="grant-title" className="text-2xl font-bold">
          {text.grantTitle}
        </h2>
        {screen.units.length === 0 ? (
          <p className="text-lg">{text.noUnits}</p>
        ) : (
          <div className={cardClass()}>
            <RoleGrantForm action={grantRoleAction} text={text} roleLabels={instance.roleLabels} units={screen.units} />
          </div>
        )}
      </section>
      <section className="flex flex-col gap-3" aria-labelledby="active-roles-title">
        <h2 id="active-roles-title" className="text-2xl font-bold">
          {text.activeTitle}
        </h2>
        {screen.roles.length === 0 ? (
          <p className="text-lg">{text.empty}</p>
        ) : (
          <TableScroll label={text.activeTitle}>
            <table className="w-full text-left text-lg">
              <thead>
                <tr>
                  <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnPerson}</th>
                  <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnRole}</th>
                  <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnUnit}</th>
                  <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnDate}</th>
                  <th className="py-2 pr-4 text-base font-semibold text-ink-muted" />
                </tr>
              </thead>
              <tbody>
                {screen.roles.map((row) => (
                  <tr key={row.id} className="border-t border-line" data-testid="role-row">
                    <td className="py-2 pr-4">{row.name ?? text.noName}</td>
                    <td className="py-2 pr-4">{instance.roleLabels[row.role]}</td>
                    <td className="py-2 pr-4">{row.unitLabel}</td>
                    <td className="py-2 pr-4">{shortDate(row.grantedAt)}</td>
                    <td className="py-2 text-right">
                      <form action={revokeRoleAction}>
                        <input type="hidden" name={ROLE_REVOKE_FIELD} value={row.id} />
                        <button type="submit" className={textLinkClass()}>
                          {text.revokeButton}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>
      {houseLeaders.units.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="house-leaders-title" data-testid="house-leaders">
          <h2 id="house-leaders-title" className="text-2xl font-bold">
            {leaderText.title}
          </h2>
          <p className="max-w-prose text-lg text-ink-muted">{leaderText.intro}</p>
          <div className={cardClass()}>
            <HouseLeaderForm
              action={grantHouseLeaderAction}
              text={{
                emailLabel: text.emailLabel,
                regionLabel: leaderText.regionLabel,
                chooseRegion: leaderText.chooseRegion,
                wholeState: text.houseLeaders.territory.wholeState,
                houseLabel: text.houseLeaders.houseLabel,
                chooseHouse: text.houseLeaders.chooseHouse,
                button: text.houseLeaders.button,
                done: leaderText.done,
                errors: { invalid: leaderText.invalid, forbidden: text.errors.forbidden, rate_limited: text.errors.rate_limited, failed: text.errors.failed },
              }}
              units={houseLeaders.units}
              houses={instance.houses.map(({ id, name }) => ({ id, name }))}
            />
          </div>
          <h3 className="text-xl font-bold">{text.houseLeaders.activeTitle}</h3>
          {houseLeaders.leaders.length === 0 ? (
            <p className="text-lg">{text.houseLeaders.empty}</p>
          ) : (
            // No celular, cada líder vira um cartão (as células empilhadas, com o rótulo de cada uma) e o Retirar fica à
            // vista no fim dele, em vez de escondido à direita da tabela (#540, revisão do #597). Do `sm` em diante, a tabela.
            <TableScroll label={text.houseLeaders.activeTitle}>
              <table className="block w-full text-left text-lg sm:table">
                <thead className="hidden sm:table-header-group">
                  <tr>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnPerson}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.houseLeaders.columnHouse}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{leaderText.regionLabel}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnDate}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted" />
                  </tr>
                </thead>
                <tbody className="block sm:table-row-group">
                  {houseLeaders.leaders.map((row) => (
                    <tr key={row.id} className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0 sm:table-row sm:py-0 sm:first:border-t" data-testid="house-leader-row">
                      <td className="font-semibold sm:py-2 sm:pr-4 sm:font-normal">{row.name ?? text.noName}</td>
                      <td className="sm:py-2 sm:pr-4">
                        <span className="text-base text-ink-muted sm:hidden">{text.houseLeaders.columnHouse}: </span>
                        {houseName(row.house)}
                      </td>
                      <td className="sm:py-2 sm:pr-4">
                        <span className="text-base text-ink-muted sm:hidden">{leaderText.regionLabel}: </span>
                        {row.unitLabel}
                      </td>
                      <td className="sm:py-2 sm:pr-4">
                        <span className="text-base text-ink-muted sm:hidden">{text.columnDate}: </span>
                        {shortDate(row.grantedAt)}
                      </td>
                      <td className="pt-1 sm:py-2 sm:text-right">
                        <form action={revokeRoleAction}>
                          <input type="hidden" name={ROLE_REVOKE_FIELD} value={row.id} />
                          <button type="submit" className={textLinkClass()} aria-label={`${text.revokeButton}: ${row.name ?? text.noName}, ${houseName(row.house)}`}>
                            {text.revokeButton}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          )}
        </section>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
