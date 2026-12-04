// A imagem de uma medalha (#503), pela rota do servidor. O texto alternativo é o nome da medalha.
import { badgeImageLimits, badgeImageUrl } from "../domain/badge-image";

export function BadgeImage({ badgeId, name }: Readonly<{ badgeId: string; name: string }>) {
  return (
    // Rota protegida por sessão: o otimizador do Next não teria o cookie, então <img> comum.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={badgeImageUrl(badgeId)} alt={name} width={badgeImageLimits.size} height={badgeImageLimits.size} loading="lazy" className="h-24 w-24" />
  );
}
