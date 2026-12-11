// Coordenação estadual no servidor (#541): os estados (as unidades com sigla) e quem tem o papel de gestor em cada um.
// Só a coordenação nacional lê: para quem não é, a leitura devolve null antes de ler os estados (a RLS mostraria a um
// gestor estadual os papéis do próprio estado; a tela é da nacional).
// Tudo com o cliente do JWT de quem está logado (R14): a lista é o que a RLS devolve. Os nomes são decifrados aqui,
// pelo `readPeople` do módulo de acesso (R13), com a UF de casa da mesma linha do perfil (S4); nada de dado pessoal no log ou no erro (R11).
import "server-only";
import { z } from "zod";
import { readPeople } from "@/modules/access";
import { decryptField } from "@/server/crypto";
import type { StateCoordination } from "../domain/state-coordination";
import { rows } from "./regions";

/** O cliente do JWT de quem está logado; basta o `from` (o mesmo tipo do `readNames`). */
export type StateCoordinationClient = Parameters<typeof readPeople>[0];

const ownRows = z.array(z.object({ unit: z.object({ status: z.string(), type: z.object({ key: z.string() }) }) }));
const stateRows = z.array(z.object({ id: z.string(), name: z.string(), state_code: z.string().regex(/^[A-Z]{2}$/) }));
const managerRows = z.array(z.object({ id: z.string(), profile_id: z.string(), unit_id: z.string(), granted_at: z.string() }));

/** Gestor (fora de casa) ativo de uma unidade nacional ativa: o mesmo critério do escopo `national` da navegação. */
async function isNational(client: StateCoordinationClient, me: string): Promise<boolean> {
  const mine = await rows(
    client
      .from("role_assignments")
      .select("unit:units!inner(status,type:unit_types!inner(key))")
      .eq("profile_id", me)
      .eq("role", "manager")
      .is("revoked_at", null)
      .is("house_key", null),
    ownRows,
    "own_roles",
  );
  return mine.some((row) => row.unit.status === "active" && row.unit.type.key === "national");
}

/**
 * Os estados ativos, em ordem de nome, cada um com as atribuições de gestor ativas (fora de casa), das mais antigas.
 * Quem não é da coordenação nacional recebe null.
 */
export async function readStateCoordination(
  client: StateCoordinationClient,
  userId: string,
  decrypt: typeof decryptField = decryptField,
): Promise<StateCoordination[] | null> {
  if (!(await isNational(client, z.guid().parse(userId)))) return null;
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
  const people = await readPeople(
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
      .map((row) => {
        const person = people.get(row.profile_id);
        return { assignmentId: row.id, name: person?.name ?? null, grantedAt: row.granted_at, homeState: person?.homeState ?? null };
      }),
  }));
}

/** S3: o uuid do formulário é um estado ativo (a unidade com sigla)? Região, equipe ou qualquer outra unidade: não. */
export async function isActiveState(client: StateCoordinationClient, unitId: string): Promise<boolean> {
  const found = await rows(
    client.from("units").select("id").eq("id", z.guid().parse(unitId)).not("state_code", "is", null).eq("status", "active"),
    z.array(z.object({ id: z.string() })),
    "state_unit",
  );
  return found.length === 1;
}
