// Quem, além da coordenação, vê as habilidades e o portfólio (#305, ADR 0007 §5.1). Quem decide é o banco
// (`app.can_view_profile_item`); aqui só a leitura do formulário e das linhas.
export const profileItems = ["skills", "portfolio"] as const;
export type ProfileItem = (typeof profileItems)[number];
export const itemScopes = ["none", "team_house", "members"] as const;
export type ItemScope = (typeof itemScopes)[number];
export type ItemVisibility = Record<ProfileItem, ItemScope>;

export const ITEM_VISIBILITY_PATH = "/conta/visibilidade";
export const ITEM_VISIBILITY_FIELDS = { item: "item", scope: "publico" } as const;
/** Parâmetro da tela que diz como foi a última gravação. */
export const ITEM_VISIBILITY_STATUS_PARAM = "escolha";

const itemOf = (raw: unknown): ProfileItem | undefined => profileItems.find((item) => item === raw);
const scopeOf = (raw: unknown): ItemScope | undefined => itemScopes.find((scope) => scope === raw);

/** Sem linha vale `none`; valor desconhecido também, para nunca mostrar mais aberto do que está. */
export function itemVisibilityFromRows(rows: readonly { item: string; scope: string }[]): ItemVisibility {
  const visibility: ItemVisibility = { skills: "none", portfolio: "none" };
  for (const row of rows) {
    const item = itemOf(row.item);
    if (item) visibility[item] = scopeOf(row.scope) ?? "none";
  }
  return visibility;
}

export function parseItemVisibilityForm(form: FormData): { item: ProfileItem; scope: ItemScope } | null {
  const item = itemOf(form.get(ITEM_VISIBILITY_FIELDS.item));
  const scope = scopeOf(form.get(ITEM_VISIBILITY_FIELDS.scope));
  return item && scope ? { item, scope } : null;
}

export function parseItemVisibilityStatus(raw: unknown): "salva" | "erro" | null {
  return raw === "salva" || raw === "erro" ? raw : null;
}
