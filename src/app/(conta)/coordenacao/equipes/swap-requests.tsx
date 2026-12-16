import { instance } from "@config/instance";
import { swapDay, type ManagedTeam, type TeamSwapQueueItem } from "@/modules/teams";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, fieldClass, noticeClass, SubmitButton } from "@/modules/ui";
import { decideSwapAction } from "./swap-actions";

const t = instance.teamSwap.coordination;
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);

/** Um botão de decisão: o formulário leva só o pedido e a ação; o banco confere o resto. */
function DecideButton({ requestId, action, label, ariaLabel, variant, escopo }: Readonly<{
  escopo: string | null;
  requestId: string;
  action: "aprovar" | "recusar";
  label: string;
  ariaLabel: string;
  variant: "primary" | "secondary";
}>) {
  return (
    <form action={decideSwapAction}>
      <input type="hidden" name="pedido" value={requestId} />
      <input type="hidden" name="acao" value={action} />
      {escopo && <input type="hidden" name="escopo" value={escopo} />}
      <SubmitButton className={buttonClass(variant)} pendingLabel={t.saving} aria-label={ariaLabel}>
        {label}
      </SubmitButton>
    </form>
  );
}

// Pedidos de troca de equipe (#607) na tela de equipes: só para quem é gestão (manager) em algum lugar, que é quem
// decide. Conforto, não segurança (R15): `decide_team_swap` confere o alcance sobre a equipe atual e a de destino.
export function SwapRequests({ queue, teams, done, error, escopo }: Readonly<{
  escopo: string | null;
  queue: TeamSwapQueueItem[] | null;
  teams: ManagedTeam[];
  done: string | undefined;
  error: string | undefined;
}>) {
  const doneText = lookupOwn(t.done, done);
  const errorText = lookupOwn(t.errors, error);
  return (
    <section id="pedidos-de-troca" aria-labelledby="swap-requests-title" className="flex scroll-mt-6 flex-col gap-3" data-testid="swap-requests">
      <h2 id="swap-requests-title" className="text-xl font-bold">
        {t.title}
      </h2>
      <p className="max-w-prose text-base text-ink-muted">{t.intro}</p>
      {doneText && (
        <p role="status" className={noticeClass("success")} data-testid="swap-decided">
          {doneText}
        </p>
      )}
      {errorText && (
        <p role="alert" className={noticeClass("error")}>
          {errorText}
        </p>
      )}
      {queue === null ? (
        <p role="alert" className={noticeClass("error")}>
          {t.loadFailed}
        </p>
      ) : queue.length === 0 ? (
        <p className="text-lg text-ink-muted" data-testid="swap-requests-empty">
          {t.empty}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {queue.map((item) => {
            const name = item.name ?? t.unnamed;
            const targets = teams.filter((team) => team.id !== item.fromTeamId);
            return (
              <li key={item.id} className={cardClass()} data-testid="swap-request">
                <p className="text-lg font-bold break-words">{name}</p>
                <p className="text-base break-words">
                  {fill(t.line, { from: item.fromTeamName, to: item.toTeamName ?? t.anyTeam, date: swapDay(item.createdAt) })}
                </p>
                <div className="flex flex-wrap gap-3">
                  {item.toTeamId && item.toTeamName && (
                    <DecideButton
                      escopo={escopo}
                      requestId={item.id}
                      action="aprovar"
                      variant="primary"
                      label={fill(t.approveTo, { team: item.toTeamName })}
                      ariaLabel={`${fill(t.approveTo, { team: item.toTeamName })}: ${name}`}
                    />
                  )}
                  <DecideButton escopo={escopo} requestId={item.id} action="recusar" variant="secondary" label={t.refuse} ariaLabel={`${t.refuse}: ${name}`} />
                </div>
                {targets.length > 0 && (
                  <form action={decideSwapAction} className="flex flex-col gap-2">
                    <input type="hidden" name="pedido" value={item.id} />
                    <input type="hidden" name="acao" value="mover" />
                    {escopo && <input type="hidden" name="escopo" value={escopo} />}
                    <label htmlFor={`swap-move-${item.id}`} className="text-base font-bold">
                      {t.moveLabel}
                    </label>
                    {/* No desktop, a lista e o botão na mesma linha e da mesma altura. */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                      <select id={`swap-move-${item.id}`} name="destino" required defaultValue="" className={`${fieldClass()} sm:flex-1`}>
                        <option value="" disabled>
                          {t.moveChoose}
                        </option>
                        {targets.map((team) => (
                          <option key={team.id} value={team.id}>
                            {team.parentName ? `${team.name} (${team.parentName})` : team.name}
                          </option>
                        ))}
                      </select>
                      <SubmitButton className={`${buttonClass("secondary")} self-start sm:self-auto`} pendingLabel={t.saving} aria-label={`${t.move}: ${name}`}>
                        {t.move}
                      </SubmitButton>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
