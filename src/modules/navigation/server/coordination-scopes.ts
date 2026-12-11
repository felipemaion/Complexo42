// Leitura dos escopos da coordenação de quem está logado (#540), com o cliente do JWT dele (R14): a
// RLS de `role_assignments` e de `questionnaire_data_grants` só devolve as linhas da própria pessoa
// (e nada a quem não é membro ativo). Só conforto (R15): cada tela continua perguntando ao banco.
import "server-only";
import { z } from "zod";
import { instance } from "@config/instance";
import type { AuthClient } from "@/server/auth/client";
import { coordinationScopes, type CoordinationScope } from "../domain/coordination-scopes";

export type ScopesClient = Pick<AuthClient, "from">;

const assignmentRows = z.array(
  z.object({
    id: z.string(),
    role: z.string(),
    house_key: z.string().nullable(),
    revoked_at: z.string().nullable(),
    unit: z.object({ id: z.string(), name: z.string(), state_code: z.string().nullable(), type: z.object({ key: z.string() }) }),
  }),
);

const grantRows = z.array(z.object({ role_assignment_id: z.string(), revoked_at: z.string().nullable() }));

function houseName(key: string): string | null {
  return instance.houses.find((house) => house.id === key)?.name ?? null;
}

/**
 * As telas da coordenação de `userId`, do escopo maior para o menor. Erro ou resposta fora do formato
 * em qualquer das leituras devolve `null`: quem chama esconde a coordenação (falha fechada).
 */
export async function readCoordinationScopes(client: ScopesClient, userId: string): Promise<CoordinationScope[] | null> {
  const profileId = z.guid().parse(userId);
  const [assignments, grants] = await Promise.all([
    client
      .from("role_assignments")
      .select("id, role, house_key, revoked_at, unit:units!inner(id, name, state_code, type:unit_types!inner(key))")
      .eq("profile_id", profileId)
      .is("revoked_at", null),
    client.from("questionnaire_data_grants").select("role_assignment_id, revoked_at").eq("grantee_id", profileId).is("revoked_at", null),
  ]);
  const assignmentList = assignments.error ? null : assignmentRows.safeParse(assignments.data);
  const grantList = grants.error ? null : grantRows.safeParse(grants.data);
  if (!assignmentList?.success || !grantList?.success) return null;
  return coordinationScopes({
    assignments: assignmentList.data.map((row) => ({
      id: row.id,
      role: row.role,
      houseKey: row.house_key,
      revokedAt: row.revoked_at,
      unit: { id: row.unit.id, name: row.unit.name, typeKey: row.unit.type.key, stateCode: row.unit.state_code },
    })),
    grants: grantList.data.map((row) => ({ roleAssignmentId: row.role_assignment_id, revokedAt: row.revoked_at })),
    labels: instance.coordination.scopes,
    houseName,
  });
}
