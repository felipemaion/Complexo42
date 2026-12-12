import { requireCoordinationScreen } from "@/modules/houses";

// O guard da tela dos ciclos (#607) fica no layout, fora do loading.tsx: dentro da fronteira de carregamento a resposta
// já sairia 200 antes do notFound() da página. Aqui quem não é a coordenação nacional recebe 404 de verdade. A página
// repete o guard para ter o cliente do banco (e para valer mesmo se este layout sair).
export default async function CyclesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireCoordinationScreen("window");
  return children;
}
