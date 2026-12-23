// "Baixar meus dados" sem o aceite do termo (#11): acesso e portabilidade (LGPD art. 18) não
// dependem do aceite. O mock da sessão só tem requireHolderClient (a sessão, sem portão de acesso: quem
// está em espera também baixa, #130): se a rota usasse o portão do termo ou o de acesso, a chamada falharia.
import { describe, expect, it, vi } from "vitest";

const exportOwnData = vi.fn(async () => ({ status: "ok", body: "{}", filename: "meus-dados.json" }));
vi.mock("@/modules/privacy", async (original) => ({
  ...(await original<typeof import("@/modules/privacy")>()),
  exportOwnData: (...args: unknown[]) => (exportOwnData as (...a: unknown[]) => unknown)(...args),
}));
vi.mock("@/server/auth/config", () => ({ getAuthConfig: () => ({ siteUrl: "http://127.0.0.1:3000" }) }));
vi.mock("@/server/auth/session", () => ({
  requireHolderClient: async () => ({
    user: { id: "u1" },
    client: { auth: { getUser: async () => ({
      data: { user: { email: "pessoa@exemplo.org", identities: [{ provider: "google", identity_data: { full_name: "Pessoa Ficticia" } }] } },
    }) } },
  }),
}));

const { POST } = await import("./route");

describe("POST /meus-dados", () => {
  it("baixa o arquivo mesmo sem ter aceitado o termo", async () => {
    const request = new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "http://127.0.0.1:3000" } });
    const response = await POST(request as never);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("meus-dados.json");
    expect(exportOwnData).toHaveBeenCalledOnce();
    // O perfil do Google (#378) vai junto, lido do usuário do Auth.
    expect((exportOwnData.mock.calls[0] as unknown[])[1]).toEqual({
      id: "u1",
      email: "pessoa@exemplo.org",
      googleProfile: { nome: null, nomeCompleto: "Pessoa Ficticia", foto: null, email: null },
    });
  });

  // #130: quem está em espera baixa pela tela /espera. Se der limite ou erro, volta para lá: o início mandaria a
  // pessoa de volta à espera sem o aviso.
  it("pedido vindo de /espera volta para /espera com o aviso (e só para ela; destino não vem do navegador)", async () => {
    exportOwnData.mockResolvedValueOnce({ status: "rate_limited" } as never);
    const form = new FormData();
    form.set("volta", "espera");
    const response = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: form }) as never);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("http://127.0.0.1:3000/espera?dados=limite");

    exportOwnData.mockResolvedValueOnce({ status: "failed" } as never);
    const other = new FormData();
    other.set("volta", "https://mal.exemplo");
    const home = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: other }) as never);
    expect(home.headers.get("location")).toBe("http://127.0.0.1:3000/inicio?dados=erro");
  });

  it("pedido vindo de /bloqueado volta para ela com o aviso (#703)", async () => {
    exportOwnData.mockResolvedValueOnce({ status: "failed" } as never);
    const form = new FormData();
    form.set("volta", "bloqueado");
    const response = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: form }) as never);
    expect(response.headers.get("location")).toBe("http://127.0.0.1:3000/bloqueado?dados=erro");
  });

  it("pedido vindo da Conta volta para ela com o aviso", async () => {
    exportOwnData.mockResolvedValueOnce({ status: "rate_limited" } as never);
    const form = new FormData();
    form.set("volta", "conta");
    const response = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "http://127.0.0.1:3000" }, body: form }) as never);
    expect(response.headers.get("location")).toBe("http://127.0.0.1:3000/conta?dados=limite");
  });

  it("`Origin: null` com Sec-Fetch-Site same-origin baixa (o navegador após o link de login); sem o cabeçalho, 403", async () => {
    const ok = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "null", "sec-fetch-site": "same-origin" } }) as never);
    expect(ok.status).toBe(200);
    const no = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "null" } }) as never);
    expect(no.status).toBe(403);
    const cross = await POST(new Request("http://127.0.0.1:3000/meus-dados", { method: "POST", headers: { origin: "https://mal.exemplo", "sec-fetch-site": "cross-site" } }) as never);
    expect(cross.status).toBe(403);
  });
});
