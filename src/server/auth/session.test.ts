// endSession (#18): os cookies de sessão são apagados mesmo se o logout no GoTrue falhar
// (depois de excluir a conta, a sessão já não existe lá).
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
const signOut = vi.fn(async () => ({ error: null }));
// `profiles.access_status` que o cliente de mentira devolve; `"erro"` simula a falha da leitura.
let accessStatus: string = "active";
const getUser = vi.fn(async () => ({ data: { user: { id: "u1", email: "pessoa@exemplo.org" } } }));
const profileQuery = {
  select: () => profileQuery,
  eq: () => profileQuery,
  maybeSingle: async () =>
    accessStatus === "erro" ? { data: null, error: { code: "XX000" } } : { data: { access_status: accessStatus }, error: null },
};
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...store].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => store.set(name, value),
    delete: (name: string) => store.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("./config", () => ({
  getAuthConfig: () => ({ internalUrl: "http://127.0.0.1:9", publicUrl: "http://127.0.0.1:9", anonKey: "k", siteUrl: "http://127.0.0.1:3000", trustCfConnectingIp: false }),
}));
// O gancho do primeiro login também roda para quem espera (#701); aqui ele não muda nada.
vi.mock("./first-login", () => ({ onFirstLogin: async () => null }));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  createAuthClient: () => ({ auth: { signOut, getUser }, from: () => profileQuery }),
}));

const { endSession, requireHolderClient } = await import("./session");

beforeEach(() => {
  store.clear();
  store.set("sb-app-auth-token", "a");
  store.set("sb-app-auth-token.1", "b");
  store.set("outro", "fica");
  signOut.mockClear();
});

describe("endSession", () => {
  it("faz o logout local e apaga só os cookies de sessão", async () => {
    await endSession();
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect([...store.keys()]).toEqual(["outro"]);
  });

  it("logout com erro: os cookies são apagados mesmo assim (e o erro segue para quem chamou)", async () => {
    signOut.mockRejectedValueOnce(new Error("gotrue_down"));
    await expect(endSession()).rejects.toThrow("gotrue_down");
    expect([...store.keys()]).toEqual(["outro"]);
  });
});

// #130: quem está em espera e quem está bloqueado (#703, decisão da #130, opção A) baixam os próprios dados.
// `requireHolderClient` dispensa o portão do termo, da casa, da espera e do bloqueio; a falha continua encerrando a sessão.
describe("requireHolderClient", () => {
  it.each(["active", "waitlisted", "blocked"])("%s: segue com a sessão", async (status) => {
    accessStatus = status;
    expect((await requireHolderClient()).user.id).toBe("u1");
  });

  it("bloqueado: o portão de acesso manda para a tela do bloqueio, não para o logout (#703)", async () => {
    accessStatus = "blocked";
    const { accessRedirect } = await import("./session");
    expect(await accessRedirect({ from: () => profileQuery } as never, "u1")).toBe("/bloqueado");
  });

  it("falha ao ler o status: recusa (falha fechada) e encerra a sessão", async () => {
    accessStatus = "erro";
    await expect(requireHolderClient()).rejects.toThrow(/REDIRECT:.*motivo=failed/);
  });

  it("sem sessão: login", async () => {
    store.clear();
    await expect(requireHolderClient()).rejects.toThrow(/REDIRECT:\/entrar/);
  });
});
