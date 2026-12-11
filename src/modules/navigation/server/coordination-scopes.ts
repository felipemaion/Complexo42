// Leitura dos escopos da coordenação de quem está logado (#540), com o cliente do JWT dele (R14): a
// RLS de `role_assignments` e de `questionnaire_data_grants` só devolve as linhas da própria pessoa
// (e nada a quem não é membro ativo). Só conforto (R15): cada tela continua perguntando ao banco.
import "server-only";
import { z } from "zod";
import { instance } from "@config/instance";
import type { AuthClient } from "@/server/auth/client";
import { coordinationScopes, type CoordinationScope } from "../domain/coordination-scopes";
import { assignmentsSelect, grantsSelect, parseScopeRows } from "./scope-query";

export type ScopesClient = Pick<AuthClient, "from">;

function houseName(key: string): string | null {
  return instance.houses.find((house) => house.id === key)?.name ?? null;
}

/**
 * As telas da coordenação de `userId`, do escopo maior para o menor. Id inválido, erro ou resposta fora
 * do formato em qualquer das leituras devolve `null`: quem chama esconde a coordenação (falha fechada).
 */
export async function readCoordinationScopes(client: ScopesClient, userId: string): Promise<CoordinationScope[] | null> {
  const profileId = z.guid().safeParse(userId);
  if (!profileId.success) return null;
  const [assignments, grants] = await Promise.all([
    client.from("role_assignments").select(assignmentsSelect).eq("profile_id", profileId.data).is("revoked_at", null),
    client.from("questionnaire_data_grants").select(grantsSelect).eq("grantee_id", profileId.data).is("revoked_at", null),
  ]);
  if (assignments.error || grants.error) return null;
  const rows = parseScopeRows(assignments.data, grants.data);
  if (!rows) return null;
  return coordinationScopes({ ...rows, labels: instance.coordination.scopes, houseName });
}
