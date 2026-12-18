import Link from "next/link";
import { activityPath } from "@/server/auth/routes";
import { buttonClass } from "@/modules/ui";

/**
 * "Ver os links" de uma entrega (#742). A leitura acontece no GET da página e fica registrada para a pessoa, com o limite
 * por hora (ADR 0027 §4): sem prefetch, para nenhuma leitura acontecer sem o líder clicar.
 */
export function ViewLinksLink({ activityId, personId, name, label }: Readonly<{ activityId: string; personId: string; name: string; label: string }>) {
  return (
    <Link
      href={`${activityPath(activityId)}?links=${personId}#pessoa-${personId}`}
      prefetch={false}
      className={`${buttonClass("secondary", "md")} self-start`}
      aria-label={`${label}: ${name}`}
    >
      {label}
    </Link>
  );
}
