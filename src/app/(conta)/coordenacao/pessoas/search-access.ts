// Quem usa a busca de pessoas e com quais partes (#23, #420; coordenador de casa no #540, PR 7b). Só conforto (R15):
// cada função do banco confere de novo e recorta ao escopo de quem chama.
import type { CoordinationScope } from "@/modules/navigation";

export type SearchAccess = {
  /** Abre a busca: gestor ou coordenador de casa (`search_people_by_skills` aceita os dois). */
  readonly allowed: boolean;
  /** Busca por nome ou e-mail: só gestor (`search_people_name_candidates` e `find_person_by_email` exigem `is_manager`). */
  readonly byName: boolean;
  /** Histórico e "pôr em equipe": gestor ou monitor (`person_history`, `add_team_members`). */
  readonly teamWork: boolean;
};

/** `manager`: a pessoa é gestora em alguma unidade (`readCoordinationMenu().waitlist`). Escopos ilegíveis: só o que `manager` dá. */
export function searchAccess(manager: boolean, scopes: readonly CoordinationScope[] | null): SearchAccess {
  const kinds = new Set((scopes ?? []).map((scope) => scope.kind));
  return {
    allowed: manager || kinds.has("house"),
    byName: manager,
    teamWork: manager || kinds.has("monitoring"),
  };
}
