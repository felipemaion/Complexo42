import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH, ROLE_REVOKE_FIELD, RoleGrantForm, readCoordinationMenu, readRoleGrantsScreen } from "@/modules/access";
import { requireUserClient } from "@/server/auth/session";
import { shortDate } from "../casas/format";
import { grantRoleAction, revokeRoleAction } from "./actions";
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
  const screen = await readRoleGrantsScreen(client, user.id);
  const text = instance.coordination.roles;
  const revokeError = revokeErrors.find((code) => code === query.erro);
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
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
