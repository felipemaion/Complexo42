// A casa da própria pessoa (#203). No Início só escudo, nome e link; em Minha casa, a medalha do totem e o gráfico dos eixos
// da casa com as zonas (o brasão e a descrição já estão na apresentação da tela). Sem casa nem resultado, o convite. Só
// apresentação: quem decide o que mostrar é domain/home-card.ts. O totem chega só como código e nome, já decifrado no servidor
// (ADR 0014, revisão de 28/11: todo membro vê o totem; #303).
import Link from "next/link";
import { textLinkClass } from "@/modules/ui";
import { SpiderChart, type ChartHouse } from "@/modules/questionnaire/components/spider-chart";
import type { InstanceConfig } from "@/modules/instance";
import { totemMedalAssets } from "@/modules/instance/domain/totem-medal";
import { HouseHero } from "./house-shield";
import { TotemMedal } from "./totem-medal";
import type { OwnHouseCard } from "../server/own-house";

type Props = {
  variant: "home" | "profile";
  card: OwnHouseCard;
  houses: readonly ChartHouse[];
  text: InstanceConfig["houseSelection"];
  /** O totem da própria pessoa (código e nome), lido e decifrado no servidor; sem ele, só o brasão. */
  totem?: { code: string; name: string } | null;
};

export function OwnHouse({ variant, card, houses, text, totem = null }: Readonly<Props>) {
  if (card.kind === "invite") {
    return (
      <section aria-labelledby="own-house-title" className="flex flex-col gap-3" data-testid="own-house-invite">
        <h2 id="own-house-title" className="text-xl font-bold">
          {text.acceptedTitle}
        </h2>
        <p className="text-lg">{text.inviteMessage}</p>
      </section>
    );
  }
  const house = houses.find((candidate) => candidate.id === card.houseId);
  if (!house) return null;
  if (variant === "home") {
    return (
      <section aria-labelledby="own-house-title" className="flex flex-col gap-4" data-testid="own-house">
        <h2 id="own-house-title" className="text-xl font-bold">
          {card.isAccepted ? text.acceptedTitle : text.suggestedTitle}
        </h2>
        <HouseHero houseId={house.id} name={house.name} />
        <Link href="/casa" className={`${textLinkClass()} self-center`}>
          {card.isAccepted ? text.viewHouseLink : text.chooseHouseLink}
        </Link>
      </section>
    );
  }
  const medalName = totem && totemMedalAssets(totem.code) ? totem.name : null;
  if (!medalName && !card.chart) return null;
  return (
    <div className="flex flex-col gap-4" data-testid="own-house-profile">
      {totem && medalName && (
        <figure className="flex flex-col items-center gap-2 text-center">
          <TotemMedal code={totem.code} name={medalName} size={96} />
          <figcaption className="flex max-w-prose flex-col gap-1">
            <span className="text-lg font-semibold">{medalName}</span>
            <span className="text-base text-ink-muted">{text.totemHint}</span>
          </figcaption>
        </figure>
      )}
      {card.chart && (
        <SpiderChart
          chart={card.chart}
          title={text.chartTitle}
          houses={{ byPoles: card.byPoles, houses, currentHouseId: card.houseId, currentLabel: text.chartCurrentHouse }}
        />
      )}
    </div>
  );
}
