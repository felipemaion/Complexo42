// O prazo das mensagens (ADR 0023) mora em dois lugares que precisam bater: `messages.retentionDays` (config/) e
// `app.message_retention_days()` (migration). Mudar o prazo pede os dois; este teste pega quem mudar só um.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";

const MIGRATIONS = join(__dirname, "..", "supabase", "migrations");
const DEFINITION = /create (?:or replace )?function app\.message_retention_days\(\)[\s\S]*?select (\d+)/i;

/** O prazo da definição mais recente (o nome do arquivo começa pela data, então ordena como texto). */
function latestRetentionInMigrations(): number | null {
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files.reverse()) {
    const found = DEFINITION.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    if (found) return Number(found[1]);
  }
  return null;
}

describe("prazo de guarda das mensagens", () => {
  it("config/instance.ts bate com app.message_retention_days()", () => {
    expect(latestRetentionInMigrations()).toBe(instance.messages.retentionDays);
  });
});
