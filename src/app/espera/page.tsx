import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { DELETE_ACCOUNT_PATH, MY_DATA_PATH, MY_DATA_STATUS_PARAM, parseMyDataStatus } from "@/modules/privacy";
import { signOut } from "@/server/auth/actions";
import { waitlistPageRedirect, waitlistReason } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

// Tela de quem está na lista de espera (ADR 0008 §1, #26). Não lê dado de ninguém: quem está em
// `waitlisted` só tem o próprio perfil. O fluxo de login (#9) redireciona para cá quando o acesso é
// `waitlisted`. Com sessão, o portão de acesso decide (#195): quem já foi liberado vai para dentro em
// vez de ver a espera. Sem sessão, segue só o texto fixo. "Sair" encerra a sessão (a mesma ação do
// resto do app) e volta ao login, para trocar de conta.
export const metadata: Metadata = { title: instance.waitlist.title };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function WaitlistPage({ searchParams }: Props) {
  const target = await waitlistPageRedirect();
  if (target) redirect(target);
  const myDataStatus = parseMyDataStatus((await searchParams)[MY_DATA_STATUS_PARAM]);
  // Na lista, mas com o cadastro fechado (#701): o motivo é outro, e ninguém precisa analisar nada.
  const text = (await waitlistReason()) === "registration" ? instance.waitlist.registrationClosed : instance.waitlist;
  return (
    <PageShell width="form" isCentered>
      <div className={cardClass()}>
        <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
        <p className="max-w-prose text-lg text-ink-muted">{text.message}</p>
        {/* Direito de acesso também para quem espera (#130, LGPD art. 18): o mesmo POST do início, que volta para cá. */}
        <form method="post" action={MY_DATA_PATH} className="flex flex-col gap-3">
          <input type="hidden" name="volta" value="espera" />
          {myDataStatus && (
            <p role="alert" className={noticeClass("error")}>
              {myDataStatus === "limite" ? instance.myData.rateLimited : instance.myData.failed}
            </p>
          )}
          <button type="submit" aria-describedby="my-data-hint" className={buttonClass("secondary", "lg")}>
            {instance.myData.downloadButton}
          </button>
          <p id="my-data-hint" className="text-base text-ink-muted">
            {instance.myData.downloadHint}
          </p>
        </form>
        <form action={signOut}>
          <button type="submit" className={buttonClass("secondary", "lg")}>
            {instance.waitlist.signOutButton}
          </button>
        </form>
        {/* Quem espera também pode excluir a conta (#18, LGPD art. 18, VI). Sem sessão, o link
            leva ao login. */}
        <Link href={DELETE_ACCOUNT_PATH} className={textLinkClass()}>
          {instance.deleteAccount.homeLink}
        </Link>
      </div>
    </PageShell>
  );
}
