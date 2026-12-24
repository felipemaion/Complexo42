// Os tetos dos cartões (#678) têm de ser os `limit` das filas. Denúncias e pedidos da formação limitam no banco: o teste lê a última
// definição de cada função nas migrations. Habilidades limitam no app: as duas pontas usam a mesma constante.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSuggestionsLimit } from "@/modules/skills/domain/limits";
import { pendingCards, pendingQueueKeys } from "./pending-queues";

const dir = join(process.cwd(), "supabase/migrations");
const sql = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort().map((file) => readFileSync(join(dir, file), "utf8"));

function sqlLimit(name: string): number {
  const definition = new RegExp(`create (?:or replace )?function public\\.${name}\\([\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`, "g");
  const body = sql.flatMap((file) => [...file.matchAll(definition)].map((match) => match[1] ?? "")).at(-1);
  // Função sumida ou renomeada não pode passar por "sem limite".
  if (body === undefined) throw new Error(`função ${name} não encontrada nas migrations`);
  // O último `limit` é o da lista; um anterior seria de subconsulta.
  return Number([...body.matchAll(/\blimit (\d+)/g)].at(-1)?.[1]);
}

const commands = ["waitlist", "messageReports", "missions", "academy", "teams", "nationalSeries", "skillsQueue"] as const;
const capOf = (queue: (typeof pendingQueueKeys)[number]) => pendingCards(new Map([[queue, 1_000_000]]), commands)![0]!.cap;

describe("tetos dos cartões", () => {
  it("são os limites das filas", () => {
    expect(capOf("reports")).toBe(sqlLimit("message_reports_to_review"));
    expect(capOf("academy")).toBe(sqlLimit("list_academy_pending"));
    expect(capOf("skills")).toBe(openSuggestionsLimit);
  });

  it("fila sem limite na lista não tem teto", () => {
    expect(sqlLimit("team_swaps_to_decide")).toBeNaN();
    expect(sqlLimit("relocation_requests_to_decide")).toBeNaN();
    expect(sqlLimit("series_without_house_leader")).toBeNaN();
    for (const queue of ["waitlist", "deliveries", "swaps", "relocations", "series"] as const) expect(capOf(queue), queue).toBeNull();
  });
});
