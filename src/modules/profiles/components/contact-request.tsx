// Pedido de contato (#534). Só apresentação: formulários comuns (POST para server actions, funcionam sem JavaScript);
// quem valida e decide é o servidor e o banco. Recusa silenciosa: o cartão de quem pediu nunca diz "recusado".
import { buttonClass, CountBadge, noticeClass } from "@/modules/ui";
import type { ContactKind } from "../domain/contact";
import { contactKinds } from "../domain/contact";
import { GrantButton } from "./grant-button";
import {
  describeKinds,
  formatRetryDate,
  type ContactRequestOutcome,
  type ReceivedRequest,
  type RequestCardView,
  type RequestSentOutcome,
} from "../domain/contact-request";

export type ContactRequestText = {
  title: string;
  intro: string;
  requestButton: string;
  requestAgainButton: string;
  pending: string;
  granted: string;
  notGranted: string;
  notGrantedRetry: string;
  sent: string;
  sendFailed: string;
  kinds: Record<ContactKind, string>;
  and: string;
  receivedTitle: string;
  receivedIntro: string;
  receivedEmpty: string;
  grantedGroup: string;
  pendingLine: string;
  grantedLine: string;
  unknownPerson: string;
  kindsLegend: string;
  grantButton: string;
  refuseButton: string;
  revokeButton: string;
  outcomes: Record<ContactRequestOutcome, string>;
};

type CardProps = {
  view: RequestCardView;
  targetId: string;
  outcome: RequestSentOutcome | null;
  action: (formData: FormData) => Promise<void>;
  text: ContactRequestText;
};

/** No perfil do colega: o estado do pedido e, quando o banco deixa, o botão de pedir. */
export function ContactRequestCard({ view, targetId, outcome, action, text }: CardProps) {
  const statusLine =
    view.status === "pending"
      ? text.pending
      : view.status === "granted"
        ? text.granted.replace("{kinds}", describeKinds(view.kinds, text.kinds, text.and))
        : view.status === "not_granted"
          ? view.retryAt
            ? text.notGrantedRetry.replace("{date}", formatRetryDate(view.retryAt))
            : text.notGranted
          : text.intro;
  return (
    <section aria-labelledby="pedir-contato-titulo" className="flex flex-col gap-3" data-testid="contact-request-card" data-state={view.status}>
      <h2 id="pedir-contato-titulo" className="text-2xl font-semibold">
        {text.title}
      </h2>
      {outcome && (
        <p role={outcome === "pedido" ? "status" : "alert"} className={noticeClass(outcome === "pedido" ? "success" : "error")}>
          {outcome === "pedido" ? text.sent : text.sendFailed}
        </p>
      )}
      <p className="max-w-prose text-lg">{statusLine}</p>
      {view.button && (
        <form action={action}>
          <input type="hidden" name="alvo" value={targetId} />
          <button type="submit" className={buttonClass("primary", "lg")}>
            {view.button === "again" ? text.requestAgainButton : text.requestButton}
          </button>
        </form>
      )}
    </section>
  );
}

type ReceivedProps = {
  requests: readonly { request: ReceivedRequest; name: string | null }[];
  outcome: ContactRequestOutcome | null;
  decideAction: (formData: FormData) => Promise<void>;
  revokeAction: (formData: FormData) => Promise<void>;
  text: ContactRequestText;
};

/** Em "Quem vê meu contato": os pedidos recebidos. Pendente: liberar (marcando os tipos) ou recusar. Liberado: deixar de liberar. */
export function ReceivedContactRequests({ requests, outcome, decideAction, revokeAction, text }: ReceivedProps) {
  const success = outcome === "liberado" || outcome === "recusado" || outcome === "revogado";
  const pending = requests.filter(({ request }) => request.status === "pending");
  const granted = requests.filter(({ request }) => request.status === "granted");
  return (
    <section id="pedidos-de-contato" aria-labelledby="pedidos-de-contato-titulo" className="flex flex-col gap-4" data-testid="received-contact-requests">
      <h2 id="pedidos-de-contato-titulo" className="text-2xl font-bold">
        {text.receivedTitle}
        <CountBadge count={requests.filter(({ request }) => request.status === "pending").length} />
      </h2>
      {outcome && (
        <p role={success ? "status" : "alert"} className={noticeClass(success ? "success" : "error")}>
          {text.outcomes[outcome]}
        </p>
      )}
      <p className="max-w-prose text-lg text-ink-muted">{text.receivedIntro}</p>
      {requests.length === 0 ? (
        <p className="text-lg">{text.receivedEmpty}</p>
      ) : (
        <>
          {pending.length > 0 && (
            <ul className="flex flex-col gap-6">
              {pending.map(({ request, name }) => {
                const who = name ?? text.unknownPerson;
                return (
                  <li key={request.id} className="flex flex-col gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0" data-request-status="pending">
                    <form action={decideAction} className="flex flex-col gap-3">
                      <input type="hidden" name="pedido" value={request.id} />
                      <p className="text-lg font-semibold">{text.pendingLine.replace("{name}", () => who)}</p>
                      <fieldset className="flex flex-col gap-2">
                        <legend className="mb-1 text-lg">{text.kindsLegend.replace("{name}", () => who)}</legend>
                        {contactKinds.map((kind) => (
                          <label key={kind} className="flex min-h-11 items-center gap-3 text-lg">
                            <input type="checkbox" name="tipo" value={kind} className="size-6 accent-primary" />
                            {text.kinds[kind].charAt(0).toUpperCase() + text.kinds[kind].slice(1)}
                          </label>
                        ))}
                      </fieldset>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                        <GrantButton label={text.grantButton} hint={text.outcomes["sem-tipo"]} />
                        <button type="submit" name="decisao" value="recusar" className={buttonClass("secondary", "lg")}>
                          {text.refuseButton}
                        </button>
                      </div>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
          {granted.length > 0 && (
            // Os já liberados ficam recolhidos quando há o que decidir; abertos quando não há, ou logo depois de liberar ou
            // de deixar de liberar (para ver o resultado).
            <details open={pending.length === 0 || outcome === "liberado" || outcome === "revogado"} className="group flex flex-col gap-3" data-testid="granted-contact-requests">
              <summary className="min-h-11 cursor-pointer py-2 text-lg font-semibold">
                {text.grantedGroup.replace("{count}", String(granted.length))}
              </summary>
              <ul className="mt-2 flex flex-col gap-4">
                {granted.map(({ request, name }) => {
                  const who = name ?? text.unknownPerson;
                  return (
                    <li key={request.id} data-request-status="granted">
                      <form action={revokeAction} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <input type="hidden" name="pedido" value={request.id} />
                        <p className="text-lg">{text.grantedLine.replace("{name}", () => who).replace("{kinds}", describeKinds(request.kinds, text.kinds, text.and))}</p>
                        <button type="submit" className={buttonClass("danger", "md")}>
                          {text.revokeButton}
                        </button>
                      </form>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
