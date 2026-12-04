// Uma medalha recebida (#37): ícone, nome, de onde veio, quando e a justificativa. Nome, descrição e justificativa
// são texto público entre os membros; saem como texto, nunca como HTML.
import { instance } from "@config/instance";
import type { Medal } from "../server/badges";

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "America/Sao_Paulo" });

export function MedalCard({ medal }: Readonly<{ medal: Medal }>) {
  const details = instance.publicProfile.medals.details
    .replace("{seq}", String(medal.seq))
    .replace("{date}", date.format(new Date(medal.awardedAt)))
    .replace("{unit}", () => medal.unitName);
  return (
    <div className="flex h-full min-w-0 flex-col gap-1 rounded-control border border-line p-3 break-words">
      <p className="text-lg font-bold">
        <span aria-hidden="true">{instance.badgesAdmin.icons[medal.icon].symbol} </span>
        {medal.name}
      </p>
      {medal.description && <p className="text-base">{medal.description}</p>}
      <p className="text-base">{medal.reason}</p>
      <p className="text-sm text-ink-muted">{details}</p>
    </div>
  );
}
