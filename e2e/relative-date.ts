// Prazos dos E2E contados a partir de hoje: data fixa vira passado e o teste passa a exercitar outra coisa.

/** `AAAA-MM-DD`, daqui a `days` dias. */
export function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** `AAAA-MM-DD` como a tela mostra: `DD/MM/AAAA`. */
export const dateBr = (iso: string): string => iso.split("-").toReversed().join("/");
