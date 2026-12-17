import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { DELETE_ACCOUNT_PATH, MY_DATA_PATH, MY_DATA_STATUS_PARAM, parseMyDataStatus } from "@/modules/privacy";
import { signOut } from "@/server/auth/actions";
import { blockedPageRedirect } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";

// Tela de quem foi bloqueado (#703, decisão da #130, opção A; ADR 0008 §1). O portão de acesso manda para cá quem está
// `blocked`, e toda outra rota volta para cá. Ela não lê dado de ninguém: só oferece os direitos do titular (LGPD art.
// 18), "Baixar meus dados" e "Excluir minha conta", e "Sair". Excluir a conta bloqueada tira o e-mail da lista de
// autorizados (o banco decide). Fora de `(conta)`, como /espera: o portão daquele grupo mandaria a pessoa de volta aqui.
export const metadata: Metadata = { title: instance.blocked.title };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function BlockedPage({ searchParams }: Props) {
  const target = await blockedPageRedirect();
  if (target) redirect(target);
  const myDataStatus = parseMyDataStatus((await searchParams)[MY_DATA_STATUS_PARAM]);
  const text = instance.blocked;
  return (
    <PageShell width="form" isCentered>
      <div className={cardClass()}>
        <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
        <p className="max-w-prose text-lg text-ink-muted">{text.message}</p>
        <form method="post" action={MY_DATA_PATH} className="flex flex-col gap-3">
          <input type="hidden" name="volta" value="bloqueado" />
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
        <Link href={DELETE_ACCOUNT_PATH} className={buttonClass("secondary", "lg")} data-testid="blocked-delete-link">
          {text.deleteLink}
        </Link>
        <form action={signOut}>
          <button type="submit" className={buttonClass("secondary", "lg")}>
            {text.signOutButton}
          </button>
        </form>
      </div>
    </PageShell>
  );
}
