"use client";
// Nomear o coordenador da região (#528). Só apresentação; funciona sem JavaScript. O papel é o de gestor (manager) na
// região, dado pelo mesmo `grant_role_by_email` da tela de papéis: a resposta é neutra para o e-mail de outra pessoa.
import { useActionState } from "react";
import { REGION_FIELDS, type CoordinatorError, type CoordinatorState } from "../domain/regions";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type RegionCoordinatorText = { emailLabel: string; button: string; done: string; errors: Record<CoordinatorError, string> };

type Props = {
  action: (state: CoordinatorState, formData: FormData) => Promise<CoordinatorState>;
  regionId: string;
  text: RegionCoordinatorText;
};

export function RegionCoordinatorForm({ action, regionId, text }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.status === "done" && (
        <p role="status" className={noticeClass("success")}>
          {text.done}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[state.error]}
        </p>
      )}
      <input type="hidden" name={REGION_FIELDS.region} value={regionId} />
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.emailLabel}
        <input type="email" name={REGION_FIELDS.email} required autoComplete="off" maxLength={254} className={fieldClass()} />
      </label>
      <button type="submit" disabled={pending} className={buttonClass("primary", "lg")}>
        {text.button}
      </button>
    </form>
  );
}
