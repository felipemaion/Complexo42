// Portfólio por links (#70, ADR 0007 §5). Regras puras: validar o que a pessoa cola e decidir o que a tela mostra.
// A prévia é só do YouTube: do link sai apenas o id do vídeo, e o endereço do iframe é montado aqui.
import { z } from "zod";
import { normalizeSocialLink, socialLinkView } from "@/modules/profiles/domain/social";
import { EMBED_ORIGINS } from "@/lib/embed-origins";

export const maxPortfolioItems = 3;
export const portfolioTitleMaxLength = 80;
export const portfolioKinds = ["video", "image", "text", "other"] as const;
export type PortfolioKind = (typeof portfolioKinds)[number];
export const PORTFOLIO_PATH = "/conta/portfolio";
export const PORTFOLIO_FIELDS = { title: "titulo", url: "link", kind: "tipo", item: "item" } as const;

export type PortfolioItemInput = { title: string; url: string; kind: PortfolioKind };
export type PortfolioError = "title" | "link" | "kind" | "limit" | "failed";
export type LinkView = { href: string; text: string; embed: string | null };

const videoId = /^[A-Za-z0-9_-]{11}$/;
const watchHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"]);

/** O id do vídeo de um link do YouTube; `null` para qualquer outra coisa. */
export function youtubeVideoId(raw: string): string | null {
  const href = normalizeSocialLink(raw);
  if (href === null || !raw.trim().toLowerCase().startsWith("https://")) return null;
  const url = new URL(href);
  const [first, second, ...rest] = url.pathname.split("/").slice(1);
  let id: string | null | undefined = null;
  if (url.hostname === "youtu.be") id = second === undefined ? first : null;
  else if (watchHosts.has(url.hostname)) {
    if (first === "watch" && second === undefined) id = url.searchParams.get("v");
    else if ((first === "shorts" || first === "live" || first === "embed") && rest.length === 0) id = second;
  }
  return id && videoId.test(id) ? id : null;
}

/** O endereço do iframe: origem da lista fechada mais o id conferido, nunca o texto colado. */
export function embedUrl(id: string): string {
  return `${EMBED_ORIGINS[0]}/embed/${id}`;
}

/** O que a tela mostra de um link guardado; `null` se ele não passa mais na validação. */
export function linkView(stored: string): LinkView | null {
  const view = socialLinkView(stored);
  if (view === null || !stored.startsWith("https://")) return null;
  const id = youtubeVideoId(view.href);
  return { href: view.href, text: view.text, embed: id === null ? null : embedUrl(id) };
}

const titleSchema = z.string().trim().min(1).max(portfolioTitleMaxLength);

export function parsePortfolioItem(formData: FormData): { ok: true; item: PortfolioItemInput } | { ok: false; error: PortfolioError } {
  const title = titleSchema.safeParse(formData.get(PORTFOLIO_FIELDS.title));
  if (!title.success) return { ok: false, error: "title" };
  const raw = formData.get(PORTFOLIO_FIELDS.url);
  const url = typeof raw === "string" ? normalizeSocialLink(raw) : null;
  if (url === null) return { ok: false, error: "link" };
  const kind = z.enum(portfolioKinds).safeParse(formData.get(PORTFOLIO_FIELDS.kind));
  if (!kind.success) return { ok: false, error: "kind" };
  return { ok: true, item: { title: title.data, url, kind: kind.data } };
}
