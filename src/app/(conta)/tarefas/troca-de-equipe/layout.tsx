import { notFound } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { readMyTeamSwap } from "@/modules/teams";
import { requireUserClient } from "@/server/auth/session";

// O guard da tela de troca de equipe (#607) fica no layout, não na página: com `loading.tsx`, o `notFound()` da página
// sai depois do 200 já enviado (o mesmo caso da #623). Quem não é membro de verdade recebe 404.
export default async function TeamSwapLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const state = await readMyTeamSwap(client);
  if (state.ok && state.swap === null) notFound();
  return children;
}
