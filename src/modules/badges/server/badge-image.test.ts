// Imagem da medalha (#503): o recorte pedido, o formato, o tamanho fixo e a saída SEM metadados. Usa o sharp de verdade.
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { badgeImageLimits, cropSquare, defaultCrop, parseCrop } from "../domain/badge-image";
import { makeBadgeImage } from "./badge-image";

const RED = { r: 255, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 255 };

/** 400x200: metade esquerda vermelha, metade direita azul. */
async function halves() {
  const half = await sharp({ create: { width: 200, height: 200, channels: 3, background: BLUE } }).png().toBuffer();
  return sharp({ create: { width: 400, height: 200, channels: 3, background: RED } }).composite([{ input: half, left: 200, top: 0 }]);
}

async function make(input: Buffer, crop = defaultCrop) {
  const result = await makeBadgeImage(input, crop);
  if (!result.ok) throw new Error(result.reason);
  return result.webp;
}

/** [vermelho, azul, alfa] do pixel. */
async function pixel(webp: Buffer, x: number, y: number): Promise<[boolean, boolean, number]> {
  const { data, info } = await sharp(webp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at]! > 150, data[at + 2]! > 150, data[at + 3]!];
}

describe("cropSquare e parseCrop", () => {
  it("o zoom encolhe o quadrado e x/y andam no que sobra", () => {
    expect(cropSquare(400, 200, defaultCrop)).toEqual({ left: 100, top: 0, side: 200 });
    expect(cropSquare(400, 200, { zoom: 2, x: 100, y: 100 })).toEqual({ left: 300, top: 100, side: 100 });
    expect(cropSquare(1, 1, { zoom: 4, x: 50, y: 50 })).toEqual({ left: 0, top: 0, side: 1 });
  });

  it("campo ausente vale o padrão; fora da faixa invalida", () => {
    const form = (fields: Record<string, string>) => new Map(Object.entries(fields));
    expect(parseCrop(form({}))).toEqual(defaultCrop);
    expect(parseCrop(form({ zoom: "2.5", horizontal: "0", vertical: "100", giro: "270", formato: "redonda" }))).toEqual({ zoom: 2.5, x: 0, y: 100, rotate: 270, shape: "redonda" });
    for (const bad of [{ zoom: "0.5" }, { zoom: "9" }, { horizontal: "101" }, { vertical: "-1" }, { zoom: "1e1" }, { giro: "45" }, { formato: "estrela" }]) {
      expect(parseCrop(form(bad as unknown as Record<string, string>))).toBeNull();
    }
  });
});

describe("makeBadgeImage", () => {
  it("devolve WebP 256x256 leve, recortando onde foi pedido", async () => {
    const input = await (await halves()).png().toBuffer();
    const left = await make(input, { ...defaultCrop, x: 0 });
    const right = await make(input, { ...defaultCrop, x: 100 });
    const meta = await sharp(left).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["webp", 256, 256]);
    expect(left.length).toBeLessThanOrEqual(badgeImageLimits.maxOutputBytes);
    expect((await pixel(left, 128, 128)).slice(0, 2)).toEqual([true, false]);
    expect((await pixel(right, 128, 128)).slice(0, 2)).toEqual([false, true]);
  });

  it("gira antes de recortar: com 90 graus, a metade esquerda vai para cima", async () => {
    const turned = await make(await (await halves()).png().toBuffer(), { ...defaultCrop, rotate: 90, y: 0 });
    expect((await pixel(turned, 128, 20)).slice(0, 2)).toEqual([true, false]);
  });

  it("redonda: o canto fica transparente e o centro não", async () => {
    const round = await make(await (await halves()).jpeg().toBuffer(), { ...defaultCrop, shape: "redonda" });
    expect((await pixel(round, 1, 1))[2]).toBe(0);
    expect((await pixel(round, 128, 128))[2]).toBe(255);
  });

  it("NÃO leva EXIF, GPS, XMP nem ICC, e aplica a orientação do EXIF", async () => {
    const input = await (await halves())
      .withExif({ IFD0: { Artist: "Beltrano" }, IFD3: { GPSLatitudeRef: "S", GPSLatitude: "23/1 33/1 0/1" } })
      .withIccProfile("srgb")
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const webp = await make(input, { ...defaultCrop, y: 0 });
    const meta = await sharp(webp).metadata();
    expect([meta.exif, meta.icc, meta.xmp, meta.orientation]).toEqual([undefined, undefined, undefined, undefined]);
    expect(webp.includes(Buffer.from("Beltrano"))).toBe(false);
    // Orientação 6 = girar 90 graus à direita: a metade vermelha (esquerda) fica em cima.
    expect((await pixel(webp, 128, 20)).slice(0, 2)).toEqual([true, false]);
  });

  it("recusa o que não é imagem aceita e a imagem quebrada", async () => {
    expect(await makeBadgeImage(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), defaultCrop)).toEqual({ ok: false, reason: "type" });
    expect(await makeBadgeImage(Uint8Array.of(0xff, 0xd8, 0xff, 0, 0), defaultCrop)).toEqual({ ok: false, reason: "unreadable" });
  });
});
