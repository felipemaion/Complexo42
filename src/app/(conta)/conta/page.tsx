import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { DELETE_ACCOUNT_PATH } from "@/modules/privacy";
import { CONTACT_VISIBILITY_PATH } from "@/modules/profiles";
import { signOut } from "@/server/auth/actions";
import { ACCOUNT_PATH, PASSWORD_PATH, PROFILE_PATH } from "@/server/auth/routes";
import { requireUser } from "@/server/auth/session";
import { buttonClass, cardClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.account.title };

type Item = { readonly href: string; readonly label: string };

// A área da conta (#540): a lista simples de tudo o que é configuração da própria pessoa, agrupada pelo assunto e sem
// nada escondido. Sair e excluir ficam por último; excluir, separado e com o aviso na própria página.
export default async function AccountPage() {
  await requireUser();
  const text = instance.account;
  const groups: ReadonlyArray<{ readonly title: string; readonly items: readonly Item[] }> = [
    {
      title: text.groups.data,
      items: [
        { href: PROFILE_PATH, label: instance.profile.editLink },
        { href: `${ACCOUNT_PATH}/habilidades`, label: instance.skills.homeLink },
      ],
    },
    { title: text.groups.privacy, items: [{ href: CONTACT_VISIBILITY_PATH, label: instance.contactVisibility.homeLink }] },
    { title: text.groups.security, items: [{ href: PASSWORD_PATH, label: instance.password.homeLink }] },
    { title: text.groups.term, items: [{ href: `${ACCOUNT_PATH}/termo`, label: text.termLink }] },
  ];
  const action = buttonClass("secondary", "lg");
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <div className="grid gap-6 sm:grid-cols-2">
        {groups.map((group) => (
          <section key={group.title} aria-label={group.title} className={cardClass()}>
            <h2 className="text-xl font-bold">{group.title}</h2>
            {group.items.map((item) => (
              <Link key={item.href} href={item.href} className={action}>
                {item.label}
              </Link>
            ))}
          </section>
        ))}
        <section aria-label={text.groups.exit} className={cardClass()}>
          <h2 className="text-xl font-bold">{text.groups.exit}</h2>
          <form action={signOut}>
            <button type="submit" className={`${action} w-full`}>
              {instance.auth.signOutButton}
            </button>
          </form>
          {/* "Excluir minha conta" (#18): a página tem o aviso e a confirmação; nada é apagado aqui. */}
          <Link href={DELETE_ACCOUNT_PATH} className={textLinkClass()}>
            {instance.deleteAccount.homeLink}
          </Link>
        </section>
      </div>
    </PageShell>
  );
}
