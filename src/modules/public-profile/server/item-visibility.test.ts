import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";
import { readOwnItemVisibility, setItemVisibility } from "./item-visibility";

const ID = "8f1c2a4e-0b5d-4c3a-9e7f-1a2b3c4d5e6f";

function client(result: { data?: unknown; error?: unknown }) {
  const response = { data: result.data ?? null, error: result.error ?? null };
  const rpc = vi.fn(async () => response);
  const eq = vi.fn(async () => response);
  return { rpc, eq, fake: { rpc, from: () => ({ select: () => ({ eq }) }) } as unknown as HouseClient };
}

describe("quem vê o perfil, no servidor (#305)", () => {
  it("lê só as linhas da própria pessoa", async () => {
    const { fake, eq } = client({ data: [{ item: "skills", scope: "members" }] });
    expect(await readOwnItemVisibility(fake, ID)).toEqual({ skills: "members", portfolio: "none" });
    expect(eq).toHaveBeenCalledWith("profile_id", ID);
  });

  it("falha na leitura não vira \"só a coordenação\"", async () => {
    expect(await readOwnItemVisibility(client({ error: { code: "57014" } }).fake, ID)).toBeNull();
  });

  it("grava pela função do banco e traduz a recusa", async () => {
    const ok = client({});
    expect(await setItemVisibility(ok.fake, { item: "portfolio", scope: "team_house" })).toBe(true);
    expect(ok.rpc).toHaveBeenCalledWith("set_profile_item_visibility", { p_item: "portfolio", p_scope: "team_house" });
    expect(await setItemVisibility(client({ error: { code: "42501" } }).fake, { item: "skills", scope: "none" })).toBe(false);
  });
});
