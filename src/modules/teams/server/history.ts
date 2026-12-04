// Histórico de unidades de uma pessoa (#69). O banco (`person_history`) decide quem pode (monitor ou gestor com escopo
// sobre alguma unidade do histórico) e já devolve cada período fora do escopo de quem chama sem nome, motivo nem porta-voz.
// Aqui só se decifra o nome dos porta-vozes (ADR 0003) e se mantém o recorte: período fora do escopo vira "outra equipe".
import "server-only";
import { z } from "zod";
import type { HouseClient } from "@/modules/houses";

type Decrypt = (value: string, context: { table: string; column: string; rowId: string }) => Promise<string>;

export type LeftReason = "moved" | "removed" | "unknown";
export type HistoryPeriod =
  | { inScope: true; unit: string; joinedAt: string; leftAt: string | null; reason: LeftReason | null; spokespersons: (string | null)[] }
  | { inScope: false; joinedOn: string; leftOn: string | null };
export type HistoryResult = { ok: true; periods: HistoryPeriod[] } | { ok: false; error: "invalid" | "forbidden" | "failed" };

/** Só o dia, em Brasília (`AAAA-MM-DD`): fora do escopo, o instante exato ligaria pessoas movidas juntas (revisão do #516). */
const dayInBrasilia = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(iso));

const rows = z.array(
  z.object({
    joined_at: z.string(),
    left_at: z.string().nullable(),
    in_scope: z.boolean(),
    unit_name: z.string().nullable(),
    left_reason: z.enum(["moved", "removed", "unknown"]).nullable(),
    spokespersons: z.array(z.object({ profile_id: z.guid(), display_name_enc: z.string().nullable() })),
  }),
);

export async function readPersonHistory(client: HouseClient, personId: unknown, decrypt: Decrypt): Promise<HistoryResult> {
  const id = z.guid().safeParse(personId);
  if (!id.success) return { ok: false, error: "invalid" };
  const { data, error } = await client.rpc("person_history", { p_person: id.data });
  if (error) return { ok: false, error: (error as { code?: unknown }).code === "42501" ? "forbidden" : "failed" };
  const parsed = rows.safeParse(data);
  if (!parsed.success) return { ok: false, error: "failed" };
  const periods = await Promise.all(
    parsed.data.map(async (r): Promise<HistoryPeriod> => {
      // Fora do escopo, só os dias, mesmo que o banco mandasse mais (defesa em profundidade).
      if (!r.in_scope || r.unit_name === null) return { inScope: false, joinedOn: dayInBrasilia(r.joined_at), leftOn: r.left_at ? dayInBrasilia(r.left_at) : null };
      const spokespersons = await Promise.all(
        r.spokespersons.map(async (s) => {
          if (!s.display_name_enc) return null;
          try {
            return await decrypt(s.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: s.profile_id });
          } catch {
            return null;
          }
        }),
      );
      return { inScope: true, unit: r.unit_name, joinedAt: r.joined_at, leftAt: r.left_at, reason: r.left_reason, spokespersons };
    }),
  );
  return { ok: true, periods };
}
