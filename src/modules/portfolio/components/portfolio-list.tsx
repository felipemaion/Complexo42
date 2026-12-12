// Itens do portfólio (#70). Só apresentação. A prévia usa o endereço montado pelo app (domain) e só carrega com o
// clique (video-preview); qualquer outro link é um link comum, mostrado como texto.
import type { PortfolioItem } from "../server/portfolio";
import { textLinkClass } from "@/modules/ui";
import { VideoPreview, type VideoPreviewText } from "./video-preview";

export type PortfolioListText = VideoPreviewText & { kinds: Record<PortfolioItem["kind"], string>; newTab: string; unreadable: string };

type Props = { items: readonly PortfolioItem[]; text: PortfolioListText; children?: (item: PortfolioItem) => React.ReactNode };

export function PortfolioList({ items, text, children }: Props) {
  return (
    <ul role="list" className="flex flex-col gap-4">
      {items.map((item) => (
        <li key={item.id} className="flex min-w-0 flex-col gap-2 rounded-control border border-line p-3" data-testid="portfolio-item">
          <p className="break-words text-xl font-semibold">{item.title}</p>
          <p className="text-base text-ink-muted">{text.kinds[item.kind]}</p>
          {item.view?.embed && (
            <VideoPreview src={item.view.embed} title={item.title} text={text} />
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
