// Imagem da medalha (#503). Regras puras, usadas na prévia do navegador e no servidor: o que o envio aceita, o
// recorte e os endereços. Quem converte é `../server/badge-image.ts`.

export const badgeImageLimits = {
  /** Arquivo enviado: até 2 MB, como a foto. */
  maxUploadBytes: 2 * 1024 * 1024,
  /** Folga do envelope multipart (nome do arquivo, texto da medalha) sobre o arquivo. */
  bodyOverheadBytes: 64 * 1024,
  /** Saída fixa, quadrada. */
  size: 256,
  /** Antes de recortar, a imagem é reduzida para caber neste quadrado: limita a memória de cada envio. */
  workingSize: 2048,
  /** Teto de pixels da imagem decodificada (bomba de descompressão). */
  maxInputPixels: 24_000_000,
  /** Teto do WebP: em base64 e cifrado, cabe nos 65 536 caracteres do banco. */
  maxOutputBytes: 32 * 1024,
  maxZoom: 4,
} as const;

export const badgeRotations = [0, 90, 180, 270] as const;
export const badgeShapes = ["quadrada", "redonda"] as const;

/** `x` e `y`: de 0 (encostado no começo) a 100 (encostado no fim) do que sobra fora do recorte. */
export type BadgeCrop = { zoom: number; x: number; y: number; rotate: (typeof badgeRotations)[number]; shape: (typeof badgeShapes)[number] };

export const defaultCrop: BadgeCrop = { zoom: 1, x: 50, y: 50, rotate: 0, shape: "quadrada" };

/** Os campos do formulário. */
export const badgeImageFields = { file: "imagem", zoom: "zoom", x: "horizontal", y: "vertical", rotate: "giro", shape: "formato" } as const;

function numberIn(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== "string" || !/^\d{1,3}(\.\d{1,2})?$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

/** Campo ausente vale o padrão; presente e fora da faixa invalida o envio (null). */
export function parseCrop(form: { get(name: string): unknown }): BadgeCrop | null {
  const zoom = numberIn(form.get(badgeImageFields.zoom), defaultCrop.zoom, 1, badgeImageLimits.maxZoom);
  const x = numberIn(form.get(badgeImageFields.x), defaultCrop.x, 0, 100);
  const y = numberIn(form.get(badgeImageFields.y), defaultCrop.y, 0, 100);
  const rawRotate = form.get(badgeImageFields.rotate) ?? String(defaultCrop.rotate);
  const rotate = badgeRotations.find((r) => String(r) === rawRotate);
  const rawShape = form.get(badgeImageFields.shape) ?? defaultCrop.shape;
  const shape = badgeShapes.find((s) => s === rawShape);
  if (zoom === null || x === null || y === null || rotate === undefined || shape === undefined) return null;
  return { zoom, x, y, rotate, shape };
}

/** O quadrado recortado, em pixels da imagem já girada. */
export function cropSquare(width: number, height: number, crop: Pick<BadgeCrop, "zoom" | "x" | "y">): { left: number; top: number; side: number } {
  const side = Math.max(1, Math.floor(Math.min(width, height) / crop.zoom));
  return { left: Math.round(((width - side) * crop.x) / 100), top: Math.round(((height - side) * crop.y) / 100), side };
}

export const BADGE_IMAGE_UPLOAD_PATH = "/coordenacao/medalhas/imagem";

/** Endereço da imagem de uma medalha (rota do servidor, só para membros logados). */
export const badgeImageUrl = (badgeId: string) => `/medalha/${badgeId}`;
