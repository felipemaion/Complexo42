import { NextResponse, type NextRequest } from "next/server";
import { loadBadgeImage } from "@/modules/badges";
import { sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";

// A imagem de uma medalha (#503): o único caminho por onde ela sai do banco. Exige sessão e lê com o JWT de quem pede
// (R14): inexistente e sem permissão dão o mesmo 404. Nunca em cache compartilhado nem indexável.
const NO_STORE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

/** Medalha sem imagem (as criadas antes da #503): uma estrela neutra. */
const FALLBACK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#6b7280"/><path fill="#fff" d="m12 5 2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2L7.8 18l.8-4.7L5.2 10l4.7-.7z"/></svg>';

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, context: Context): Promise<NextResponse> {
  const { id } = await context.params;
  await requireUserClient();
  const client = await sessionHouseClient();
  const image = client ? await loadBadgeImage(client, id) : null;
  if (image === null) return new NextResponse(null, { status: 404, headers: NO_STORE });
  if (image === "default") return new NextResponse(FALLBACK, { status: 200, headers: { ...NO_STORE, "Content-Type": "image/svg+xml" } });
  return new NextResponse(new Uint8Array(image), { status: 200, headers: { ...NO_STORE, "Content-Type": "image/webp" } });
}
