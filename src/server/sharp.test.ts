// No máximo duas conversões de imagem ao mesmo tempo no processo, foto e medalha somadas (#503, #500).
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { defaultCrop } from "@/modules/badges/domain/badge-image";
import { makeBadgeImage } from "@/modules/badges/server/badge-image";
import { makePhotoThumbnail } from "@/modules/profiles/server/photo-image";
import { maxImageConversions, withImageSlot } from "./sharp";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Ocupa uma vaga até `release` ser chamado. */
function hold() {
  let release = () => {};
  const done = withImageSlot(() => new Promise<void>((resolve) => (release = resolve)));
  return { done, release: () => release() };
}

describe("withImageSlot", () => {
  it("nunca roda mais que duas ao mesmo tempo, e todas terminam em ordem", async () => {
    let active = 0;
    let peak = 0;
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        withImageSlot(async () => {
          peak = Math.max(peak, ++active);
          await tick();
          active -= 1;
          order.push(n);
        }),
      ),
    );
    expect(peak).toBe(maxImageConversions);
    expect(order).toEqual([1, 2, 3, 4, 5]);
  });

  it("conversão que falha devolve a vaga", async () => {
    await Promise.all([1, 2, 3].map(() => expect(withImageSlot(() => Promise.reject(new Error("quebrou")))).rejects.toThrow("quebrou")));
    await expect(withImageSlot(async () => "ok")).resolves.toBe("ok");
  });

  it("a foto e a imagem de medalha esperam a mesma vaga", async () => {
    const input = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#123456" } }).png().toBuffer();
    const held = [hold(), hold()];
    let finished = 0;
    const both = [makePhotoThumbnail(input), makeBadgeImage(input, defaultCrop)].map((p) => p.then((r) => ((finished += 1), r)));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(finished).toBe(0);
    for (const slot of held) slot.release();
    expect((await Promise.all(both)).map((r) => r.ok)).toEqual([true, true]);
    await Promise.all(held.map((slot) => slot.done));
  });
});
