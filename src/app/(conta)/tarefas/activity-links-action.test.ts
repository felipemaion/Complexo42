// Enviar os links das redes (#742): grava (cifrado) e entrega; "Salvar sem enviar" só grava o que já tem.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ACTIVITY = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const calls: string[] = [];
const client = {
  rpc: async (fn: string) => {
    calls.push(fn);
    if (fn === "my_activity_links") return { data: { networks: ["youtube", "instagram"], return_reason: null, links: [] }, error: null };
    return { data: null, error: null };
  },
};

vi.mock("server-only", () => ({}));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" }, client: {} }) }));
vi.mock("@/modules/houses", async (original) => ({
  ...(await original<typeof import("@/modules/houses")>()),
  sessionHouseClient: async () => client,
}));
vi.mock("@/server/crypto", () => ({ encryptField: async (v: string) => `enc:${v}`, decryptField: async (v: string) => v.slice(4) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));

const { activityLinksAction } = await import("./activity-actions");

function form(links: Record<string, string>, send = true): FormData {
  const data = new FormData();
  data.set("atividade", ACTIVITY);
  for (const [key, value] of Object.entries(links)) data.set(`link_${key}`, value);
  if (!send) data.set("enviar", "nao");
  return data;
}

beforeEach(() => {
  calls.length = 0;
});

describe("activityLinksAction", () => {
  it("com todas as redes: grava e entrega", async () => {
    await expect(activityLinksAction(form({ youtube: "https://youtube.com/@p", instagram: "https://instagram.com/p" }))).rejects.toThrow(
      "redirect:/tarefas?ok=deliver&de=atividade",
    );
    expect(calls).toEqual(["my_activity_links", "set_activity_links", "deliver_activity"]);
  });

  it("enviar com rede faltando não grava nem entrega", async () => {
    await expect(activityLinksAction(form({ youtube: "https://youtube.com/@p" }))).rejects.toThrow("redirect:/tarefas?erro=links&de=atividade");
    expect(calls).toEqual(["my_activity_links"]);
  });

  it("salvar sem enviar: grava o que tem e não entrega", async () => {
    await expect(activityLinksAction(form({ youtube: "https://youtube.com/@p" }, false))).rejects.toThrow("redirect:/tarefas?ok=links_saved&de=atividade");
    expect(calls).toEqual(["my_activity_links", "set_activity_links"]);
  });

  it("salvar sem nenhum link é erro", async () => {
    await expect(activityLinksAction(form({}, false))).rejects.toThrow("redirect:/tarefas?erro=links&de=atividade");
  });
});
