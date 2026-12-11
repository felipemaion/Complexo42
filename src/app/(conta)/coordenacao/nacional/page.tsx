import type { Metadata } from "next";
import { instance } from "@config/instance";
import { requireUserClient } from "@/server/auth/session";
import { CoordinationScopeScreen } from "../scope-screen";

export const metadata: Metadata = { title: instance.coordination.scopes.national };

// Coordenação nacional (#540): os comandos do gestor da raiz. Quem não é, recebe 404.
export default async function NationalCoordinationPage() {
  const { user, client } = await requireUserClient();
  return <CoordinationScopeScreen href="/coordenacao/nacional" user={user} client={client} />;
}
