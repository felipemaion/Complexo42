// Coordenação estadual no servidor (#541): os estados (as unidades com sigla) e quem tem o papel de gestor em cada um.
// Tudo com o cliente do JWT de quem está logado (R14): a lista é o que a RLS devolve. Os nomes são decifrados aqui,
// pelo mesmo `readNames` da tela de papéis (R13); nada de dado pessoal no log ou no erro (R11).
import "server-only";
import { z } from "zod";
import { readNames } from "@/modules/access";
import { decryptField } from "@/server/crypto";
import { rows } from "./regions";

/** O cliente do JWT de quem está logado; basta o `from` (o mesmo tipo do `readNames`). */
export type StateCoordinationClient = Parameters<typeof readNames>[0];

export type StateCoordinationRow = {
  id: string;
  code: string;
  name: string;
  coordinators: { assignmentId: string; name: string | null; grantedAt: string }[];
};

const stateRows = z.array(z.object({ id: z.string(), name: z.string(), state_code: z.string().regex(/^[A-Z]{2}$/) }));
const managerRows = z.array(z.object({ id: z.string(), profile_id: z.string(), unit_id: z.string(), granted_at: z.string() }));

/** Os estados ativos, em ordem de nome, cada um com as atribuições de gestor ativas (fora de casa), das mais antigas. */
export async function readStateCoordination(
  client: StateCoordinationClient, decrypt: typeof decryptField = decryptField): Promise<StateCoordinationRow[]> {
  const states = await rows(
    client.from("units").select("id,name,state_code").not("state_code", "is", null).eq("status", "active").order("name", { ascending: true }),
    stateRows,
    "states",
  );
  if (states.length === 0) return [];
  const managers = await rows(
    client
      .from("role_assignments")
      .select("id,profile_id,unit_id,granted_at")
      .eq("role", "manager")
      .is("revoked_at", null)
      .is("house_key", null)
      .in(
        "unit_id",
        states.map((state) => state.id),
      )
      .order("granted_at", { ascending: true }),
    managerRows,
    "state_managers",
  );
  const names = await readNames(
    client,
    managers.map((row) => row.profile_id),
    decrypt,
  );
  return states.map((state) => ({
    id: state.id,
    code: state.state_code,
    name: state.name,
    coordinators: managers
      .filter((row) => row.unit_id === state.id)
      .map((row) => ({ assignmentId: row.id, name: names.get(row.profile_id) ?? null, grantedAt: row.granted_at })),
  }));
}
