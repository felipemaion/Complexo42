import { expect } from "@playwright/test";

type Admin = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * Força a janela de cadastro (#701) pela chave de serviço do stack local. É um estado único do banco: só specs do projeto
 * `janela` do playwright.config.ts chamam (tests/e2e-config.test.ts confere).
 */
export async function setRegistrationMode(admin: Admin, mode: "auto" | "open" | "closed"): Promise<void> {
  const res = await admin("/rest/v1/cycle_windows?singleton=eq.true", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ registration_mode: mode }) });
  expect(res.ok, `cadastro: ${mode}`).toBe(true);
}
