"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import type { CoordinationScope } from "../domain/coordination-scopes";
import { scopeNav } from "../domain/scope-nav";
import { SCOPE_PARAM } from "../domain/scope-param";

type Props = {
  /** As coordenações da pessoa, lidas pela moldura (`readCoordinationScopes`). Falha na leitura: `null`, e o submenu some. */
  readonly scopes: readonly CoordinationScope[] | null;
  readonly labels: { readonly nav: string; readonly showingAll: string };
  readonly className?: string;
};

// Nome longo de unidade quebra linha dentro do item em vez de passar da tela: o item cabe sempre inteiro à vista.
const itemClass =
  "inline-flex min-h-11 max-w-[80vw] items-center rounded-3xl border px-4 py-1.5 text-start text-sm font-semibold leading-snug no-underline sm:max-w-sm sm:text-base";

/**
 * Submenu das coordenações (#660), logo abaixo do menu principal: um link por coordenação, com o atual por
 * `aria-current`, pela cor e pelo contorno. Cabe em 390 px rolando de lado; o atual é trazido à vista.
 */
export function CoordinationScopeNav({ scopes, labels, className = "" }: Props) {
  const pathname = usePathname();
  const list = useRef<HTMLUListElement>(null);
  const escopo = useSearchParams().get(SCOPE_PARAM);
  const nav = scopeNav(scopes, pathname, escopo);
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    // Só a rolagem de lado da lista: `scrollIntoView` mexeria também na rolagem da página.
    const reveal = () => {
      const current = box.querySelector<HTMLElement>("[aria-current]");
      if (current) box.scrollLeft += current.getBoundingClientRect().left - box.getBoundingClientRect().left - 16;
    };
    // Também quando a largura muda (girar o celular, estreitar a janela) ou o item cresce com a fonte.
    const observer = new ResizeObserver(reveal);
    observer.observe(box);
    reveal();
    return () => observer.disconnect();
  }, [pathname, escopo]);
  if (!nav) return null;
  return (
    <div className={`${className} pt-3`} data-testid="scope-nav">
      <nav aria-label={labels.nav}>
        <ul ref={list} className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
          {nav.items.map((item) => (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={item.current ?? undefined}
                className={`${itemClass} ${item.current ? "border-primary bg-primary text-on-primary" : "border-line bg-surface text-ink hover:border-primary"}`}
              >
                {item.title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {nav.showingAll && (
        <p className="pt-1 text-sm text-ink-muted" data-testid="scope-nav-all">
          {labels.showingAll}
        </p>
      )}
    </div>
  );
}
