type Props = Readonly<
  | {
      /** Nome da região para leitor de tela (o título da tabela). */
      label: string;
      labelledBy?: never;
      children: React.ReactNode;
    }
  | {
      /** Ou o `id` do título visível que já nomeia a tabela, para não repetir o texto (#540). */
      labelledBy: string;
      label?: never;
      children: React.ReactNode;
    }
>;

/**
 * Tabela larga no celular (#324): rola dentro da própria caixa, sem rolar a página de lado. A região é
 * focável e tem nome, para quem usa teclado conseguir rolar (axe: scrollable-region-focusable).
 */
export function TableScroll({ label, labelledBy, children }: Props) {
  return (
    <div role="region" aria-label={label} aria-labelledby={labelledBy} tabIndex={0} className="table-scroll max-w-full overflow-x-auto rounded-card border border-line bg-surface p-4 shadow-card sm:p-6">
      {children}
    </div>
  );
}
