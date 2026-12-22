import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { listPortfolio, maxPortfolioItems, PORTFOLIO_FIELDS, type PortfolioClient } from "@/modules/portfolio";
import { PortfolioForm } from "@/modules/portfolio/components/portfolio-form";
import { PortfolioList } from "@/modules/portfolio/components/portfolio-list";
import { ITEM_VISIBILITY_PATH } from "@/modules/public-profile";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { addPortfolioItemAction, removePortfolioItemAction } from "./actions";

export const metadata: Metadata = { title: instance.portfolio.title };

// Meu portfólio (#70, ADR 0007 §5): até 3 links. A plataforma não guarda arquivo nenhum.
export default async function PortfolioPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { user, client } = await requireUserClient();
  const items = await listPortfolio(client as unknown as PortfolioClient, user.id);
  const { feito } = await searchParams;
  const text = instance.portfolio;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="text-lg text-ink-muted">{text.intro}</p>
      <Link href={ITEM_VISIBILITY_PATH} className={`${textLinkClass()} self-start`}>
        {instance.publicProfile.visibility.link}
      </Link>
      {feito === "removido" && (
        <p role="status" className={noticeClass("success")}>
          {text.removed}
        </p>
      )}
      {(feito === "erro" || items === null) && (
        <p role="alert" className={noticeClass("error")}>
          {items === null ? text.readFailed : text.removeFailed}
        </p>
      )}
      {items?.length === 0 && <p className="text-lg">{text.empty}</p>}
      {items && items.length > 0 && (
        <PortfolioList items={items} text={text}>
          {(item) => (
            <form action={removePortfolioItemAction}>
              <input type="hidden" name={PORTFOLIO_FIELDS.item} value={item.id} />
              <button type="submit" className={buttonClass("secondary")} aria-label={`${text.remove}: ${item.title}`}>
                {text.remove}
              </button>
            </form>
          )}
        </PortfolioList>
      )}
      {items !== null && (
        <PortfolioForm
          // Depois de remover, o aviso do último acréscimo não vale mais.
          key={typeof feito === "string" ? feito : "novo"}
          action={addPortfolioItemAction}
          text={text}
          full={items.length >= maxPortfolioItems}
        />
      )}
    </PageShell>
  );
}
