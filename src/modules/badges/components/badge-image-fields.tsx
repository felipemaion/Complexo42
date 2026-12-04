"use client";
// Escolha e recorte da imagem da medalha (#503), sem biblioteca: controles nativos (teclado e leitor de tela de
// graça), prévia num canvas e arrastar como atalho. O que sai daqui é só a sugestão (zoom, posição, giro, formato):
// o servidor recebe o arquivo e faz o recorte ele mesmo. Sem JavaScript, os controles ainda são enviados; falta a prévia.
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { fieldClass } from "@/modules/ui";
import { badgeImageFields as field, badgeImageLimits as limits, badgeRotations, badgeShapes, cropSquare, defaultCrop, type BadgeCrop } from "../domain/badge-image";

export type BadgeImageText = {
  chooseLabel: string;
  warning: string;
  previewLabel: string;
  previewHint: string;
  zoomLabel: string;
  xLabel: string;
  yLabel: string;
  rotateLabel: string;
  rotations: Record<`${BadgeCrop["rotate"]}`, string>;
  shapeLabel: string;
  shapes: Record<BadgeCrop["shape"], string>;
};

/** A imagem já girada, para recortar dela. */
function turn(image: HTMLImageElement, rotate: number): HTMLCanvasElement {
  const sideways = rotate % 180 !== 0;
  const canvas = document.createElement("canvas");
  canvas.width = sideways ? image.naturalHeight : image.naturalWidth;
  canvas.height = sideways ? image.naturalWidth : image.naturalHeight;
  const context = canvas.getContext("2d");
  if (context) {
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate((rotate * Math.PI) / 180);
    context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  }
  return canvas;
}

const clamp = (value: number) => Math.min(100, Math.max(0, value));

export function BadgeImageFields({ text, idPrefix = "badge-image" }: Readonly<{ text: BadgeImageText; idPrefix?: string }>) {
  const [crop, setCrop] = useState<BadgeCrop>(defaultCrop);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ pointer: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, limits.size, limits.size);
    if (!image) return;
    const turned = turn(image, crop.rotate);
    const { left, top, side } = cropSquare(turned.width, turned.height, crop);
    context.save();
    if (crop.shape === "redonda") {
      context.beginPath();
      context.arc(limits.size / 2, limits.size / 2, limits.size / 2, 0, 2 * Math.PI);
      context.clip();
    }
    context.drawImage(turned, left, top, side, side, 0, 0, limits.size, limits.size);
    context.restore();
  }, [image, crop]);

  function choose(file: File | undefined) {
    setImage(null);
    setCrop(defaultCrop);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const loaded = new Image();
    loaded.onload = () => {
      URL.revokeObjectURL(url);
      setImage(loaded);
    };
    loaded.onerror = () => URL.revokeObjectURL(url);
    loaded.src = url;
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const from = drag.current;
    if (!from || !image || from.pointer !== event.pointerId) return;
    const sideways = crop.rotate % 180 !== 0;
    const width = sideways ? image.naturalHeight : image.naturalWidth;
    const height = sideways ? image.naturalWidth : image.naturalHeight;
    const { side } = cropSquare(width, height, crop);
    const scale = side / event.currentTarget.getBoundingClientRect().width;
    // Arrastar a imagem para a direita mostra o que está à esquerda: o recorte anda para trás.
    const next = (value: number, delta: number, size: number) => (size > side ? clamp(value - (delta * scale * 100) / (size - side)) : value);
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    setCrop((now) => ({ ...now, x: next(now.x, dx, width), y: next(now.y, dy, height) }));
  }

  const slider = (name: "zoom" | "x" | "y", label: string, min: number, max: number, step: number, shown: string) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${idPrefix}-${name}`} className="text-lg font-bold">
        {label}
      </label>
      <div className="flex items-center gap-3">
        <input
          id={`${idPrefix}-${name}`}
          name={field[name]}
          type="range"
          min={min}
          max={max}
          step={step}
          value={name === "zoom" ? crop.zoom : Math.round(crop[name])}
          aria-valuetext={shown}
          onChange={(event) => setCrop((now) => ({ ...now, [name]: Number(event.target.value) }))}
          className="min-h-11 w-full"
        />
        <span aria-hidden="true" className="w-14 text-right text-base tabular-nums">
          {shown}
        </span>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <p id={`${idPrefix}-warning`} className="text-base">
        {text.warning}
      </p>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${idPrefix}-file`} className="text-lg font-bold">
          {text.chooseLabel}
        </label>
        <input
          id={`${idPrefix}-file`}
          name={field.file}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required
          aria-describedby={`${idPrefix}-warning`}
          onChange={(event) => choose(event.target.files?.[0])}
          className={fieldClass()}
        />
      </div>
      <p className="text-base text-ink-muted">{text.previewHint}</p>
      <canvas
        ref={canvas}
        width={limits.size}
        height={limits.size}
        role="img"
        aria-label={text.previewLabel}
        data-testid="badge-preview"
        data-ready={image ? "true" : "false"}
        className="h-48 w-48 touch-none self-center rounded-control border border-line"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      />
      {slider("zoom", text.zoomLabel, 1, limits.maxZoom, 0.1, `${crop.zoom.toLocaleString("pt-BR")}×`)}
      {slider("x", text.xLabel, 0, 100, 1, `${Math.round(crop.x)}%`)}
      {slider("y", text.yLabel, 0, 100, 1, `${Math.round(crop.y)}%`)}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${idPrefix}-rotate`} className="text-lg font-bold">
          {text.rotateLabel}
        </label>
        <select
          id={`${idPrefix}-rotate`}
          name={field.rotate}
          value={crop.rotate}
          onChange={(event) => setCrop((now) => ({ ...now, rotate: Number(event.target.value) as BadgeCrop["rotate"] }))}
          className={fieldClass()}
        >
          {badgeRotations.map((rotation) => (
            <option key={rotation} value={rotation}>
              {text.rotations[`${rotation}`]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${idPrefix}-shape`} className="text-lg font-bold">
          {text.shapeLabel}
        </label>
        <select
          id={`${idPrefix}-shape`}
          name={field.shape}
          value={crop.shape}
          onChange={(event) => setCrop((now) => ({ ...now, shape: event.target.value as BadgeCrop["shape"] }))}
          className={fieldClass()}
        >
          {badgeShapes.map((shape) => (
            <option key={shape} value={shape}>
              {text.shapes[shape]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
