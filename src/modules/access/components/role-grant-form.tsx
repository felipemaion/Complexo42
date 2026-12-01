"use client";
// Dar um papel pelo e-mail (#22, ADR 0002). Só apresentação. Funciona sem JavaScript: o
// formulário vai para a server action, que devolve o próximo estado. O resultado é neutro: não
// diz se o e-mail é de alguém nem se o papel foi dado (o banco também não).
import { useActionState } from "react";
import { ROLE_GRANT_FIELDS, grantableRoles, type GrantableRole, type RoleGrantError, type RoleGrantState } from "../domain/role-grants";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type RoleGrantText = {
  emailLabel: string;
  roleLabel: string;
  unitLabel: string;
  grantButton: string;
  done: string;
  errors: Record<RoleGrantError, string>;
};

type Props = {
  action: (state: RoleGrantState, formData: FormData) => Promise<RoleGrantState>;
  text: RoleGrantText;
  roleLabels: Readonly<Record<GrantableRole, string>>;
  units: readonly { id: string; label: string }[];
};

const field = fieldClass();

export function RoleGrantForm({ action, text, roleLabels, units }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="flex flex-col gap-6">
      {state.status === "done" && (
        <p role="status" className={noticeClass("success")} data-testid="role-grant-done">
          {text.done}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[state.error]}
        </p>
      )}
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.emailLabel}
        <input type="email" name={ROLE_GRANT_FIELDS.email} required autoComplete="off" maxLength={254} className={field} />
      </label>
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.roleLabel}
        <select name={ROLE_GRANT_FIELDS.role} required defaultValue="monitor" className={field}>
          {grantableRoles.map((role) => (
            <option key={role} value={role}>
              {roleLabels[role]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.unitLabel}
        <select name={ROLE_GRANT_FIELDS.unit} required defaultValue="" className={field}>
          <option value="" disabled />
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className={buttonClass("primary", "lg")}>
        {text.grantButton}
      </button>
    </form>
  );
}
