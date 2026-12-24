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
  // Nome acessível do Retirar: pessoa, papel e unidade, porque a mesma pessoa pode ter o mesmo papel em duas unidades.
  const revokeLabel = (row: { name: string | null; role: keyof typeof instance.roleLabels; unitLabel: string }) =>
    `${instance.coordination.roles.revokeButton}: ${row.name ?? instance.coordination.roles.noName}, ${instance.roleLabels[row.role]}, ${row.unitLabel}`;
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
          <>
            {/* No celular, um cartão por papel, com o Retirar à vista (relatório de UX 2026-12-16, A9), como na lista de
                líderes de casa abaixo: lista de verdade no celular e tabela do `sm` em diante, uma de cada vez. */}
            <ul role="list" aria-labelledby="active-roles-title" className="flex flex-col rounded-card border border-line bg-surface px-4 shadow-card sm:hidden">
              {screen.roles.map((row) => (
                <li key={row.id} className="flex flex-col gap-1 border-t border-line py-3 text-lg first:border-t-0" data-testid="role-card">
                  <span className="font-semibold">{row.name ?? text.noName}</span>
                  <span>
                    <span className="text-base text-ink-muted">{text.columnRole}: </span>
                    {instance.roleLabels[row.role]}
                  </span>
                  <span>
                    <span className="text-base text-ink-muted">{text.columnUnit}: </span>
                    {row.unitLabel}
                  </span>
                  <span>
                    <span className="text-base text-ink-muted">{text.columnDate}: </span>
                    {shortDate(row.grantedAt)}
                  </span>
                  <form action={revokeRoleAction} className="pt-1">
                    <input type="hidden" name={ROLE_REVOKE_FIELD} value={row.id} />
                    <button type="submit" className={textLinkClass()} aria-label={revokeLabel(row)}>
                      {text.revokeButton}
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block">
            <TableScroll labelledBy="active-roles-title">
              <table className="w-full text-left text-lg">
                <thead>
                  <tr>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnPerson}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnRole}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnUnit}</th>
                    <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnDate}</th>
                    <th className="relative py-2 pr-4 text-base font-semibold text-ink-muted">
                      <span className="sr-only">{text.columnActions}</span>
                    </th>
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
                          <button type="submit" className={textLinkClass()} aria-label={revokeLabel(row)}>
                            {text.revokeButton}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            </div>
          </>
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
                done: { named: leaderText.done, already: text.houseLeaders.already },
                errors: { ...text.houseLeaders.refused, invalid: leaderText.invalid, forbidden: text.errors.forbidden, rate_limited: text.errors.rate_limited, failed: text.errors.failed },
              }}
              units={houseLeaders.units}
              houses={instance.houses.map(({ id, name }) => ({ id, name }))}
            />
          </div>
          <h3 id="house-leaders-active-title" className="text-xl font-bold">
            {text.houseLeaders.activeTitle}
          </h3>
          {houseLeaders.leaders.length === 0 ? (
            <p className="text-lg">{text.houseLeaders.empty}</p>
          ) : (
            <>
              {/* No celular, um cartão por líder, com o Retirar à vista (revisão do #597). É uma lista de verdade
                  (`role="list"` explícito: o VoiceOver do Safari tira a semântica de `ul` sem marcador), e não a tabela
                  com `display: block`, que perderia a semântica de tabela. Do `sm` em diante, a tabela; cada versão
                  fica com `display: none` no outro tamanho, então o leitor de tela lê uma só. */}
              <ul role="list" aria-labelledby="house-leaders-active-title" className="flex flex-col rounded-card border border-line bg-surface px-4 shadow-card sm:hidden">
                {houseLeaders.leaders.map((row) => (
                  <li key={row.id} className="flex flex-col gap-1 border-t border-line py-3 text-lg first:border-t-0" data-testid="house-leader-card">
                    <span className="font-semibold">{row.name ?? text.noName}</span>
                    <span>
                      <span className="text-base text-ink-muted">{text.houseLeaders.columnHouse}: </span>
                      {houseName(row.house)}
                    </span>
                    <span>
                      <span className="text-base text-ink-muted">{leaderText.regionLabel}: </span>
                      {row.unitLabel}
                    </span>
                    <span>
                      <span className="text-base text-ink-muted">{text.columnDate}: </span>
                      {shortDate(row.grantedAt)}
                    </span>
                    <form action={revokeRoleAction} className="pt-1">
                      <input type="hidden" name={ROLE_REVOKE_FIELD} value={row.id} />
                      <button type="submit" className={textLinkClass()} aria-label={`${text.revokeButton}: ${row.name ?? text.noName}, ${houseName(row.house)}`}>
                        {text.revokeButton}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
              <div className="hidden sm:block">
                <TableScroll labelledBy="house-leaders-active-title">
                  <table className="w-full text-left text-lg">
                    <thead>
                      <tr>
                        <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnPerson}</th>
                        <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.houseLeaders.columnHouse}</th>
                        <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{leaderText.regionLabel}</th>
                        <th className="py-2 pr-4 text-base font-semibold text-ink-muted">{text.columnDate}</th>
                        <th className="relative py-2 pr-4 text-base font-semibold text-ink-muted">
                          <span className="sr-only">{text.columnActions}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {houseLeaders.leaders.map((row) => (
                        <tr key={row.id} className="border-t border-line" data-testid="house-leader-row">
                          <td className="py-2 pr-4">{row.name ?? text.noName}</td>
                          <td className="py-2 pr-4">{houseName(row.house)}</td>
                          <td className="py-2 pr-4">{row.unitLabel}</td>
                          <td className="py-2 pr-4">{shortDate(row.grantedAt)}</td>
                          <td className="py-2 text-right">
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
              </div>
            </>
          )}
        </section>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
