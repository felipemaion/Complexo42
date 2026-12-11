"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { trailOf } from "../domain/parent-path";
import { activeTab, type Tab, type TabKey } from "../domain/tabs";

type Props = {
  readonly tabs: readonly Tab[];
  readonly labels: { readonly nav: string; readonly tabs: Readonly<Record<TabKey, string>> };
};

const tabClass = "inline-flex min-h-11 items-center border-b-[3px] px-2 pt-2 pb-1.5 font-semibold whitespace-nowrap no-underline hover:text-ink";

/**
 * Abas fixas do cabeçalho (#540): sempre à vista, também no celular, onde quebram linha (sem menu
 * sanfona nem hambúrguer). A aba atual vai pela cor, pelo traço e por `aria-current`.
 */
export function AccountNav({ tabs, labels }: Props) {
  const pathname = usePathname();
  const current = activeTab(pathname);
  return (
    <nav aria-label={labels.nav} className="order-last -mb-3 basis-full">
      <ul className="flex flex-wrap gap-x-2">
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
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type TrailProps = {
  readonly label: string;
  /** Nome de cada página que pode entrar na trilha (`trailLabels`, do servidor). */
  readonly pageLabels: Readonly<Record<string, string>>;
  readonly className?: string;
};

/**
 * Trilha da página (#540), calculada pela rota: substitui o "Voltar" do #205. Links reais, então
 * funciona também em quem abriu a página por link direto. Página de primeiro nível não tem trilha.
 */
export function PageTrail({ label, pageLabels, className = "" }: TrailProps) {
  const trail = trailOf(usePathname()).filter((page) => pageLabels[page] !== undefined);
  if (trail.length === 0) return null;
  return (
    <nav aria-label={label} className={`${className} pt-4 text-sm`} data-testid="trail">
      <ol className="flex flex-wrap items-center gap-x-2">
        {trail.map((page, index) => (
          <li key={page} className="flex items-center gap-x-2">
            {index > 0 && <span aria-hidden="true">›</span>}
            <Link href={page}>{pageLabels[page]}</Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
