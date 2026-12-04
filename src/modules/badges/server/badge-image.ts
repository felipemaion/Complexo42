// Conversão da imagem da medalha (#503): entra JPEG, PNG ou WebP de até 2 MB e o recorte sugerido pelo navegador;
// sai um WebP 256x256 SEM metadados (EXIF, GPS, XMP, ICC), gerado aqui. O original só existe em memória. Nada daqui
// vai para log (R11).
import "server-only";
import { detectPhotoType } from "@/modules/profiles";
import { loadSharp, withImageSlot } from "@/server/sharp";
import { badgeImageLimits as limits, cropSquare, type BadgeCrop } from "../domain/badge-image";

export type BadgeImageResult = { ok: true; webp: Buffer } | { ok: false; reason: "type" | "unreadable" };

/** Qualidade da mais alta para a mais baixa: para na primeira que cabe no teto. */
const qualities = [80, 65, 50, 35, 20] as const;

const circle = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${limits.size}" height="${limits.size}"><circle cx="${limits.size / 2}" cy="${limits.size / 2}" r="${limits.size / 2}" fill="#fff"/></svg>`,
);

export async function makeBadgeImage(input: Uint8Array, crop: BadgeCrop): Promise<BadgeImageResult> {
  if (detectPhotoType(input) === null) return { ok: false, reason: "type" };
  return withImageSlot(() => convert(input, crop));
}

async function convert(input: Uint8Array, crop: BadgeCrop): Promise<BadgeImageResult> {
  try {
    const sharp = await loadSharp();
    // Em três passos porque o sharp não encadeia dois giros: primeiro a orientação do EXIF (e a redução), depois o
    // giro escolhido, depois o recorte. Entre eles só pixels crus, que não carregam metadado.
    const upright = await sharp(input, { limitInputPixels: limits.maxInputPixels, failOn: "error", pages: 1, animated: false })
      .rotate()
      .resize(limits.workingSize, limits.workingSize, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const turned = await sharp(upright.data, { raw: upright.info }).rotate(crop.rotate).raw().toBuffer({ resolveWithObject: true });
    const { left, top, side } = cropSquare(turned.info.width, turned.info.height, crop);
    for (const quality of qualities) {
      let image = sharp(turned.data, { raw: turned.info }).extract({ left, top, width: side, height: side }).resize(limits.size, limits.size);
      // Redonda: os cantos ficam transparentes na própria imagem, e quem exibe não precisa saber o formato.
      if (crop.shape === "redonda") image = image.composite([{ input: circle, blend: "dest-in" }]);
      const webp = await image.webp({ quality }).toBuffer();
      if (webp.length <= limits.maxOutputBytes) return { ok: true, webp };
    }
    return { ok: false, reason: "unreadable" };
  } catch {
    // Imagem quebrada ou grande demais: o motivo técnico não sobe (pode citar o arquivo).
    return { ok: false, reason: "unreadable" };
  }
}
