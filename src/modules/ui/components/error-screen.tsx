// A tela de erro (#429): só apresentação. Os textos chegam por parâmetro; nada do erro além do código opaco.
import Link from "next/link";
import { isTimeoutDigest } from "../domain/error-digest";
import { buttonClass, textLinkClass } from "../domain/styles";
import { PageShell } from "./page-shell";

export type ErrorText = { title: string; generic: string; timeout: string; retry: string; homeLink: string; reference: string };

type Props = Readonly<{ text: ErrorText; digest?: string; homeHref: string; onRetry: () => void }>;

export function ErrorScreen({ text, digest, homeHref, onRetry }: Props) {
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p role="alert" className="text-lg">
        {isTimeoutDigest(digest) ? text.timeout : text.generic}
      </p>
      <button type="button" onClick={onRetry} className={buttonClass("primary", "lg")}>
        {text.retry}
      </button>
      <Link href={homeHref} className={`${textLinkClass()} self-center`}>
        {text.homeLink}
      </Link>
      {digest && <p className="text-base break-words text-ink-muted">{text.reference.replace("{code}", digest)}</p>}
    </PageShell>
  );
}
