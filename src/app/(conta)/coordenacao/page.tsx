import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { coordinationEntry } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.coordination.title };

const big = buttonClass("secondary", "lg");

// Entrada da coordenação (#26, #540 PR 5). Com um escopo, vai direto à tela dele; com dois ou mais, o
// seletor. Sem papel com tela, volta ao início. Só conforto: cada tela e cada comando perguntam ao banco (R15).
export default async function CoordinationHome() {
  const { user, client } = await requireUserClient();
  const entry = coordinationEntry(await readCoordinationScopes(client, user.id));
  if (entry.kind === "none") redirect(HOME_PATH);
  if (entry.kind === "direct") redirect(entry.href);
  const text = instance.coordination;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.pickerIntro}</p>
      <ul className={`${cardClass()} sm:grid sm:grid-cols-2`} data-testid="coordination-picker">
        {entry.scopes.map((scope) => (
          <li key={scope.href} className="flex">
            <Link href={scope.href} className={`${big} w-full`}>
              {scope.title}
            </Link>
          </li>
        ))}
      </ul>
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {text.homeBackLink}
      </Link>
    </PageShell>
  );
}
