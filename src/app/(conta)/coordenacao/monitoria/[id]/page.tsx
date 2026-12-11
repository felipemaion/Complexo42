import type { Metadata } from "next";
import { instance } from "@config/instance";
import { requireUserClient } from "@/server/auth/session";
import { CoordinationScopeScreen } from "../../scope-screen";

export const metadata: Metadata = { title: instance.coordination.title };

// Monitoria de uma unidade (#540, PR 6): só quem é monitor ali; os outros recebem 404.
export default async function MonitoringPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  const { user, client } = await requireUserClient();
  return <CoordinationScopeScreen href={`/coordenacao/monitoria/${id}`} user={user} client={client} />;
}
