import { readFileSync } from "node:fs";

/** A versão vigente do termo, lida de config/consent.ts: quem já aceitou, nos specs, aceitou esta. */
export const TERM_VERSION = /^\s*version: "([^"]+)"/m.exec(readFileSync("config/consent.ts", "utf8"))?.[1] ?? "";
