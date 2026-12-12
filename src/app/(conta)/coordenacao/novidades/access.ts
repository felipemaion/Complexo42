// Quem entra na tela de novidades (#307, ADR 0022): o gestor (papel `manager` em alguma unidade, o que o menu chama de
// `waitlist`) e o líder de casa, que publica só para a própria casa. Só conforto (R15): quem decide é o banco
// (`publish_news` e `archive_news`). A página e as ações usam a mesma regra.
import "server-only";
import { readCoordinationMenu } from "@/modules/access";
import { readHouseLeaderTargets, sessionHouseClient, type HouseLeaderTarget } from "@/modules/houses";
import type { requireUserClient } from "@/server/auth/session";

type Session = Awaited<ReturnType<typeof requireUserClient>>;
type NewsAccess = {
  user: { id: string };
  houseClient: NonNullable<Awaited<ReturnType<typeof sessionHouseClient>>>;
  manager: boolean;
  leaderTargets: HouseLeaderTarget[];
};

/** `null` se a pessoa não é gestora nem líder de casa (ou não há cliente da sessão). Recebe a sessão já conferida. */
export async function readNewsAccess({ user, client }: Session): Promise<NewsAccess | null> {
  const houseClient = await sessionHouseClient();
  if (!houseClient) return null;
  const [menu, leaderTargets] = await Promise.all([readCoordinationMenu(client, user.id), readHouseLeaderTargets(houseClient, user.id)]);
  if (!menu.waitlist && leaderTargets.length === 0) return null;
  return { user, houseClient, manager: menu.waitlist, leaderTargets };
}
