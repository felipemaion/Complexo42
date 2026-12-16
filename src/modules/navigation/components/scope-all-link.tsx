// Sai do recorte por coordenação (#661): o submenu leva à tela de cada escopo, não à lista de todos.
import Link from "next/link";
import { instance } from "@config/instance";
import { textLinkClass } from "@/modules/ui";

export function ScopeAllLink({ href }: Readonly<{ href: string }>) {
  return (
    <Link href={href} className={`${textLinkClass()} self-start`}>
      {instance.coordination.scopeNav.seeAll}
    </Link>
  );
}
