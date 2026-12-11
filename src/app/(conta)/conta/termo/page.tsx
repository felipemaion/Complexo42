import type { Metadata } from "next";
import { consentTerm } from "@config/consent";
import { instance } from "@config/instance";
import { ConsentTermView, MY_DATA_PATH, MY_DATA_STATUS_PARAM, parseMyDataStatus } from "@/modules/privacy";
import { requireUser } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";

export const metadata: Metadata = { title: instance.account.termTitle };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// O termo aceito, só para ler (#540), e "Baixar meus dados" (#20). Quem chega aqui já passou pelo portão do termo
// (/termo, que continua sendo o lugar do aceite): o texto é o da versão vigente, a única que o banco aceita.
export default async function AcceptedTermPage({ searchParams }: Props) {
  await requireUser();
  const myDataStatus = parseMyDataStatus((await searchParams)[MY_DATA_STATUS_PARAM]);
  return (
    <PageShell width="form">
      <div className={cardClass()}>
        <ConsentTermView term={consentTerm} />
      </div>
      {/* POST para o servidor montar o arquivo; nada no navegador. Limite ou erro voltam para cá ("volta"). */}
      <form method="post" action={MY_DATA_PATH} className={cardClass()}>
        <p className="text-lg text-ink-muted">{instance.account.termIntro}</p>
        <input type="hidden" name="volta" value="termo" />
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
    </PageShell>
  );
}
