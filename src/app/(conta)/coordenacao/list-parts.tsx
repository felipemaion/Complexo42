// Busca e páginas das listas da coordenação: equipes (#675, #677) e missões abertas (#812). Sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { buttonClass, fieldClass, textLinkClass } from "@/modules/ui";

const text = instance.teams;

type SearchProps = Readonly<{
  id: string;
  path: string;
  label: string;
  query: string;
  /** O resultado em uma frase, só com busca feita. */
  result: string;
  clearHref: string;
  /** O que a busca mantém no endereço (recorte, filtro). A página não vai: buscar volta para a primeira. */
  keep?: Readonly<Record<string, string>>;
}>;

export function ListSearch({ id, path, label, query, result, clearHref, keep = {} }: SearchProps) {
  return (
    <>
      <form action={path} role="search" className="flex max-w-xl flex-col gap-2">
        {Object.entries(keep).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <label htmlFor={id} className="text-lg font-bold">
          {label}
        </label>
        <div className="flex flex-wrap gap-2">
          <input id={id} name="q" type="search" defaultValue={query} maxLength={80} autoComplete="off" className={`${fieldClass()} min-w-0 flex-1`} />
          <button type="submit" className={buttonClass("secondary", "md")}>
            {text.searchButton}
          </button>
        </div>
      </form>
      {query && (
        <p className="flex flex-wrap items-center gap-3 text-base">
          <span role="status">{result}</span>
          <Link href={clearHref} className={textLinkClass()}>
            {text.searchClear}
          </Link>
        </p>
      )}
    </>
  );
}

/** Anterior e próxima; `href` guarda a busca e o recorte. Uma página só não mostra nada. */
export function ListPager({ label, page, pages, href }: Readonly<{ label: string; page: number; pages: number; href: (page: number) => string }>) {
  if (pages < 2) return null;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-3">
      {page > 1 && (
        <Link href={href(page - 1)} className={buttonClass("secondary", "md")}>
          {text.pagePrevious}
        </Link>
      )}
      <span className="text-base">{text.pageStatus.replace("{page}", String(page)).replace("{pages}", String(pages))}</span>
      {page < pages && (
        <Link href={href(page + 1)} className={buttonClass("secondary", "md")}>
          {text.pageNext}
        </Link>
      )}
    </nav>
  );
}
