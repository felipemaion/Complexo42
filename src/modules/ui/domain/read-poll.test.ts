import { describe, expect, it, vi } from "vitest";
import { readPoll } from "./read-poll";

const fetcher = (response: Response | Error) => vi.fn(async () => (response instanceof Error ? Promise.reject(response) : response));

describe("leitura da consulta periódica", () => {
  it("devolve o JSON, sem seguir redirecionamento nem usar cache", async () => {
    const f = fetcher(Response.json({ count: 2 }));
    expect(await readPoll("/x", f)).toEqual({ count: 2 });
    expect(f).toHaveBeenCalledWith("/x", { redirect: "manual", cache: "no-store" });
  });
  it("sessão vencida, erro ou sem rede: nulo, e a tela fica como está", async () => {
    expect(await readPoll("/x", fetcher(new Response(null, { status: 307 })))).toBeNull();
    expect(await readPoll("/x", fetcher(new Response("<html>")))).toBeNull();
    expect(await readPoll("/x", fetcher(new Error("sem rede")))).toBeNull();
  });
});
