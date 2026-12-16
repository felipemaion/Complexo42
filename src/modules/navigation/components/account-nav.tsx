"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useVisiblePolling } from "@/modules/ui";
import { isScopeScreenPath } from "../domain/coordination-screens";
import { pageTrail } from "../domain/parent-path";
import { activeTab, type Tab, type TabKey } from "../domain/tabs";

type Props = {
  readonly tabs: readonly Tab[];
  readonly labels: { readonly nav: string; readonly tabs: Readonly<Record<TabKey, string>> };
  /** Contador de uma aba: o número de agora e o que o leitor de tela ouve depois dele. */
  readonly counter?: {
    readonly tab: TabKey;
    readonly count: number;
    readonly one: string;
    readonly many: string;
    readonly load: () => Promise<number>;
    /** O que o leitor de tela ouve quando o número sobe sozinho. */
    readonly arrived: string;
  };
};

const tabClass = "inline-flex min-h-11 items-center border-b-[3px] px-1.5 pt-2 pb-1.5 text-sm sm:px-2 sm:text-base font-semibold whitespace-nowrap no-underline hover:text-ink";

/**
 * Abas fixas do cabeçalho (#540): sempre à vista, também no celular, onde quebram linha (sem menu
 * sanfona nem hambúrguer). A aba atual vai pela cor, pelo traço e por `aria-current`.
 */
export function AccountNav({ tabs, labels, counter }: Props) {
  const pathname = usePathname();
  const { count, grew } = useTabCount(counter, pathname);
  // Na conversa aberta quem avisa é ela: aqui seria o mesmo aviso duas vezes.
  const isConversation = /^\/mensagens\/[0-9a-f-]{36}$/.test(pathname);
  const current = activeTab(pathname);
  return (
    <nav aria-label={labels.nav} className="order-last -mb-3 basis-full">
      <ul className="flex flex-wrap gap-x-1 sm:gap-x-2">
        {tabs.map((tab) => {
          const isCurrent = tab.key === current;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={isCurrent ? (pathname === tab.href ? "page" : "true") : undefined}
                className={`${tabClass} ${isCurrent ? "border-primary text-primary-ink" : "border-transparent text-ink-muted"}`}
                data-testid={`tab-${tab.key}`}
              >
                {labels.tabs[tab.key]}
                {counter?.tab === tab.key && count > 0 && (
                  <>
                    {/* O nome acessível é o texto visível e mais o que o número é (WCAG 2.5.3). */}
                    {" "}
                    <span className="ms-1 rounded-full bg-primary px-2 text-sm text-on-primary" data-testid={`tab-${tab.key}-count`}>
                      {count > 99 ? "99+" : count}
                    </span>
                    <span className="sr-only"> {count === 1 ? counter.one : counter.many}</span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {counter && (
        <p aria-live="polite" className="sr-only" data-testid="tab-notice">
          {grew && !isConversation ? counter.arrived : ""}
        </p>
      )}
    </nav>
  );
}

/**
 * O número acompanha a navegação e, com a aba visível, é consultado a cada 30 s (ADR 0023). A moldura não é refeita ao
 * trocar de página, então quem refaz a conta é a aba; a do carregamento vem pronta do servidor.
 */
function useTabCount(counter: Props["counter"], pathname: string): { count: number; grew: boolean } {
  const [loaded, setLoaded] = useState<number | null>(null);
  const [grew, setGrew] = useState(false);
  const first = useRef(true);
  const load = counter?.load;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let current = true;
    void load?.().then((value) => {
      if (current) setLoaded(value);
    });
    return () => {
      current = false;
    };
  }, [pathname, load]);
  // A moldura refeita (depois de uma ação ou de a tela se atualizar) traz um número novo: ele vale mais que o último lido
  // aqui. Compara o objeto, não o número: 0 de antes e 0 de agora também são leituras diferentes.
  const [seen, setSeen] = useState(counter);
  if (seen !== counter) {
    setSeen(counter);
    setLoaded(null);
  }
  const count = loaded ?? counter?.count ?? 0;
  useVisiblePolling(
    load &&
      (async () => {
        const value = await load();
        setGrew(value > count);
        setLoaded(value);
      }),
  );
  return { count, grew };
}

type TrailProps = {
  readonly label: string;
  /** Nome de cada página que pode entrar na trilha (`trailLabels`, do servidor). */
  readonly pageLabels: Readonly<Record<string, string>>;
  /**
   * Quem tem um escopo só entra direto na tela dele: ali a trilha "Coordenação" voltaria à mesma tela, então some
   * (quem tem mais de uma troca pelo submenu, #660). Nas páginas de comando ela fica e leva de volta à tela.
   */
  readonly hideOnScopeScreens?: boolean;
  readonly className?: string;
};

/**
 * Trilha da página (#540), calculada pela rota: substitui o "Voltar" do #205. As mães são links reais, então
 * funciona também em quem abriu a página por link direto; a página atual fecha a trilha, em texto e com
 * `aria-current="page"`. Página de primeiro nível não tem trilha: a aba já diz onde a pessoa está.
 */
export function PageTrail({ label, pageLabels, hideOnScopeScreens = false, className = "" }: TrailProps) {
  const pathname = usePathname();
  const { parents, current } = pageTrail(pathname);
  if (hideOnScopeScreens && isScopeScreenPath(pathname)) return null;
  const named = parents.filter((page) => pageLabels[page] !== undefined);
  if (named.length === 0) return null;
  const currentLabel = current === null ? undefined : pageLabels[current];
  return (
    <nav aria-label={label} className={`${className} pt-4 text-sm`} data-testid="trail">
      <ol className="flex flex-wrap items-center gap-x-2">
        {named.map((page, index) => (
          <li key={page} className="flex items-center gap-x-2">
            {index > 0 && <span aria-hidden="true">›</span>}
            <Link href={page}>{pageLabels[page]}</Link>
          </li>
        ))}
        {currentLabel !== undefined && (
          <li className="flex items-center gap-x-2">
            <span aria-hidden="true">›</span>
            <span aria-current="page" className="text-ink-muted">
              {currentLabel}
            </span>
          </li>
        )}
      </ol>
    </nav>
  );
}
