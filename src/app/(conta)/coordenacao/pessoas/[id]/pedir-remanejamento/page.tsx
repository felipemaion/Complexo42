import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readRelocationRequestOptions, RELOCATION_REQUEST_FIELDS, RELOCATION_REQUESTS_PATH, relocationNoteLength, relocationReasons, relocationRequestErrors, relocationRoles } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, SubmitButton, textLinkClass } from "@/modules/ui";
import { requestRelocationAction } from "./actions";

const text = instance.relocationRequest;
const base = instance.relocation;

export const metadata: Metadata = { title: text.title, robots: { index: false, follow: false } };

// Pedir remanejamento (#753, ADR 0028 §7): só o coordenador da regional onde a pessoa atua; os outros recebem 404.
export default async function RequestRelocationPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const query = await searchParams;
  const read = await readRelocationRequestOptions(client, id, decryptField);
  if (!read.ok && read.error === "forbidden") notFound();
  const options = read.ok ? read.options : null;
  const error = relocationRequestErrors.find((code) => code === query.erro) ?? (read.ok ? null : "failed");
  const errorRole = relocationRoles.find((role) => role === query.papel) ?? null;
  const blocked = (role: (typeof relocationRoles)[number]) => text.blocked.replace("{role}", base.roles[role]);
  // O aviso fixo da tela já diz o mesmo que o erro: um só.
  const showError = error && !(error === "exists" && options?.hasPending) && !(error === "role" && options?.blockingRole);

  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {showError && (
        <p role="alert" className={noticeClass("error")} data-testid="relocation-request-error">
          {error === "role" && errorRole ? blocked(errorRole) : text.errors[error]}
        </p>
      )}
      {options && (
        <>
          <dl className={`${cardClass()} gap-1 text-lg`}>
            <dt className="font-semibold">{base.personLabel}</dt>
            <dd className="break-words">{options.name ?? text.unnamed}</dd>
            <dt className="mt-2 font-semibold">{base.currentLabel}</dt>
            <dd>{options.current}</dd>
          </dl>
          {options.hasPending || options.blockingRole ? (
            <p className={noticeClass("info")} data-testid="relocation-request-blocked">
              {options.blockingRole ? blocked(options.blockingRole) : text.hasPending}
            </p>
          ) : (
            <form action={requestRelocationAction} className={cardClass()} data-testid="relocation-request-form">
              <input type="hidden" name={RELOCATION_REQUEST_FIELDS.person} value={id} />
              <label className="flex flex-col gap-1 text-lg font-semibold">
                {base.targetLabel}
                <select name={RELOCATION_REQUEST_FIELDS.to} required defaultValue="" className={fieldClass()}>
                  <option value="" disabled>
                    {base.targetPlaceholder}
                  </option>
                  {options.groups.map((group) => (
                    <optgroup key={group.state} label={group.state}>
                      {group.targets.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <fieldset className="group/motivo flex flex-col gap-1">
                <legend className="mb-1 text-lg font-semibold">{text.reasonLabel}</legend>
                {relocationReasons.map((reason) => (
                  <label key={reason} className="flex min-h-11 items-center gap-3 text-lg">
                    <input type="radio" name={RELOCATION_REQUEST_FIELDS.reason} value={reason} required className="size-6 shrink-0 accent-primary" />
                    {text.reasons[reason]}
                  </label>
                ))}
                {/* Só com "Outro motivo" marcado, sem JavaScript; o servidor confere o texto. */}
                <div className="hidden flex-col gap-1 group-has-[input[value=other]:checked]/motivo:flex">
                  <label className="flex flex-col gap-1 text-lg font-semibold">
                    {text.noteLabel}
                    <input type="text" name={RELOCATION_REQUEST_FIELDS.note} maxLength={relocationNoteLength.max} autoComplete="off" aria-describedby="motivo-aviso" className={fieldClass()} />
                  </label>
                  <p id="motivo-aviso" className="text-base text-ink-muted">
                    {text.noteHint}
                  </p>
                </div>
              </fieldset>
              <SubmitButton className={`${buttonClass("primary", "lg")} self-start`} pendingLabel={text.saving}>
                {text.submit}
              </SubmitButton>
            </form>
          )}
        </>
      )}
      <Link href={RELOCATION_REQUESTS_PATH} className={`${textLinkClass()} self-center`}>
        {text.listLink}
      </Link>
      <Link href="/coordenacao/pessoas" className={`${textLinkClass()} self-center`}>
        {base.backToSearch}
      </Link>
    </PageShell>
  );
}
