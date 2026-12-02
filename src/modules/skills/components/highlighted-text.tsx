// O texto com o termo da busca destacado em <mark> (#406). Só apresentação; a regra é `highlightParts`.
import { highlightParts } from "../domain/skill-browse";

export function HighlightedText({ text, query }: Readonly<{ text: string; query: string }>) {
  return (
    <>
      {highlightParts(text, query).map((part, index) =>
        part.match ? (
          <mark key={index} className="rounded-sm bg-warning-soft px-0.5 text-ink">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}
