import { permanentRedirect } from "next/navigation";
import { requireCoordinationScreen } from "@/modules/houses";

// A janela de transferência só de casa virou a janela de troca dos ciclos (#607, ADR 0016): o endereço antigo leva à
// tela dos ciclos. O guard vem antes, para quem não é a coordenação nacional receber 404 e não saber do endereço novo.
export default async function TransferWindowPage(): Promise<never> {
  await requireCoordinationScreen("window");
  permanentRedirect("/coordenacao/ciclos");
}
