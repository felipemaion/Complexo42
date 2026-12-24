import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { badgeImageFields, badgeImageLimits, createBadge, parseCrop, replaceBadgeImage, type BadgeError } from "@/modules/badges";
import { sessionHouseClient } from "@/modules/houses";
import { isSameOrigin } from "@/modules/privacy";
import { readBodyCapped } from "@/modules/profiles";
import { isUuid } from "@/modules/teams";
import { getAuthConfig } from "@/server/auth/config";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

// Criar medalha com imagem, ou trocar a imagem de uma (#503). POST de formulário com arquivo, como o da foto (#308):
// só do mesmo site, corpo limitado ANTES de ler tudo, imagem só em memória. Quem pode é o banco (R15). A resposta é
// sempre um redirect (303) com o resultado na URL; texto digitado e imagem nunca vão para a URL nem para o log (R11).
const NO_STORE = { "Cache-Control": "private, no-store" };
const BADGES_PATH = "/coordenacao/medalhas";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const config = getAuthConfig();
  if (!config || !isSameOrigin(request.headers.get("origin"), config.siteUrl)) {
    return new NextResponse(null, { status: 403, headers: NO_STORE });
  }
  const go = (path: string) => NextResponse.redirect(new URL(path, config.siteUrl), { status: 303, headers: NO_STORE });
  const maxBody = badgeImageLimits.maxUploadBytes + badgeImageLimits.bodyOverheadBytes;
  // Tamanho declarado grande demais: recusa sem ler nada do corpo.
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBody) return go(`${BADGES_PATH}?erro=large`);

  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) return go(HOME_PATH);
  // O declarado pode faltar ou mentir: a leitura em si também para no limite.
  const body = await readBodyCapped(request.body, maxBody);
  if (body === null) return go(`${BADGES_PATH}?erro=large`);

  let form: FormData;
  try {
    form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return go(`${BADGES_PATH}?erro=invalid`);
  }
  // Com `medalha`, é troca de imagem; sem, é medalha nova. Id torto nunca monta caminho.
  const badgeId = form.get("medalha");
  if (badgeId !== null && !isUuid(badgeId)) return go(`${BADGES_PATH}?erro=invalid`);
  const back = badgeId === null ? BADGES_PATH : `${BADGES_PATH}/${badgeId.toLowerCase()}`;
  const fail = (error: BadgeError) => {
    log.warn("badge_image_refused", { reason: error });
    return go(`${back}?erro=${error}`);
  };
  const crop = parseCrop(form);
  const file = form.get(badgeImageFields.file);
  if (!crop) return fail("invalid");
  if (!(file instanceof File)) return fail("type");
  const image = { bytes: new Uint8Array(await file.arrayBuffer()), crop };

  if (badgeId !== null) {
    const result = await replaceBadgeImage(client, badgeId.toLowerCase(), image);
    if (!result.ok) return fail(result.error);
    revalidatePath(back);
    return go(`${back}?ok=imagem`);
  }
  const unitId = form.get("unidade");
  if (!isUuid(unitId)) return fail("invalid");
  const result = await createBadge(
    client,
    { unitId: unitId.toLowerCase(), name: String(form.get("nome") ?? ""), description: String(form.get("descricao") ?? ""), threshold: String(form.get("limite") ?? "") },
    image,
  );
  if (!result.ok) return fail(result.error);
  revalidatePath(BADGES_PATH);
  return go(`${BADGES_PATH}/${result.id}?ok=criada`);
}
