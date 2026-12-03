import type { Metadata } from "next";
import { cookies } from "next/headers";
import { instance } from "@config/instance";
import { confirmMagicLinkAction } from "@/server/auth/actions";
import { MAGIC_LINK_COOKIE, MAGIC_LINK_NONCE_FIELD, parseMagicLinkCookie } from "@/server/auth/magic-link-cookie";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";

// `strict-origin`: no `Referer` só a origem. Vai também como cabeçalho da rota (next.config.ts), que vale desde o primeiro
// pedido. Não pode ser `no-referrer`: com ele o POST do botão sem JavaScript sai com `Origin: null`, e o Next recusa a
// server action (#422).
export const metadata: Metadata = { title: instance.auth.confirmTitle, referrer: "strict-origin" };

// Página do link mágico (#9, M1/M5). O GET só mostra o botão: pré-visualização do e-mail ou
// antivírus que abrem o link não gastam o token, e ninguém entra na conta de outra pessoa só por
// abrir um link. O proxy tira o token da URL e o guarda em cookie (magic-link-cookie.ts); o login
// acontece no POST do botão (server action, com checagem de origem).
export default async function ConfirmPage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const text = instance.auth;
  const isHalfChanged = (await searchParams).aviso === "falta-o-outro";
  const link = parseMagicLinkCookie((await cookies()).get(MAGIC_LINK_COOKIE)?.value);
  return (
    <PageShell width="form" isCentered>
      <div className={cardClass()}>
        <h1 className="text-3xl font-bold sm:text-4xl">{text.confirmTitle}</h1>
        {isHalfChanged ? (
          <p role="status" className={noticeClass("success")}>
            {text.emailChangePending}
          </p>
        ) : link ? (
          <form action={confirmMagicLinkAction} className="flex flex-col gap-6">
            <p className="text-lg text-ink-muted">{text.confirmMessage}</p>
            {/* Só o nonce: o token não volta ao HTML. */}
            <input type="hidden" name={MAGIC_LINK_NONCE_FIELD} value={link.nonce} />
            <button type="submit" className={buttonClass("primary", "lg")}>
              {text.confirmButton}
            </button>
          </form>
        ) : (
          <p role="alert" className={noticeClass("error")}>
            {text.errors.failed}
          </p>
        )}
      </div>
    </PageShell>
  );
}
