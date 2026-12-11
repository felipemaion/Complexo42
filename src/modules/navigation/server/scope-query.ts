// As consultas dos escopos da coordenação (#540) e o formato esperado da resposta. Sem `server-only` de
// propósito: o E2E com banco (e2e/coordination-scopes-live.spec.ts) roda estas mesmas consultas contra o
// PostgREST real, e um embed errado (nome de relação, `!inner`) aparece lá, não só no fake do teste unitário.
import { z } from "zod";
import type { QuestionnaireGrantRow, RoleAssignmentRow } from "../domain/coordination-scopes";

/** Os papéis com a unidade e o tipo dela. */
export const assignmentsSelect = "id, role, house_key, revoked_at, unit:units!inner(id, name, state_code, status, type:unit_types!inner(key))";
/** As delegações do questionário, pelo papel a que estão amarradas. */
export const grantsSelect = "role_assignment_id, revoked_at";

const assignmentRows = z.array(
  z.object({
    id: z.string(),
    role: z.string(),
    house_key: z.string().nullable(),
    revoked_at: z.string().nullable(),
    unit: z.object({
      id: z.string(),
      name: z.string(),
      state_code: z.string().nullable(),
      status: z.string(),
      type: z.object({ key: z.string() }),
    }),
  }),
);

const grantRows = z.array(z.object({ role_assignment_id: z.string(), revoked_at: z.string().nullable() }));

/** As linhas lidas no formato do domínio, ou `null` se alguma resposta veio fora do formato. */
export function parseScopeRows(
  assignments: unknown,
  grants: unknown,
): { assignments: RoleAssignmentRow[]; grants: QuestionnaireGrantRow[] } | null {
  const assignmentList = assignmentRows.safeParse(assignments);
  const grantList = grantRows.safeParse(grants);
  if (!assignmentList.success || !grantList.success) return null;
  return {
    assignments: assignmentList.data.map((row) => ({
      id: row.id,
      role: row.role,
      houseKey: row.house_key,
      revokedAt: row.revoked_at,
      unit: {
        id: row.unit.id,
        name: row.unit.name,
        typeKey: row.unit.type.key,
        stateCode: row.unit.state_code,
        // Só `active` vale: status desconhecido também esconde a tela (falha fechada).
        isArchived: row.unit.status !== "active",
      },
    })),
    grants: grantList.data.map((row) => ({ roleAssignmentId: row.role_assignment_id, revokedAt: row.revoked_at })),
  };
}
