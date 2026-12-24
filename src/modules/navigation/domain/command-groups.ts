// Tela do escopo agrupada por tema (#667, fatia 2 da proposta de UX de 15/12): os mesmos comandos de `screenCommands`,
// reorganizados em grupos curtos. Só arrumação: quem pode cada comando continua decidido lá e no banco (R15).
import type { CoordinationCommand } from "./coordination-screens";

export const commandGroupKeys = ["people", "teams", "communication", "admin"] as const;
export type CommandGroupKey = (typeof commandGroupKeys)[number];
export type CommandGroup = { readonly key: CommandGroupKey; readonly commands: readonly CoordinationCommand[] };

/** Os comandos de cada grupo, na ordem em que aparecem: o mais frequente primeiro (hipótese do relatório de UX). */
const GROUPS: Readonly<Record<CommandGroupKey, readonly CoordinationCommand[]>> = {
  people: ["waitlist", "peopleSearch", "houseMembers", "allowlist", "memberBlock", "memberMap", "academy", "nationalSeries", "results", "queue", "delegations"],
  teams: ["teams", "missions", "window", "badges"],
  communication: ["news", "activities", "messageReports"],
  admin: ["roles", "states", "regions", "skillsQueue", "skillsCatalog"],
};

/** Os grupos com os comandos de `commands`, na ordem fixa dos grupos. Grupo sem nenhum some. */
export function groupCommands(commands: readonly CoordinationCommand[]): CommandGroup[] {
  const shown = new Set(commands);
  return commandGroupKeys
    .map((key) => ({ key, commands: GROUPS[key].filter((command) => shown.has(command)) }))
    .filter((group) => group.commands.length > 0);
}
