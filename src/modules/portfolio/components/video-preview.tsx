"use client";
// Prévia "clique para carregar" (#70, ADR 0007 §5): antes do clique não há iframe e nada é pedido ao Google.
import { useState } from "react";
import { buttonClass } from "@/modules/ui";

export type VideoPreviewText = { previewTitle: string; loadPreview: string; previewNotice: string };

export function VideoPreview({ src, title, text }: { src: string; title: string; text: VideoPreviewText }) {
  const [loaded, setLoaded] = useState(false);
  if (!loaded) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-control border border-line p-3 text-center">
        <button type="button" onClick={() => setLoaded(true)} className={buttonClass("secondary")} aria-label={`${text.loadPreview}: ${title}`}>
          {text.loadPreview}
        </button>
        <p className="text-base text-ink-muted">{text.previewNotice}</p>
      </div>
    );
  }
  return (
    <iframe
      // O botão some ao carregar: o foco vai para a prévia, para quem usa teclado não voltar ao topo.
      ref={(frame) => frame?.focus()}
      src={src}
      title={`${text.previewTitle}: ${title}`}
      sandbox="allow-scripts allow-same-origin allow-presentation"
      referrerPolicy="strict-origin-when-cross-origin"
      allowFullScreen
      className="aspect-video w-full rounded-control border border-line"
    />
  );
}
