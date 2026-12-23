"use client";
// Nomear o líder de uma casa (#526, #540). Só apresentação. Funciona sem JavaScript: o formulário vai para a
// server action, que devolve o próximo estado: nomeou, já era líder, ou por que não nomeou.
import { useActionState, useState } from "react";
import { HOUSE_LEADER_FIELDS, type HouseLeaderError, type HouseLeaderState } from "../domain/house-leaders";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type HouseLeaderText = {
  emailLabel: string;
  regionLabel: string;
  chooseRegion: string;
  /** A opção do próprio estado dentro do grupo dele (#540). */
  wholeState: string;
  houseLabel: string;
  chooseHouse: string;
  button: string;
  done: Record<"named" | "already", string>;
  errors: Record<HouseLeaderError, string>;
};

type Props = {
  action: (state: HouseLeaderState, formData: FormData) => Promise<HouseLeaderState>;
  text: HouseLeaderText;
  /** `group` e `short`: o estado da unidade e o rótulo dentro dele (nulos na raiz; `short` nulo no próprio estado). */
  units: readonly { id: string; label: string; group: string | null; short: string | null }[];
  houses: readonly { id: string; name: string }[];
};

const field = fieldClass();
const EMPTY = { email: "", unit: "", house: "" };

type Unit = Props["units"][number];

/**
 * Por estado, na ordem em que chegam (#540): com mais de um estado (o nacional), um `optgroup` para cada um, e a raiz
 * solta. Com um estado só (o estadual) ou nenhum (o regional), a lista simples, com o rótulo inteiro.
 */
function grouped(units: readonly Unit[]): { group: string | null; units: Unit[] }[] {
  const groups = new Set(units.map((unit) => unit.group).filter((group) => group !== null));
  if (groups.size < 2) return [{ group: null, units: [...units] }];
  const entries: { group: string | null; units: Unit[] }[] = [];
  for (const unit of units) {
    const last = entries.at(-1);
    if (last && last.group === unit.group) last.units.push(unit);
    else entries.push({ group: unit.group, units: [unit] });
  }
  return entries;
}

export function HouseLeaderForm({ action, text, units, houses }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  // O React volta o formulário aos valores padrão depois da action. Na recusa, o padrão passa a ser o que foi enviado,
  // para corrigir só o que falta; a `key` recria os campos a cada resposta, com o padrão novo.
  const [sent, setSent] = useState(EMPTY);
  const [answer, setAnswer] = useState({ state, count: 0 });
  if (answer.state !== state) setAnswer({ state, count: answer.count + 1 });
  const initial = state.status === "error" ? sent : EMPTY;
  const remember = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "");
    setSent({ email: value(HOUSE_LEADER_FIELDS.email), unit: value(HOUSE_LEADER_FIELDS.unit), house: value(HOUSE_LEADER_FIELDS.house) });
  };
  const single = units.length === 1 ? units[0] : undefined;
  return (
    <form action={formAction} onSubmit={(event) => remember(event.currentTarget)} className="flex flex-col gap-6" data-testid="house-leader-form">
      {state.status === "done" && (
        <p role="status" className={noticeClass(state.outcome === "named" ? "success" : "info")} data-testid="house-leader-done">
          {text.done[state.outcome]}
        </p>
      )}
      {state.status === "error" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[state.error]}
        </p>
      )}
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.emailLabel}
        <input type="email" name={HOUSE_LEADER_FIELDS.email} required autoComplete="off" maxLength={254} className={field} key={`email-${answer.count}`} defaultValue={initial.email} />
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
          <select name={HOUSE_LEADER_FIELDS.unit} required key={`unit-${answer.count}`} defaultValue={initial.unit} className={field}>
            <option value="" disabled>
              {text.chooseRegion}
            </option>
            {grouped(units).map((entry) =>
              entry.group === null ? (
                entry.units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.label}
                  </option>
                ))
              ) : (
                <optgroup key={entry.group} label={entry.group}>
                  {entry.units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.short ?? text.wholeState}
                    </option>
                  ))}
                </optgroup>
              ),
            )}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-2 text-lg font-semibold">
        {text.houseLabel}
        <select name={HOUSE_LEADER_FIELDS.house} required key={`house-${answer.count}`} defaultValue={initial.house} className={field}>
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
