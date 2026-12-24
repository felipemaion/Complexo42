import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { parseRequestId, readRelocationsToDecide, RELOCATION_REQUESTS_PATH, RELOCATION_REQUEST_FIELDS, relocationRequestsHref, readRelocationOptions, readRelocationPreview, RELOCATION_FIELDS, relocationPath, relocationRoles, type RelocateError, type RelocationGroup, type RelocationRole } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { relocateAction } from "./actions";

export const metadata: Metadata = { title: instance.relocation.title, robots: { index: false, follow: false } };

const text = instance.relocation;
const requestText = instance.relocationRequest;
const errors: readonly RelocateError[] = ["forbidden", "invalid", "role", "failed"];
const roleOf = (value: unknown): RelocationRole | null =>
  typeof value === "string" ? (relocationRoles.find((role) => role === value) ?? null) : null;
const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), template);

/** O nome do grupo: o do próprio estado, se ele está entre os destinos; senão, a sigla. */
const groupLabel = (group: RelocationGroup) => group.targets.find((target) => target.isState)?.name ?? group.state;
const optionLabel = (target: RelocationGroup["targets"][number]) => (target.isState ? `${target.name} ${text.stateSuffix}` : target.name);

// Remanejar uma pessoa (#743, ADR 0028 §6): só para quem pode remanejá-la (o coordenador do estado, com escopo na
// origem e no destino, ou a Nacional); quem não pode recebe 404. Primeiro o destino, depois a confirmação.
export default async function RelocatePage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const query = await searchParams;
  const done = query.ok === "1";
  const read = await readRelocationOptions(client, id, decryptField);
  // Depois de gravar, quem remanejou pode ter perdido o escopo sobre a pessoa: o aviso de pronto aparece mesmo assim.
  if (!read.ok && read.error === "forbidden" && !done) notFound();
  const options = read.ok ? read.options : null;
  const error = errors.find((code) => code === query.erro) ?? null;
  const errorRole = roleOf(query.papel);
  const name = options?.name ?? text.unnamed;
  const targets = options?.groups.flatMap((group) => group.targets) ?? [];
  // Aprovando um pedido (#753): o destino é o do pedido, lido da fila de quem decide; se ele saiu da fila, volta à lista.
  const requestId = parseRequestId(query[RELOCATION_REQUEST_FIELDS.request]);
  const queue = requestId ? await readRelocationsToDecide(client, decryptField) : null;
  const request = queue?.find((item) => item.id === requestId && item.personId === id) ?? null;
  if (requestId && !request) redirect(relocationRequestsHref({ error: queue ? "closed" : "failed" }));
  const chosenId = request ? request.toId : query[RELOCATION_FIELDS.to];
  const chosen = targets.find((target) => target.id === chosenId) ?? null;
  const blockingRole = options?.blockingRole ?? null;
  // A prévia só na confirmação: a equipe que a pessoa deixa (ou mantém) e as tarefas que ficam sem responsável.
  const preview = chosen && !blockingRole && !done ? await readRelocationPreview(client, id, chosen.id) : null;
  const tasksLine = preview?.leavesTeam && preview.openTasks > 0 ? (preview.openTasks === 1 ? text.tasksOne : fill(text.tasksMany, { count: String(preview.openTasks) })) : null;

  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {done && (
        <p role="status" className={noticeClass("success")} data-testid="relocation-done">
          {options ? fill(text.done, { name, to: options.current }) : text.doneShort}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")} data-testid="relocation-error">
          {error === "role" && errorRole ? fill(text.blocked, { role: text.roles[errorRole] }) : text.errors[error]}
        </p>
      )}
      {!read.ok && read.error === "failed" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      )}
      {options && !done && (
        <>
          <dl className={`${cardClass()} gap-1 text-lg`}>
            <dt className="font-semibold">{text.personLabel}</dt>
            <dd className="break-words" data-testid="relocation-person">{name}</dd>
            <dt className="mt-2 font-semibold">{text.currentLabel}</dt>
            <dd data-testid="relocation-current">{options.current}</dd>
          </dl>
          {blockingRole ? (
            <div className={`${noticeClass("info")} flex flex-col gap-2`} data-testid="relocation-blocked">
              <p>{fill(text.blocked, { role: text.roles[blockingRole] })}</p>
              <Link href="/coordenacao/papeis" className={`${textLinkClass()} self-start`}>
                {text.rolesLink}
              </Link>
            </div>
          ) : chosen ? (
            <form action={relocateAction} className={cardClass()} data-testid="relocation-confirm">
              <h2 className="text-2xl font-bold">{text.confirmTitle}</h2>
              <p className="text-lg">{fill(text.confirm, { name, from: options.current, to: chosen.name })}</p>
              {preview?.team && (
                <ul className="flex list-disc flex-col gap-1 pl-6 text-lg" data-testid="relocation-team">
                  <li>{fill(preview.leavesTeam ? text.leavesTeam : text.staysTeam, { team: preview.team })}</li>
                  {tasksLine && <li>{tasksLine}</li>}
                </ul>
              )}
              {request && <p className="text-lg break-words">{fill(requestText.reasonLine, { reason: request.note ?? requestText.reasons[request.reason] })}</p>}
              <p className="text-base text-ink-muted">{text.confirmHint}</p>
              {request && <input type="hidden" name={RELOCATION_REQUEST_FIELDS.request} value={request.id} />}
              <input type="hidden" name={RELOCATION_FIELDS.person} value={id} />
              <input type="hidden" name={RELOCATION_FIELDS.to} value={chosen.id} />
              <div className="flex flex-wrap items-center gap-4">
                <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={request ? requestText.approveButton : text.confirmButton}>
                  {request ? requestText.approveButton : text.confirmButton}
                </SubmitButton>
                <Link href={request ? RELOCATION_REQUESTS_PATH : relocationPath(id)} className={textLinkClass()}>
                  {request ? requestText.backToList : text.otherTarget}
                </Link>
              </div>
            </form>
          ) : (
            <form method="get" action={relocationPath(id)} className={cardClass()} data-testid="relocation-pick">
              <label className="flex flex-col gap-1 text-lg font-semibold">
                {text.targetLabel}
                <select name={RELOCATION_FIELDS.to} required defaultValue="" className={fieldClass()}>
                  <option value="" disabled>
                    {text.targetPlaceholder}
                  </option>
                  {options.groups.map((group) => (
                    <optgroup key={group.state} label={groupLabel(group)}>
                      {group.targets.map((target) => (
                        <option key={target.id} value={target.id}>
                          {optionLabel(target)}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <button type="submit" className={`${buttonClass("primary", "lg")} self-start`}>
                {text.continueButton}
              </button>
            </form>
          )}
        </>
      )}
      <Link href="/coordenacao/pessoas" className={`${textLinkClass()} self-center`}>
        {text.backToSearch}
      </Link>
    </PageShell>
  );
}

