import type { Metadata } from "next";
import Link from "next/link";
import { consentTerm } from "@config/consent";
import { instance } from "@config/instance";
import { ConsentTermView } from "@/modules/privacy";
import { LOGIN_PATH } from "@/server/auth/routes";
import { cardClass, PageShell, textLinkClass } from "@/modules/ui";

// Fora dos buscadores até o jurídico validar o termo (#7); decisão do gestor em 24/12/2026.
export const metadata: Metadata = { title: consentTerm.title, robots: { index: false, follow: false } };

// O termo vigente, só para ler, sem login (B2, UX 16/12). O texto é o mesmo de /termo, sem a introdução do aceite; o
// aceite continua só em /termo.
export default function PrivacyPage() {
  // No alto e no fim: a página é longa no celular.
  const back = (
    <p className="text-center">
      <Link href={LOGIN_PATH} className={textLinkClass()}>
        {instance.auth.privacyBack}
      </Link>
    </p>
  );
  return (
    <PageShell width="form">
      {back}
      <div className={cardClass()}>
        <ConsentTermView term={consentTerm} intro="" />
      </div>
      {back}
    </PageShell>
  );
}
