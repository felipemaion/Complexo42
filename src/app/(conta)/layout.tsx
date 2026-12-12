import { instance } from "@config/instance";
import { ReportProblem } from "@/modules/feedback/components/report-problem";
import { AppLogo } from "@/modules/houses/components/house-shield";
import { countUnreadMessages, type MessagesClient } from "@/modules/messages/server/messages";
import { AccountNav, coordinationEntry, hasCoordinationTab, PageTrail, visibleTabs } from "@/modules/navigation";
import { readCoordinationScopes, trailLabels } from "@/modules/navigation/server";
import { buttonClass, pageContainerClass } from "@/modules/ui";
import { signOut } from "@/server/auth/actions";
import { sendProblemReportAction } from "./report-actions";
import { unreadCountAction } from "./mensagens/actions";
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
  const unread = messages ? await countUnreadMessages(client as unknown as MessagesClient) : 0;
  const singleScope = coordinationEntry(scopes).kind === "direct";
  const text = instance.auth;
  return (
    <>
      {/* Cabeçalho na largura do site (#324). No celular, "Conectado como" desce para a segunda linha, antes das abas. */}
      <header className="border-b border-line bg-surface">
        <div className={`${pageContainerClass("wide")} flex flex-wrap items-center gap-x-4 gap-y-2 py-3`}>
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
              labels={{ nav: text.navLabel, tabs: text.navTabs }}
              counter={messages ? { tab: "messages", count: unread, one: instance.messages.unreadTabOne, many: instance.messages.unreadTab, load: unreadCountAction } : undefined}
            />
          )}
        </div>
      </header>
      {hasHouse && <PageTrail label={text.navTrail} pageLabels={trailLabels} hideOnScopeScreens={singleScope} className={pageContainerClass("wide")} />}
      {children}
      {/* "Reportar problema" (#604): no fim de toda tela logada. */}
      <footer className={`${pageContainerClass("wide")} pb-8 pt-4`}>
        <ReportProblem action={sendProblemReportAction} text={instance.problemReport} />
      </footer>
    </>
  );
}
