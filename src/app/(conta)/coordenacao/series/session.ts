// Quem chega às telas das séries que a Nacional confere (#823, #828): o gestor da Nacional; os outros recebem 404. Só conforto: o banco
// decide quem entra na lista e o que se muda (R15).
import "server-only";
import { notFound } from "next/navigation";
import { coordinationViewDeps, readNationalSeries, sessionHouseClient } from "@/modules/houses";
import { screenAt } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import type { requireUserClient } from "@/server/auth/session";

export const SERIES_PATH = "/coordenacao/series";

export async function nationalSeriesSession({ user, client: authClient }: Awaited<ReturnType<typeof requireUserClient>>) {
  if (screenAt(await readCoordinationScopes(authClient, user.id), "/coordenacao/nacional")?.kind !== "national") notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  return { client, people: await readNationalSeries(client, coordinationViewDeps().crypto) };
}
