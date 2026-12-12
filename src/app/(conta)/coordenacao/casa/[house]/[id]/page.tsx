import type { Metadata } from "next";
import { instance } from "@config/instance";
import { requireUserClient } from "@/server/auth/session";
import { CoordinationScopeScreen } from "../../../scope-screen";

export const metadata: Metadata = { title: instance.coordination.title };

// Coordenação da casa num território (#540, PR 7b): só quem coordena essa casa ali; os outros recebem 404.
export default async function HouseCoordinationPage({ params }: Readonly<{ params: Promise<{ house: string; id: string }> }>) {
  const { house, id } = await params;
  const { user, client } = await requireUserClient();
  return <CoordinationScopeScreen href={`/coordenacao/casa/${house}/${id}`} user={user} client={client} />;
}
