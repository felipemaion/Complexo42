// "Marcar como lida" na área de novidades (#307, ADR 0022): a ação grava a leitura com o cliente da sessão e volta à
// página inicial com o aviso do resultado. Quem decide o que a pessoa pode marcar é o banco (`mark_news_read`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";
const houseClient = { rpc: async () => ({ data: null, error: null }) };
let session: typeof houseClient | null = houseClient;
const markNewsRead = vi.fn(async (): Promise<{ ok: boolean }> => ({ ok: true }));
const revalidatePath = vi.fn();

vi.mock("@/modules/houses", () => ({ markNewsRead, sessionHouseClient: async () => session }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/auth/routes", () => ({ HOME_PATH: "/inicio" }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

const { markNewsReadAction } = await import("./actions");

function form(id: string): FormData {
  const data = new FormData();
  data.set("id", id);
  return data;
}

beforeEach(() => {
  session = houseClient;
  markNewsRead.mockClear();
  revalidatePath.mockClear();
});

describe("markNewsReadAction", () => {
  it("marca com o cliente da sessão e volta com o aviso de lida", async () => {
    await expect(markNewsReadAction(form(ID))).rejects.toThrow("REDIRECT:/inicio?lida=1#novidades");
    expect(markNewsRead).toHaveBeenCalledWith(houseClient, ID);
    expect(revalidatePath).toHaveBeenCalledWith("/inicio");
  });

  it("recusa do banco volta com o aviso de falha", async () => {
    markNewsRead.mockResolvedValueOnce({ ok: false });
    await expect(markNewsReadAction(form(ID))).rejects.toThrow("REDIRECT:/inicio?lida=erro#novidades");
  });

  it("sem o cliente da sessão: aviso de falha, sem chamar o banco", async () => {
    session = null;
    await expect(markNewsReadAction(form(ID))).rejects.toThrow("REDIRECT:/inicio?lida=erro#novidades");
    expect(markNewsRead).not.toHaveBeenCalled();
  });
});
