// Pedidos de contato recebidos (#534): as actions só compõem sessão (R14), a leitura do formulário e o serviço; o banco
// confere que o pedido é de quem decide. Cada resultado volta à tela com o aviso certo.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUserClient = vi.fn(async () => ({ user: { id: "u1" }, client: { marker: "jwt-client" } }));
const decideContactRequest = vi.fn<(client: unknown, decision: unknown) => Promise<{ status: string }>>();
const revokeContactRequest = vi.fn<(client: unknown, id: string) => Promise<{ status: string }>>();
const redirect = vi.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});

vi.mock("@/modules/profiles", async () => ({
  ...(await vi.importActual<object>("@/modules/profiles/domain/contact")),
  ...(await vi.importActual<object>("@/modules/profiles/domain/contact-request")),
  decideContactRequest,
  revokeContactRequest,
  setContactVisibility: vi.fn(),
}));
vi.mock("@/server/auth/session", () => ({ requireUserClient }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const { decideContactRequestAction, revokeContactRequestAction } = await import("./actions");

const ID = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d";
const back = (outcome: string) => `redirect:/conta/contato?pedido=${outcome}#pedidos-de-contato`;
const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
};

beforeEach(() => {
  decideContactRequest.mockReset();
  revokeContactRequest.mockReset();
});

describe("decideContactRequestAction", () => {
  it("libera só os tipos marcados", async () => {
    decideContactRequest.mockResolvedValue({ status: "granted" });
    await expect(decideContactRequestAction(form([["pedido", ID], ["decisao", "liberar"], ["tipo", "social"]]))).rejects.toThrow(back("liberado"));
    expect(decideContactRequest).toHaveBeenCalledWith({ marker: "jwt-client" }, { id: ID, grant: true, kinds: ["social"] });
  });

  it.each([
    ["refused", "recusado"],
    ["no_kinds", "sem-tipo"],
    ["closed", "erro"],
    ["failed", "erro"],
  ])("%s volta com %s", async (status, outcome) => {
    decideContactRequest.mockResolvedValue({ status });
    await expect(decideContactRequestAction(form([["pedido", ID], ["decisao", "recusar"]]))).rejects.toThrow(back(outcome));
  });

  it("formulário inválido nem chama o banco", async () => {
    await expect(decideContactRequestAction(form([["pedido", ID], ["decisao", "talvez"]]))).rejects.toThrow(back("erro"));
    expect(decideContactRequest).not.toHaveBeenCalled();
  });
});

describe("revokeContactRequestAction", () => {
  it("deixa de liberar", async () => {
    revokeContactRequest.mockResolvedValue({ status: "revoked" });
    await expect(revokeContactRequestAction(form([["pedido", ID]]))).rejects.toThrow(back("revogado"));
    expect(revokeContactRequest).toHaveBeenCalledWith({ marker: "jwt-client" }, ID);
  });

  it("já encerrado: erro", async () => {
    revokeContactRequest.mockResolvedValue({ status: "closed" });
    await expect(revokeContactRequestAction(form([["pedido", ID]]))).rejects.toThrow(back("erro"));
  });
});
