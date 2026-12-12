// "Reportar problema" (#604). Regras puras: o que se guarda da tela e a validação do formulário. O banco confere de
// novo (RLS, tamanho, limite de envios).
import { z } from "zod";

export const problemReportMaxLength = 1000;
const routeMaxLength = 200;

/** Nomes dos campos do formulário. */
export const PROBLEM_REPORT_FIELDS = { route: "rota", message: "mensagem" } as const;
/** A fila de triagem (só o tech_admin). */
export const PROBLEM_REPORTS_PATH = "/conta/relatos";

export type ProblemReport = { route: string; message: string };
export type ProblemReportError = "invalid" | "rate_limited" | "failed";
export type ProblemReportState =
  | { status: "idle" }
  | { status: "done" }
  /** `retryInMinutes`: só no limite, quando o banco informa quanto falta. */
  | { status: "error"; error: ProblemReportError; draft: string; retryInMinutes?: number };

// Um trecho que identifica alguém ou é credencial: uuid, e-mail ou um código longo com dígito (token).
const identifier = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|.*(?:@|%40).*|(?=.*\d)[A-Za-z0-9_.~=-]{20,})$/i;

/** Só o caminho, sem query string, fragmento nem identificadores. `null` se não for um caminho do app. */
export function sanitizeRoute(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.split(/[?#]/, 1)[0] ?? "";
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  const clean = path
    .split("/")
    .map((segment) => (identifier.test(segment) ? "[id]" : segment))
    .join("/");
  return clean.length <= routeMaxLength ? clean : null;
}

const formSchema = z.object({
  route: z.string().max(2000),
  message: z.string().trim().min(1).max(problemReportMaxLength),
});

export function parseProblemReport(formData: FormData): { ok: true; report: ProblemReport } | { ok: false; error: "invalid" } {
  const parsed = formSchema.safeParse({
    route: formData.get(PROBLEM_REPORT_FIELDS.route),
    message: formData.get(PROBLEM_REPORT_FIELDS.message),
  });
  const route = parsed.success ? sanitizeRoute(parsed.data.route) : null;
  if (!parsed.success || route === null) return { ok: false, error: "invalid" };
  return { ok: true, report: { route, message: parsed.data.message } };
}
