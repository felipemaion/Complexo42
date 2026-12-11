import type { Metadata } from "next";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readPublicProfile } from "@/modules/public-profile";
import { decryptField } from "@/server/crypto";
import {
  CONTACT_REQUEST_OUTCOME_PARAM,
  CONTACT_VISIBILITY_STATUS_PARAM,
  ContactViewsList,
  ReceivedContactRequests,
  listReceivedContactRequests,
  parseContactRequestOutcome,
  ContactVisibilityChoices,
  listContactViews,
  loadContactVisibility,
  parseContactVisibilityStatus,
} from "@/modules/profiles";
import { requireUserClient } from "@/server/auth/session";
import { decideContactRequestAction, revokeContactRequestAction, setContactVisibilityAction } from "./actions";
import { cardClass, noticeClass, PageShell } from "@/modules/ui";

export const metadata: Metadata = { title: instance.contactVisibility.title };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// "Quem vê meu contato" (#119, ADR 0010): a escolha de cada contato e quem já viu. Tudo lido
// no servidor com o JWT da pessoa; os nomes de quem viu são decifrados aqui.
export default async function ContactVisibilityPage({ searchParams }: Props) {
  const { user, client } = await requireUserClient();
  const [visibility, views, received] = await Promise.all([
    loadContactVisibility(client, user.id),
    listContactViews(client),
    listReceivedContactRequests(client, user.id, new Date()),
  ]);
  // O nome de quem pediu (#534), pelo perfil público: o banco só devolve o de membro ativo, e o nome é decifrado aqui.
  const houseClient = received.length > 0 ? await sessionHouseClient() : null;
  const requests = await Promise.all(
    received.map(async (request) => ({
      request,
      name: houseClient ? ((await readPublicProfile(houseClient, request.requesterId, decryptField, { withPhoto: false }))?.name ?? null) : null,
    })),
  );
  const params = await searchParams;
  const status = parseContactVisibilityStatus(params[CONTACT_VISIBILITY_STATUS_PARAM]);
  const requestOutcome = parseContactRequestOutcome(params[CONTACT_REQUEST_OUTCOME_PARAM]);
  // Com pedido ou aviso, a lista vem primeiro (há o que decidir); vazia, fica no fim e não empurra a escolha.
  const requestsFirst = requests.length > 0 || requestOutcome !== null;
  const receivedCard = (
    <div className={cardClass()}>
      <ReceivedContactRequests
        requests={requests}
        outcome={requestOutcome}
        decideAction={decideContactRequestAction}
        revokeAction={revokeContactRequestAction}
        text={instance.contactRequest}
      />
    </div>
  );
  const text = instance.contactVisibility;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {status && (
        <p role={status === "salva" ? "status" : "alert"} className={noticeClass(status === "salva" ? "success" : "error")}>
          {status === "salva" ? text.saved : text.failed}
        </p>
      )}
      {requestsFirst && receivedCard}
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <div className={cardClass()}>
        <ContactVisibilityChoices visibility={visibility} action={setContactVisibilityAction} text={text} />
      </div>
      <p className="max-w-prose text-lg text-ink-muted">{text.leaveNote}</p>
      <div className={cardClass()}>
        <ContactViewsList views={views} text={text} />
      </div>
      {!requestsFirst && receivedCard}
    </PageShell>
  );
}
