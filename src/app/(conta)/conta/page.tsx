import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { canReadProblemReports, PROBLEM_REPORTS_PATH, type FeedbackClient } from "@/modules/feedback";
import { PORTFOLIO_PATH } from "@/modules/portfolio";
import { DELETE_ACCOUNT_PATH, MY_DATA_PATH, MY_DATA_STATUS_PARAM, parseMyDataStatus } from "@/modules/privacy";
import { CONTACT_VISIBILITY_PATH } from "@/modules/profiles";
import { ITEM_VISIBILITY_PATH } from "@/modules/public-profile";
import { ACCOUNT_PATH, PASSWORD_PATH, PROFILE_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.account.title };

type Item = { readonly href: string; readonly label: string };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// A área da conta (#540): a lista simples de tudo o que é configuração da própria pessoa, agrupada pelo assunto e sem
// nada escondido. "Sair" fica só no cabeçalho, sempre à vista; excluir vem por último, separado e com o aviso na
// própria página.
export default async function AccountPage({ searchParams }: Props) {
  const { client } = await requireUserClient();
  const isTriage = await canReadProblemReports(client as unknown as FeedbackClient);
  const myDataStatus = parseMyDataStatus((await searchParams)[MY_DATA_STATUS_PARAM]);
  const text = instance.account;
  const groups: ReadonlyArray<{ readonly title: string; readonly items: readonly Item[] }> = [
    {
      title: text.groups.data,
      items: [
        { href: PROFILE_PATH, label: instance.profile.editLink },
        { href: `${ACCOUNT_PATH}/habilidades`, label: instance.skills.homeLink },
        { href: PORTFOLIO_PATH, label: instance.portfolio.link },
      ],
    },
    { title: text.groups.privacy, items: [{ href: CONTACT_VISIBILITY_PATH, label: instance.contactVisibility.homeLink }, { href: ITEM_VISIBILITY_PATH, label: instance.publicProfile.visibility.title }, ...(instance.messages.enabled ? [{ href: `${ACCOUNT_PATH}/bloqueados`, label: instance.messages.blockedTitle }] : [])] },
    { title: text.groups.security, items: [{ href: PASSWORD_PATH, label: instance.password.homeLink }] },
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
        {/* O termo e "Baixar meus dados" (#20) são dois itens: ler e baixar são tarefas diferentes. O botão faz POST para
            o servidor montar o arquivo; limite ou erro voltam para cá ("volta"). */}
        <section aria-label={text.groups.term} className={cardClass()}>
          <h2 className="text-xl font-bold">{text.groups.term}</h2>
          <Link href={`${ACCOUNT_PATH}/termo`} className={action}>
            {text.termLink}
          </Link>
          <form method="post" action={MY_DATA_PATH} className="flex flex-col gap-3">
            <input type="hidden" name="volta" value="conta" />
            {myDataStatus && (
              <p role="alert" className={noticeClass("error")}>
                {myDataStatus === "limite" ? instance.myData.rateLimited : instance.myData.failed}
              </p>
            )}
            <button type="submit" aria-describedby="my-data-hint" className={`${action} w-full`}>
              {instance.myData.downloadButton}
            </button>
            <p id="my-data-hint" className="text-base text-ink-muted">
              {instance.myData.downloadHint}
            </p>
          </form>
        </section>
        {isTriage && (
          <section aria-label={instance.problemReport.queue.title} className={cardClass()}>
            <h2 className="text-xl font-bold">{instance.problemReport.queue.title}</h2>
            <Link href={PROBLEM_REPORTS_PATH} className={action}>
              {instance.problemReport.queue.link}
            </Link>
          </section>
        )}
        <section aria-label={text.groups.exit} className={cardClass()}>
          <h2 className="text-xl font-bold">{text.groups.exit}</h2>
          {/* "Excluir minha conta" (#18): a página tem o aviso e a confirmação; nada é apagado aqui. */}
          <Link href={DELETE_ACCOUNT_PATH} className={textLinkClass()}>
            {instance.deleteAccount.homeLink}
          </Link>
        </section>
      </div>
    </PageShell>
  );
}
