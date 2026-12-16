const defaultClass = "ms-1 rounded-full bg-primary px-2 text-sm text-on-primary";

/**
 * Contador de pendência (#591, #637, e as mensagens não lidas): some no zero. O número não depende só de cor e, com
 * `one`/`many`, o leitor de tela ouve o que ele é depois do texto visível (WCAG 2.5.3). A aba do cabeçalho passa a classe
 * dela (`TAB_BADGE_CLASS`), a mesma que o E2E do pior caso mede.
 */
export function CountBadge({ count, one, many, testId, className = defaultClass }: Readonly<{ count: number; one?: string; many?: string; testId?: string; className?: string }>) {
  if (count <= 0) return null;
  const what = count === 1 ? one : many;
  return (
    <>
      {" "}
      <span className={className} data-testid={testId}>
        {count > 99 ? "99+" : count}
      </span>
      {what && <span className="sr-only"> {what}</span>}
    </>
  );
}
