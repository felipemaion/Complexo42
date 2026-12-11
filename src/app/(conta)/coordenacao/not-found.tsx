import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { NotFoundScreen } from "@/modules/ui/components/not-found-screen";

// 404 dentro da coordenação (#540): o mesmo texto para tela que não existe e para tela fora do escopo da pessoa,
// para não dizer qual dos dois é. O link volta à entrada, que leva ao seletor ou à tela da pessoa.
export default function CoordinationNotFound() {
  const text = instance.notFoundPage;
  return <NotFoundScreen title={text.title} text={text.coordinationText} link={{ href: COORDINATION_PATH, label: instance.coordination.backLink }} />;
}
