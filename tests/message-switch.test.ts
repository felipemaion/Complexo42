// A chave das mensagens (ADR 0023) mora em dois lugares que precisam bater: `messages.enabled` (config/) e
// `app.messages_enabled()` (migration). Desligar as telas sem desligar o banco deixaria a API gravando: este teste pega
// quem mudar só um.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";

const MIGRATIONS = join(__dirname, "..", "supabase", "migrations");
const DEFINITION = /create (?:or replace )?function app\.messages_enabled\(\)[\s\S]*?select (true|false)/i;

/** A chave da definição mais recente (o nome do arquivo começa pela data, então ordena como texto). */
function latestSwitchInMigrations(): boolean | null {
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files.reverse()) {
    const found = DEFINITION.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    if (found) return found[1]!.toLowerCase() === "true";
  }
  return null;
}

describe("chave das mensagens", () => {
  it("config/instance.ts bate com app.messages_enabled()", () => {
    expect(latestSwitchInMigrations()).toBe(instance.messages.enabled);
  });
});
