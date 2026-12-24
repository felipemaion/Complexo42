import { describe, expect, it, vi } from "vitest";
import type { AccessStatus } from "@/modules/profiles";
import { checkAccess } from "./access";

const deps = (status: AccessStatus | null, resolved: AccessStatus | null = null) => ({
  readStatus: vi.fn(async () => status),
  resolve: vi.fn(async () => resolved),
});

describe("checkAccess (#9, M2)", () => {
  it("active segue sem chamar o gancho", async () => {
    const d = deps("active");
    expect(await checkAccess(d)).toBe("allow");
    expect(d.resolve).not.toHaveBeenCalled();
  });

  it("sem perfil chama o gancho (sessão obtida fora do callback também passa por aqui)", async () => {
    const d = deps(null);
    expect(await checkAccess(d)).toBe("allow");
    expect(d.resolve).toHaveBeenCalledOnce();
  });

  it("pending chama o gancho e respeita a decisão de espera", async () => {
    expect(await checkAccess(deps("pending", "waitlisted"))).toBe("waitlist");
    expect(await checkAccess(deps("pending", "active"))).toBe("allow");
  });

  it("waitlisted chama o gancho: o cadastro pode ter aberto por data desde a última visita (#701)", async () => {
    const waiting = deps("waitlisted", "waitlisted");
    expect(await checkAccess(waiting)).toBe("waitlist");
    expect(waiting.resolve).toHaveBeenCalledOnce();
    expect(await checkAccess(deps("waitlisted", "active"))).toBe("allow");
    // Bloqueada enquanto esperava, ou gancho sem resposta: nunca entra.
    expect(await checkAccess(deps("waitlisted", "blocked"))).toBe("blocked");
    expect(await checkAccess(deps("waitlisted", null))).toBe("waitlist");
  });

  it("blocked vai para a tela do bloqueio sem chamar o gancho", async () => {
    const blocked = deps("blocked");
    expect(await checkAccess(blocked)).toBe("blocked");
    expect(blocked.resolve).not.toHaveBeenCalled();
  });

  it("falha na leitura ou no gancho propaga (quem chama encerra a sessão)", async () => {
    await expect(checkAccess({ readStatus: async () => Promise.reject(new Error("db")), resolve: async () => null })).rejects.toThrow();
    await expect(checkAccess({ readStatus: async () => null, resolve: async () => Promise.reject(new Error("email_not_confirmed")) })).rejects.toThrow();
  });
});
