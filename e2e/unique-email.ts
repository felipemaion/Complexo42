import { randomUUID } from "node:crypto";

/** E-mail fictício que não colide entre workers, projetos ou execuções (o `Date.now()` colidia). */
export function uniqueEmail(prefix: string): string {
  return `${prefix}.${randomUUID().slice(0, 8)}@exemplo.org`;
}
