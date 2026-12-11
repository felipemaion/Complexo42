import type { Metadata } from "next";
import { consentTerm } from "@config/consent";
import { instance } from "@config/instance";
import { ConsentTermView } from "@/modules/privacy";
import { requireUser } from "@/server/auth/session";
import { cardClass, PageShell } from "@/modules/ui";

export const metadata: Metadata = { title: instance.account.termTitle };

// O termo aceito, só para ler (#540). "Baixar meus dados" é um item próprio da Conta. Quem chega aqui já passou pelo
// portão do termo (/termo, que continua sendo o lugar do aceite): o texto é o da versão vigente, a única que o banco
// aceita.
export default async function AcceptedTermPage() {
  await requireUser();
  const text = instance.account;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.termTitle}</h1>
      <div className={cardClass()}>
        <ConsentTermView term={consentTerm} titleTag="h2" intro={text.termIntro} />
      </div>
    </PageShell>
  );
}
