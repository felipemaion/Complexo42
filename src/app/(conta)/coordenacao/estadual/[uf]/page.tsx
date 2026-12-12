import type { Metadata } from "next";
import { instance } from "@config/instance";
import { isStateCode } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";
import { CoordinationScopeScreen } from "../../scope-screen";

export async function generateMetadata({ params }: Readonly<{ params: Promise<{ uf: string }> }>): Promise<Metadata> {
  const { uf } = await params;
  const code = uf.toUpperCase();
  return { title: isStateCode(code) ? instance.coordination.scopes.state.replace("{unit}", code) : instance.coordination.title };
}

// Coordenação estadual de uma UF (#540): só quem é gestor daquele estado; os outros recebem 404. A sigla vai
// em minúsculas no endereço; o que não bate com um escopo da pessoa (outra UF, texto qualquer) não abre nada.
export default async function StateCoordinationPage({ params }: Readonly<{ params: Promise<{ uf: string }> }>) {
  const { uf } = await params;
  const { user, client } = await requireUserClient();
  return <CoordinationScopeScreen href={`/coordenacao/estadual/${uf}`} user={user} client={client} />;
}
