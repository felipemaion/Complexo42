// Itens do portfólio (#70). Só apresentação. A prévia é um iframe com o endereço montado pelo app (domain), com
// sandbox e sem popup; qualquer outro link é um link comum, mostrado como texto.
import type { PortfolioItem } from "../server/portfolio";
import { textLinkClass } from "@/modules/ui";

export type PortfolioListText = { kinds: Record<PortfolioItem["kind"], string>; previewTitle: string; newTab: string; unreadable: string };

type Props = { items: readonly PortfolioItem[]; text: PortfolioListText; children?: (item: PortfolioItem) => React.ReactNode };

export function PortfolioList({ items, text, children }: Props) {
  return (
    <ul role="list" className="flex flex-col gap-4">
      {items.map((item) => (
        <li key={item.id} className="flex min-w-0 flex-col gap-2 rounded-control border border-line p-3" data-testid="portfolio-item">
          <p className="break-words text-xl font-semibold">{item.title}</p>
          <p className="text-base text-ink-muted">{text.kinds[item.kind]}</p>
          {item.view?.embed && (
            <iframe
              src={item.view.embed}
              title={`${text.previewTitle}: ${item.title}`}
              sandbox="allow-scripts allow-same-origin allow-presentation"
              referrerPolicy="strict-origin-when-cross-origin"
              loading="lazy"
              allowFullScreen
              className="aspect-video w-full rounded-control border border-line"
            />
          )}
          {item.view ? (
            <a href={item.view.href} target="_blank" rel="noopener noreferrer" className={`${textLinkClass()} self-start break-all`}>
              {item.view.text}
              <span className="sr-only"> ({text.newTab})</span>
            </a>
          ) : (
            <p className="text-lg">{text.unreadable}</p>
          )}
          {children?.(item)}
        </li>
      ))}
    </ul>
  );
}
