// Envio da imagem da medalha (#503): só do mesmo site, corpo limitado antes de ler, 303 com o resultado; texto e
// imagem nunca na URL nem no log. E a leitura: inexistente ou sem permissão dão o mesmo 404.
import { beforeEach, describe, expect, it, vi } from "vitest";

const UNIT = "11111111-1111-4111-8111-111111111111";
const BADGE = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "http://127.0.0.1:3000";
type Outcome = { ok: true; id?: string } | { ok: false; error: string };
const createBadge = vi.fn<(...args: unknown[]) => Promise<Outcome>>();
const replaceBadgeImage = vi.fn<(...args: unknown[]) => Promise<Outcome>>();
const loadBadgeImage = vi.fn<(...args: unknown[]) => Promise<Buffer | "default" | "mission" | null>>();
const logged: unknown[] = [];

vi.mock("@/modules/badges", async () => ({
  ...(await import("@/modules/badges/domain/badge-image")),
  createBadge: (...a: unknown[]) => createBadge(...a),
  replaceBadgeImage: (...a: unknown[]) => replaceBadgeImage(...a),
  loadBadgeImage: (...a: unknown[]) => loadBadgeImage(...a),
}));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/privacy", () => ({ isSameOrigin: (origin: string | null) => origin === ORIGIN }));
vi.mock("@/modules/profiles", async () => ({ readBodyCapped: (await import("@/modules/profiles/server/photo")).readBodyCapped }));
vi.mock("@/modules/teams", async () => ({ isUuid: (await import("@/modules/teams/domain/team-form")).isUuid }));
vi.mock("@/server/auth/config", () => ({ getAuthConfig: () => ({ siteUrl: ORIGIN }) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/auth/routes", () => ({ HOME_PATH: "/inicio" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: (...a: unknown[]) => logged.push(a), error: () => {} } }));

const { POST } = await import("./route");
const { GET } = await import("@/app/medalha/[id]/route");

function upload(fields: Record<string, string>, opts: { origin?: string; file?: boolean; headers?: Record<string, string> } = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (opts.file !== false) form.set("imagem", new File([Uint8Array.of(0xff, 0xd8, 0xff, 1)], "m.jpg", { type: "image/jpeg" }));
  return new Request(`${ORIGIN}/coordenacao/medalhas/imagem`, { method: "POST", body: form, headers: { origin: opts.origin ?? ORIGIN, ...opts.headers } }) as never;
}
const target = (response: Response) => (response.headers.get("location") ?? "").replace(ORIGIN, "");
const newBadge = { unidade: UNIT, nome: "Mutirão", descricao: "Ajudou", zoom: "2", horizontal: "10", vertical: "20", giro: "90", formato: "redonda" };

beforeEach(() => {
  logged.length = 0;
  createBadge.mockReset().mockResolvedValue({ ok: true, id: BADGE });
  replaceBadgeImage.mockReset().mockResolvedValue({ ok: true });
  loadBadgeImage.mockReset();
});

describe("POST /coordenacao/medalhas/imagem", () => {
  it("de outro site: 403, sem tocar no serviço", async () => {
    expect((await POST(upload(newBadge, { origin: "https://outro.example" }))).status).toBe(403);
    expect(createBadge).not.toHaveBeenCalled();
  });

  it("cria com o texto e o recorte, e abre a medalha (303)", async () => {
    const response = await POST(upload(newBadge));
    expect([response.status, target(response)]).toEqual([303, `/coordenacao/medalhas/${BADGE}?ok=criada`]);
    expect(createBadge).toHaveBeenCalledWith(
      {},
      { unitId: UNIT, name: "Mutirão", description: "Ajudou", threshold: "" },
      { bytes: Uint8Array.of(0xff, 0xd8, 0xff, 1), crop: { zoom: 2, x: 10, y: 20, rotate: 90, shape: "redonda" } },
    );
  });

  it("com `medalha`, troca a imagem e volta a ela", async () => {
    expect(target(await POST(upload({ medalha: BADGE })))).toBe(`/coordenacao/medalhas/${BADGE}?ok=imagem`);
    expect(replaceBadgeImage).toHaveBeenCalledOnce();
    expect(createBadge).not.toHaveBeenCalled();
  });

  it("id torto, recorte fora da faixa ou sem arquivo: erro sem chamar o serviço", async () => {
    expect(target(await POST(upload({ medalha: "../x" })))).toBe("/coordenacao/medalhas?erro=invalid");
    expect(target(await POST(upload({ ...newBadge, zoom: "99" })))).toBe("/coordenacao/medalhas?erro=invalid");
    expect(target(await POST(upload(newBadge, { file: false })))).toBe("/coordenacao/medalhas?erro=type");
    expect(createBadge).not.toHaveBeenCalled();
    expect(replaceBadgeImage).not.toHaveBeenCalled();
  });

  it("tamanho declarado acima do limite: nem lê", async () => {
    expect(target(await POST(upload(newBadge, { headers: { "content-length": "9999999" } })))).toBe("/coordenacao/medalhas?erro=large");
    expect(createBadge).not.toHaveBeenCalled();
  });

  it("recusa volta com o motivo curto; o log não leva o texto", async () => {
    createBadge.mockResolvedValueOnce({ ok: false, error: "limit" });
    expect(target(await POST(upload(newBadge)))).toBe("/coordenacao/medalhas?erro=limit");
    expect(JSON.stringify(logged)).not.toContain("Mutirão");
  });
});

describe("GET /medalha/<id>", () => {
  const get = () => GET(new Request(`${ORIGIN}/medalha/${BADGE}`) as never, { params: Promise.resolve({ id: BADGE }) });

  it("inexistente ou sem permissão: 404 vazio", async () => {
    loadBadgeImage.mockResolvedValue(null);
    const response = await get();
    expect([response.status, await response.text()]).toEqual([404, ""]);
  });

  it("devolve o WebP sem cache; medalha sem imagem recebe o desenho padrão", async () => {
    loadBadgeImage.mockResolvedValueOnce(Buffer.from("RIFF0000WEBP"));
    const image = await get();
    expect([image.status, image.headers.get("content-type"), image.headers.get("cache-control")]).toEqual([200, "image/webp", "private, no-store"]);
    loadBadgeImage.mockResolvedValueOnce("default");
    const star = await get();
    expect(star.headers.get("content-type")).toBe("image/svg+xml");
    loadBadgeImage.mockResolvedValueOnce("mission");
    expect(await (await get()).text()).not.toBe(await star.text());
  });
});
