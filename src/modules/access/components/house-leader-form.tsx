"use client";
// Nomear o líder de uma casa na região (#526). Só apresentação. Funciona sem JavaScript: o formulário vai para a
// server action, que devolve o próximo estado. O resultado é neutro, como na concessão de papel.
import { useActionState } from "react";
import { HOUSE_LEADER_FIELDS, type HouseLeaderError, type HouseLeaderState } from "../domain/house-leaders";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type HouseLeaderText = {
  emailLabel: string;
  regionLabel: string;
  chooseRegion: string;
  houseLabel: string;
  chooseHouse: string;
  button: string;
  done: string;
  errors: Record<HouseLeaderError, string>;
};

type Props = {
  action: (state: HouseLeaderState, formData: FormData) => Promise<HouseLeaderState>;
  text: HouseLeaderText;
  units: readonly { id: string; label: string }[];
  houses: readonly { id: string; name: string }[];
};

const field = fieldClass();

export function HouseLeaderForm({ action, text, units, houses }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  const single = units.length === 1 ? units[0] : undefined;
  return (
    <form action={formAction} className="flex flex-col gap-6" data-testid="house-leader-form">
      {state.status === "done" && (
        <p role="status" className={noticeClass("success")} data-testid="house-leader-done">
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
        <input type="email" name={HOUSE_LEADER_FIELDS.email} required autoComplete="off" maxLength={254} className={field} />
      </label>
      {single ? (
        <p className="flex flex-col gap-2 text-lg">
          <span className="font-semibold">{text.regionLabel}</span>
          <span>{single.label}</span>
          <input type="hidden" name={HOUSE_LEADER_FIELDS.unit} value={single.id} />
        </p>
      ) : (
        <label className="flex flex-col gap-2 text-lg font-semibold">
          {text.regionLabel}
          <select name={HOUSE_LEADER_FIELDS.unit} required defaultValue="" className={field}>
            <option value="" disabled>
              {text.chooseRegion}
            </option>
            {units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.houseLabel}
        <select name={HOUSE_LEADER_FIELDS.house} required defaultValue="" className={field}>
          <option value="" disabled>
            {text.chooseHouse}
          </option>
          {houses.map((house) => (
            <option key={house.id} value={house.id}>
              {house.name}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={pending} className={buttonClass("primary", "lg")}>
        {text.button}
      </button>
    </form>
  );
}
