/** Uma ação de formulário e os campos ocultos que ela lê (casa, unidade e pessoa, conforme a tela). */
export type FormAction = (data: FormData) => Promise<void>;

export function HiddenFields({ fields }: Readonly<{ fields: Readonly<Record<string, string>> }>) {
  return Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
}
