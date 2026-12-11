// A tela de página que não existe (#540): só apresentação, com os textos e o link por parâmetro.
import type { ReactNode } from "react";
import Link from "next/link";
import { textLinkClass } from "../domain/styles";
import { PageShell } from "./page-shell";

/** `brand`: o logo e o nome, no 404 de fora da moldura logada (que não tem cabeçalho). */
type Props = Readonly<{ title: string; text: string; link: { href: string; label: string }; brand?: ReactNode }>;

export function NotFoundScreen({ title, text, link, brand }: Props) {
  return (
    <PageShell width="form">
      {brand}
      <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
      <p className="text-lg">{text}</p>
      <Link href={link.href} className={`${textLinkClass()} self-center`}>
        {link.label}
      </Link>
    </PageShell>
  );
}
