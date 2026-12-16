import { instance } from "@config/instance";
import { ReportProblem } from "@/modules/feedback/components/report-problem";
import { AppLogo } from "@/modules/houses/components/house-shield";
import { readApprovalCount, readContactCount } from "./counters";
import { readUnreadCount } from "./unread";
import { AccountNav, CoordinationScopeNav, coordinationEntry, hasCoordinationTab, PageTrail, visibleTabs } from "@/modules/navigation";
import { readCoordinationScopes, trailLabels } from "@/modules/navigation/server";
import { buttonClass, footerContainerClass, pageContainerClass } from "@/modules/ui";
import { signOut } from "@/server/auth/actions";
import { sendProblemReportAction } from "./report-actions";
import { pendingHouseRedirect, requireUserClientBeforeHouse } from "@/server/auth/session";

// Moldura das páginas autenticadas (#9). Toda página aqui dentro passa por requireUser
// (sessão + access_status). O cabeçalho traz as abas das áreas e, abaixo, a trilha da página (#540), e
// mostra em qual conta a pessoa está, com o e-mail mascarado (M1): quem foi logado na conta de outra
// pessoa percebe na hora.
export default async function AccountLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // A casa é conferida por cada página (requireUser): a tela da casa também mora aqui (ADR 0017).
  const { user, client } = await requireUserClientBeforeHouse();
  // Sem casa a pessoa só vê a tela da casa: as abas e a trilha não levam a lugar nenhum (ADR 0017).
  const hasHouse = (await pendingHouseRedirect()) === null;
  // A aba Coordenação só com papel; falha na leitura esconde a aba (falha fechada). Só conforto (R15).
  const scopes = hasHouse ? await readCoordinationScopes(client, user.id) : null;
  const messages = hasHouse && instance.messages.enabled;
  const tabs = hasHouse ? visibleTabs({ hasCoordination: hasCoordinationTab(scopes), hasMessages: messages }) : [];
  const coordination = tabs.some((tab) => tab.key === "coordination");
  const [unread, contact, deliveries] = await Promise.all([
    messages ? readUnreadCount() : 0,
    hasHouse ? readContactCount() : 0,
    coordination ? readApprovalCount() : 0,
  ]);
  // Os contadores das abas (#591, #637 e as não lidas): somem no zero.
  const counters = [
    { tab: "messages" as const, field: "count" as const, count: unread, one: instance.messages.unreadTabOne, many: instance.messages.unreadTab, arrived: instance.messages.newMessageNotice },
    { tab: "account" as const, field: "contact" as const, count: contact, one: instance.contactRequest.pendingOne, many: instance.contactRequest.pendingMany, arrived: instance.contactRequest.pendingArrived },
    { tab: "coordination" as const, field: "deliveries" as const, count: deliveries, one: instance.activities.approvalsOne, many: instance.activities.approvalsMany, arrived: instance.activities.approvalsArrived },
  ];
  const singleScope = coordinationEntry(scopes).kind === "direct";
  const text = instance.auth;
  return (
    <>
      {/* Cabeçalho na largura do site (#324). No celular, "Conectado como" desce para a segunda linha, antes das abas. */}
      <header className="border-b border-line bg-surface">
        <div className={`${pageContainerClass("wide")} flex flex-wrap items-center gap-x-4 gap-y-1 py-2 sm:gap-y-2 sm:py-3`}>
          <div className="flex items-center gap-3">
            <AppLogo name={instance.name} size={40} />
            <span aria-hidden="true" className="hidden font-display text-lg md:inline">
              {instance.shortName}
            </span>
          </div>
          <p className="order-last basis-full text-sm text-ink-muted sm:order-none sm:ms-auto sm:basis-auto sm:text-base" data-testid="connected-as">
            {text.connectedAs} <strong className="text-ink">{user.maskedEmail}</strong>
          </p>
          <form action={signOut} className="ms-auto sm:ms-0">
            <button type="submit" className={buttonClass("secondary")}>
              {text.signOutButton}
            </button>
          </form>
          {/* As abas fecham o cabeçalho, numa linha só delas (quebram linha no celular). */}
          {hasHouse && (
            <AccountNav
              tabs={tabs}
              labels={{ nav: text.navLabel, tabs: text.navTabs, short: text.navTabsShort }}
              counters={counters}
              countsUrl={messages ? "/mensagens/pulso?de=contador" : undefined}
            />
          )}
        </div>
      </header>
      {/* As coordenações de quem tem mais de uma (#660), logo abaixo do menu principal. */}
      {hasHouse && (
        <CoordinationScopeNav
          scopes={scopes}
          labels={{ nav: instance.coordination.scopeNav.label, showingAll: instance.coordination.scopeNav.showingAll }}
          className={pageContainerClass("wide")}
        />
      )}
      {hasHouse && <PageTrail label={text.navTrail} pageLabels={trailLabels} hideOnScopeScreens={singleScope} className={pageContainerClass("wide")} />}
      {children}
      {/* "Reportar problema" (#604): no fim de toda tela logada. */}
      <footer className={`${footerContainerClass()} pb-8 pt-4`}>
        <ReportProblem action={sendProblemReportAction} text={instance.problemReport} />
      </footer>
    </>
  );
}
