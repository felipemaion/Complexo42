"use client";
// O formulário de uma etapa da trilha (#762). Na recusa, o que a pessoa digitou continua no campo, também sem JavaScript.
import { useActionState } from "react";
import { buttonClass, fieldClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";

export type TrailValues = { links: Readonly<Record<string, string>>; columns: readonly string[]; text: string };
export type TrailFormState = { error: string; values: TrailValues } | null;
type Choice = { key: string; label: string };

type Props = Readonly<{
  itemKey: string;
  label: string;
  /** O rótulo do link que abre o formulário: "Preencher" ou "Corrigir". */
  open: string;
  /** O aviso de que esta etapa acabou de ser salva; some se a tentativa seguinte for recusada. */
  done: string | null;
  saved: TrailValues;
  videoUrl: string | null;
  networks: readonly Choice[];
  columns: readonly Choice[];
  reasons: readonly Choice[];
  analysisMax: number;
  choose: string;
  text: Readonly<Record<"send" | "save" | "sending" | "networksHint" | "columnsHint" | "video" | "noVideo" | "analysisLabel" | "keepCopy" | "profileReasonLabel", string>>;
  action: (state: TrailFormState, form: FormData) => Promise<TrailFormState>;
}>;

export function SeriesTrailForm(props: Props) {
  const { itemKey, label, open, done, saved, text, action } = props;
  const [state, formAction] = useActionState(action, null);
  return (
    <>
      {done && !state && (
        <p role="status" className={noticeClass("success")}>
          {done}
        </p>
      )}
      <details open={state ? true : undefined}>
        <summary className={`${textLinkClass()} inline-flex min-h-11 cursor-pointer items-center`}>
          {open}
          <span className="sr-only">: {label}</span>
        </summary>
        <form action={formAction} className="flex flex-col gap-3 pt-2">
          <input type="hidden" name="item" value={itemKey} />
          {state && (
            <p role="alert" className={noticeClass("error")}>
              {state.error}
            </p>
          )}
          {/* A chave refaz os campos com o que foi digitado: depois da ação, o React volta os campos ao valor inicial. */}
          <div key={state ? JSON.stringify(state.values) : "saved"} className="flex flex-col gap-3">
            <Fields {...props} values={state?.values ?? saved} />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
              {text.send}
            </SubmitButton>
            <button type="submit" name="enviar" value="nao" formNoValidate className={buttonClass("secondary", "lg")}>
              {text.save}
            </button>
          </div>
        </form>
      </details>
    </>
  );
}

function Fields({ itemKey, values, videoUrl, networks, columns, reasons, analysisMax, choose, text }: Props & Readonly<{ values: TrailValues }>) {
  if (itemKey === "networks") {
    return (
      <>
        <p className="text-base text-ink-muted">{text.networksHint}</p>
        {networks.map((network) => (
          <label key={network.key} className="flex flex-col gap-1 font-semibold">
            {network.label}
            <input type="url" name={`link_${network.key}`} maxLength={300} placeholder="https://" defaultValue={values.links[network.key] ?? ""} className={fieldClass()} />
          </label>
        ))}
      </>
    );
  }
  if (itemKey === "columns") {
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="font-semibold">{text.columnsHint}</legend>
        {columns.map(({ key, label }) => (
          <label key={key} className="flex min-h-11 items-center gap-3 text-lg">
            <input type="checkbox" name="coluna" value={key} defaultChecked={values.columns.includes(key)} className="size-5" />
            {label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (itemKey === "analysis") {
    return (
      <>
        {videoUrl ? (
          <a href={videoUrl} target="_blank" rel="noopener noreferrer" className={textLinkClass()}>
            {text.video}
          </a>
        ) : (
          <p className={noticeClass("info")}>{text.noVideo}</p>
        )}
        <label className="flex flex-col gap-1 font-semibold">
          {text.analysisLabel}
          <textarea name="valor" rows={10} required maxLength={analysisMax} defaultValue={values.text} className={fieldClass()} />
        </label>
        <p className="text-base text-ink-muted">{text.keepCopy}</p>
      </>
    );
  }
  return (
    <label className="flex flex-col gap-1 font-semibold">
      {text.profileReasonLabel}
      <select name="valor" required defaultValue={values.text} className={fieldClass()}>
        <option value="" disabled>
          {choose}
        </option>
        {reasons.map(({ key, label }) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
