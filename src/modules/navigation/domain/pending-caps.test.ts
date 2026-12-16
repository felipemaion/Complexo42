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
  return Number(/\blimit (\d+)/.exec(body ?? "")?.[1]);
}

const commands = ["waitlist", "messageReports", "missions", "academy", "teams", "skillsQueue"] as const;
const capOf = (queue: (typeof pendingQueueKeys)[number]) => pendingCards(new Map([[queue, 1_000_000]]), commands)![0]!.cap;

describe("tetos dos cartões", () => {
  it("são os limites das filas", () => {
    expect(capOf("reports")).toBe(sqlLimit("message_reports_to_review"));
    expect(capOf("academy")).toBe(sqlLimit("list_academy_pending"));
    expect(capOf("skills")).toBe(openSuggestionsLimit);
  });

  it("fila sem limite na lista não tem teto", () => {
    expect(sqlLimit("team_swaps_to_decide")).toBeNaN();
    for (const queue of ["waitlist", "deliveries", "swaps"] as const) expect(capOf(queue), queue).toBeNull();
  });
});
