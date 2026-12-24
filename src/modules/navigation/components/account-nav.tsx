"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { CountBadge, readPoll, useVisiblePolling } from "@/modules/ui";
import { isScopeScreenPath } from "../domain/coordination-screens";
import { pageTrail } from "../domain/parent-path";
import { activeTab, type Tab, type TabKey } from "../domain/tabs";
import { TAB_BADGE_CLASS } from "../domain/tab-style";
import { SCOPE_PARAM, SCOPED_PATHS, scopeHrefFromParam } from "../domain/scope-param";

/** Contador de uma aba: o número de agora e o que o leitor de tela ouve depois dele. */
export type TabCounter = {
  readonly tab: TabKey;
  /** Que campo da consulta periódica é o dele. */
  readonly field: "count" | "contact" | "deliveries";
  readonly count: number;
  readonly one: string;
  readonly many: string;
  /** O que o leitor de tela ouve quando o número sobe sozinho. */
  readonly arrived: string;
};

type Props = {
  readonly tabs: readonly Tab[];
  readonly labels: {
    readonly nav: string;
    readonly tabs: Readonly<Record<TabKey, string>>;
    /** Rótulo curto abaixo de 480 px (`navTabsShort`); a Conta, ali, vira só ícone. */
    readonly short?: Readonly<Partial<Record<TabKey, string>>>;
  };
  readonly counters?: readonly TabCounter[];
  /** De onde vêm os números de agora. */
  readonly countsUrl?: string;
};

const tabClass = "max-[480px]:tracking-tight inline-flex min-h-11 items-center border-b-[3px] px-0.5 pt-2 pb-1.5 text-sm focus-visible:-outline-offset-3 sm:px-2 sm:focus-visible:outline-offset-3 sm:text-base font-semibold whitespace-nowrap no-underline hover:text-ink";

/**
 * Abas fixas do cabeçalho (#540): sempre à vista, sem menu sanfona nem hambúrguer. A aba atual vai pela cor, pelo
 * traço e por `aria-current`. No celular ficam numa linha só (relatório de UX 2026-12-16, A14: quebrar em duas
 * deixava "Conta" sozinha e o cabeçalho com ~140 px): cabem em 360 mesmo as seis de quem coordena,
 * no pior caso (contador de dois dígitos nas Mensagens e na Conta e fonte 10% maior; #709 e #837; no Linux do CI a fonte
 * sai ~6% mais larga), com folga mínima nas abas, a sobra repartida entre elas e, abaixo de 480 px, rótulo curto e a
 * Conta só com ícone (`TabLabel`). Se ainda assim não couber (fonte muito grande, terceiro contador), só a linha rola de
 * lado, com uma seta na ponta onde há aba escondida e a aba atual trazida para a vista. Nada passa da borda de baixo do
 * cabeçalho: a folga para o foco é só dos lados (`px-1` com `-mx-3`, no celular), e no celular o contorno de foco das
 * abas fica para dentro, onde a rolagem não o corta.
 */
export function AccountNav({ tabs, labels, counters = none, countsUrl }: Props) {
  const pathname = usePathname();
  const { counts, grew } = useTabCounts(counters, countsUrl, pathname);
  // Na conversa aberta quem avisa é ela: aqui seria o mesmo aviso duas vezes.
  const isConversation = /^\/mensagens\/[0-9a-f-]{36}$/.test(pathname);
  const current = activeTab(pathname);
  const row = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = row.current;
    const active = list?.querySelector<HTMLElement>("[aria-current]");
    // Só a linha rola (nunca a página): a aba atual vai para o meio, se a linha não couber inteira.
    if (list && active && list.scrollWidth > list.clientWidth) list.scrollLeft = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2;
  }, [current]);
  const hidden = useHiddenTabs(row);
  return (
    <nav aria-label={labels.nav} className="order-last relative -mb-2 min-w-0 basis-full sm:-mb-3">
      <ul ref={row} className="relative -mx-3 flex justify-between overflow-x-auto px-1 sm:mx-0 sm:justify-start sm:flex-wrap sm:gap-x-2 sm:overflow-visible sm:px-0">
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
                <TabLabel label={labels.tabs[tab.key]} short={labels.short?.[tab.key]} icon={tab.key === "account"} />
                {counters.map(
                  (counter, index) =>
                    counter.tab === tab.key && (
                      <CountBadge key={counter.field} count={counts[index]!} one={counter.one} many={counter.many} testId={`tab-${tab.key}-count`} className={TAB_BADGE_CLASS} />
                    ),
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {hidden.left && <MoreTabs side="left" />}
      {hidden.right && <MoreTabs side="right" />}
      {countsUrl && (
        <p aria-live="polite" className="sr-only" data-testid="tab-notice">
          {counters
            .map((counter, index) => ({ counter, count: counts[index]! }))
            .filter(({ counter }) => grew.includes(counter.field) && !(isConversation && counter.field === "count"))
            .map(({ counter, count }) => `${counter.arrived} ${count} ${count === 1 ? counter.one : counter.many}.`)
            .join(" ")}
        </p>
      )}
    </nav>
  );
}

const none: readonly TabCounter[] = [];

/** De que lados há aba fora da vista. Muda com a rolagem, a largura da tela e o tamanho das abas (fonte, contadores). */
function useHiddenTabs(row: RefObject<HTMLUListElement | null>) {
  const [hidden, setHidden] = useState({ left: false, right: false });
  useEffect(() => {
    const list = row.current;
    if (!list) return;
    const check = () => {
      // 1 px de folga: larguras fracionárias com zoom.
      const left = list.scrollLeft > 1;
      const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
      setHidden((before) => (before.left === left && before.right === right ? before : { left, right }));
    };
    check();
    list.addEventListener("scroll", check, { passive: true });
    // O jsdom não tem ResizeObserver.
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    for (const element of [list, ...list.children]) sizes?.observe(element);
    return () => {
      list.removeEventListener("scroll", check);
      sizes?.disconnect();
    };
  }, [row]);
  return hidden;
}

/** A seta sobre a ponta da linha: só um sinal (o toque passa para a aba), porque o teclado já rola ao focar. */
function MoreTabs({ side }: { side: "left" | "right" }) {
  const place = side === "left" ? "-left-3 justify-start bg-linear-to-r" : "-right-3 justify-end bg-linear-to-l";
  return (
    <span aria-hidden="true" data-testid={`tabs-more-${side}`} className={`pointer-events-none absolute inset-y-0 ${place} flex w-10 items-center from-surface from-50% to-transparent px-1 text-2xl font-bold text-primary-ink sm:hidden`}>
      {side === "left" ? "‹" : "›"}
    </span>
  );
}

/**
 * Abaixo de 480 px a linha precisa caber com um contador de dois dígitos e a fonte 10% maior (revisão do #709): ali a
 * aba mostra o rótulo curto (por `content`, fora do texto) ou só o ícone, e o rótulo inteiro fica para o leitor de tela,
 * como nome acessível. Acima de 480 px, o rótulo inteiro à vista.
 */
function TabLabel({ label, short, icon }: { label: string; short?: string; icon: boolean }) {
  if (!icon && short === undefined) return label;
  return (
    <>
      {icon ? (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[1.25em] min-[480px]:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      ) : (
        <span aria-hidden="true" data-short={short} className="before:content-[attr(data-short)] min-[480px]:hidden" />
      )}
      <span className="max-[480px]:sr-only">{label}</span>
    </>
  );
}

/**
 * Os números acompanham a navegação e, com a aba visível, são consultados a cada 30 s (ADR 0023). A moldura não é refeita
 * ao trocar de página, então quem refaz a conta é a aba; a do carregamento vem pronta do servidor.
 *
 * Cada leitura fica marcada com a moldura de quando saiu: ela anda ao lado das ações, e a que saiu antes de "marcar como
 * lida" não pode valer sobre a moldura refeita depois, que já traz o número novo.
 */
function useTabCounts(counters: readonly TabCounter[], url: string | undefined, pathname: string): { counts: number[]; grew: string[] } {
  type Read = Partial<Record<TabCounter["field"], number>>;
  const [loaded, setLoaded] = useState<{ frame: readonly TabCounter[]; values: Read } | null>(null);
  const [grew, setGrew] = useState<string[]>([]);
  const first = useRef(true);
  const frame = useRef(counters);
  useEffect(() => {
    frame.current = counters;
  }, [counters]);
  const load = useCallback(async () => {
    const asked = frame.current;
    const values = url ? ((await readPoll(url)) as Read | null) : null;
    return values ? { frame: asked, values } : null;
  }, [url]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let current = true;
    void load().then((read) => {
      if (current && read) setLoaded(read);
    });
    return () => {
      current = false;
    };
  }, [pathname, load]);
  const fresh = loaded && loaded.frame === counters ? loaded.values : null;
  const counts = counters.map((counter) => fresh?.[counter.field] ?? counter.count);
  useVisiblePolling(
    url
      ? async () => {
          const read = await load();
          if (!read) return;
          setGrew(counters.flatMap((counter, index) => ((read.values[counter.field] ?? 0) > counts[index]! ? [counter.field] : [])));
          setLoaded(read);
        }
      : undefined,
  );
  return { counts, grew };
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
  // Numa tela recortada (#661), "Coordenação" volta à tela do escopo, não ao seletor.
  const escopo = useSearchParams().get(SCOPE_PARAM);
  const scopeScreen = SCOPED_PATHS.has(pathname) ? scopeHrefFromParam(escopo) : null;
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
            {/* Alvo de toque de 28 px (o mínimo da WCAG 2.2 é 24; o texto pequeno dava 23). */}
            <Link href={page === "/coordenacao" && scopeScreen ? scopeScreen : page} className="inline-flex min-h-7 items-center">
              {pageLabels[page]}
            </Link>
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
