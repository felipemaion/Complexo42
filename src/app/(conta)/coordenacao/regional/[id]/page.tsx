import type { Metadata } from "next";
import { instance } from "@config/instance";
import { requireUserClient } from "@/server/auth/session";
import { CoordinationScopeScreen } from "../../scope-screen";

export const metadata: Metadata = { title: instance.coordination.title };

// Tela regional (#540): só quem é gestor daquela região; os outros recebem 404.
export default async function RegionalCoordinationPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  const { user, client } = await requireUserClient();
  return <CoordinationScopeScreen href={`/coordenacao/regional/${id}`} user={user} client={client} />;
}
