"use client";
// "O que se espera nesta casa" (#240, #802): as frases da casa em que a pessoa ficou do outro lado, da mais forte para a mais
// leve (a ordem vem do servidor). As primeiras ficam à vista e o resto, recolhido, para o botão de escolher não ficar longe.
import { useState } from "react";
import type { InstanceConfig } from "@/modules/instance";
import { answerValues } from "@/modules/questionnaire";
import { buttonClass } from "@/modules/ui";

export type Expectation = { text: string; answer: number };
/** De onde vem a intensidade: das respostas guardadas ou, para quem respondeu antes de elas serem guardadas, da nota do eixo. */
export type ExpectationBasis = "answers" | "profile";

const visibleItems = 3;

type Props = { items: readonly Expectation[]; basis: ExpectationBasis; text: InstanceConfig["houseSelection"] };

export function ExpectationList({ items, basis, text }: Readonly<Props>) {
  const [open, setOpen] = useState(false);
  const t = text.compare;
  const fromAnswers = basis === "answers";
  // Sem respostas e sem frase por eixo não há o que dizer: "nada contradiz" seria uma conclusão que ninguém calculou.
  if (items.length === 0 && !fromAnswers) return null;
  // Recolher uma linha só não encurta nada: aí mostra todas.
  const collapsible = items.length > visibleItems + 1;
  const shown = collapsible && !open ? visibleItems : items.length;
  const row = (item: Expectation) => (
    <li key={item.text} className="flex flex-col text-lg" data-testid="expectation">
      <span>{item.text}</span>
      <span className="text-base text-ink-muted">
        {(fromAnswers ? t.answerLine : t.profileLine).replaceAll("{intensity}", text.scaleIntensities[answerValues.indexOf(item.answer as (typeof answerValues)[number])]!)}
      </span>
    </li>
  );
  return (
    <div className="flex flex-col gap-2" data-testid="expectations">
      <h4 className="text-xl font-semibold">{t.expectTitle}</h4>
      {items.length === 0 ? (
        <p className="text-lg">{t.expectNone}</p>
      ) : (
        <>
          <p className="text-lg">{fromAnswers ? t.expectIntro : t.expectIntroProfile}</p>
          <ul className="flex flex-col gap-3">{items.slice(0, shown).map(row)}</ul>
        </>
      )}
      {collapsible && (
        <button type="button" className={`${buttonClass("secondary", "md")} mt-2 self-start`} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.expectLess : t.expectMore.replaceAll("{count}", String(items.length - visibleItems))}
        </button>
      )}
    </div>
  );
}
