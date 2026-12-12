// Escopos da coordenação (#540): cada papel ativo × unidade de quem está logado vira uma tela, com
// título e rota. Só conforto (R15): esconder ou mostrar uma tela não protege nada; cada tela continua
// perguntando ao banco (`app.can_*`). Regra pura: as linhas lidas e os rótulos entram por parâmetro.
import { lookupOwn } from "@/lib/lookup-own";

/** O tipo de tela. A ordem é a da lista: do escopo maior para o menor. */
export const coordinationScopeKinds = ["national", "state", "region", "monitoring", "house"] as const;
export type CoordinationScopeKind = (typeof coordinationScopeKinds)[number];

/** Um papel de `role_assignments`, com a unidade dele (`unit_types.key` em `typeKey`; arquivada: `units.status`). */
export type RoleAssignmentRow = {
  readonly id: string;
  readonly role: string;
  readonly houseKey: string | null;
  readonly revokedAt: string | null;
  readonly unit: {
    readonly id: string;
    readonly name: string;
    readonly typeKey: string;
    readonly stateCode: string | null;
    readonly isArchived: boolean;
  };
};

/** Uma delegação do questionário (`questionnaire_data_grants`), amarrada ao papel de gestor (ADR 0014). */
export type QuestionnaireGrantRow = { readonly roleAssignmentId: string; readonly revokedAt: string | null };

/** Títulos de `config/` (R17). `{unit}`: a UF no estado, o nome da unidade no resto; `{house}`: a casa. */
export type CoordinationScopeLabels = Readonly<Record<CoordinationScopeKind | "houseInUnit", string>>;

export type CoordinationScope = {
  readonly kind: CoordinationScopeKind;
  readonly unitId: string;
  readonly houseKey: string | null;
  readonly title: string;
  readonly href: string;
  /** A delegação do questionário vira um bloco dentro desta tela. */
  readonly hasQuestionnaireDelegation: boolean;
};

export type CoordinationScopeInput = {
  readonly assignments: readonly RoleAssignmentRow[];
  readonly grants: readonly QuestionnaireGrantRow[];
  readonly labels: CoordinationScopeLabels;
  /** Nome da casa na config; `null` se a casa não existe nela. */
  readonly houseName: (key: string) => string | null;
};

const BASE = "/coordenacao";

/** Troca `{chave}` pelos valores. Local para o domínio não puxar o index de outro módulo (que tem código do servidor). */
function fillText(template: string, values: Readonly<Record<string, string>>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, value), template);
}

/** Tipos de unidade com tela de gestor (`unit_types.key`, migration da estrutura da instância). */
const managerKindOfUnitType: Readonly<Record<string, CoordinationScopeKind>> = {
  national: "national",
  state: "state",
  region: "region",
};

type Draft = Omit<CoordinationScope, "hasQuestionnaireDelegation">;

function managerScope(row: RoleAssignmentRow, labels: CoordinationScopeLabels): Draft | null {
  const { unit } = row;
  const kind = lookupOwn(managerKindOfUnitType, unit.typeKey);
  if (kind === "national") return { kind, unitId: unit.id, houseKey: null, title: labels.national, href: `${BASE}/nacional` };
  if (kind === "state" && unit.stateCode) {
    const title = fillText(labels.state, { unit: unit.stateCode });
    return { kind, unitId: unit.id, houseKey: null, title, href: `${BASE}/estadual/${unit.stateCode.toLowerCase()}` };
  }
  if (kind === "region") {
    return { kind, unitId: unit.id, houseKey: null, title: fillText(labels.region, { unit: unit.name }), href: `${BASE}/regional/${unit.id}` };
  }
  return null;
}

function houseScope(row: RoleAssignmentRow, input: CoordinationScopeInput): Draft | null {
  if (!row.houseKey) return null;
  const house = input.houseName(row.houseKey);
  if (house === null) return null;
  const isRoot = row.unit.typeKey === "national";
  const title = fillText(isRoot ? input.labels.house : input.labels.houseInUnit, { house, unit: row.unit.name });
  return { kind: "house", unitId: row.unit.id, houseKey: row.houseKey, title, href: `${BASE}/casa/${row.houseKey}/${row.unit.id}` };
}

function monitoringScope(row: RoleAssignmentRow, labels: CoordinationScopeLabels): Draft {
  const title = fillText(labels.monitoring, { unit: row.unit.name });
  return { kind: "monitoring", unitId: row.unit.id, houseKey: null, title, href: `${BASE}/monitoria/${row.unit.id}` };
}

/**
 * Papéis fora desta lista (porta-voz até a #526, admin técnico, papel desconhecido) não têm tela.
 * O coordenador de casa de uma região é também monitor dela (#582, `app.effective_scopes` no banco).
 */
function scopesOf(row: RoleAssignmentRow, input: CoordinationScopeInput): Draft[] {
  if (row.role === "manager") return [managerScope(row, input.labels)].filter((draft) => draft !== null);
  if (row.role === "monitor") return [monitoringScope(row, input.labels)];
  if (row.role === "house_coordinator") {
    const house = houseScope(row, input);
    const monitoring = row.unit.typeKey === "region" ? monitoringScope(row, input.labels) : null;
    return [house, monitoring].filter((draft) => draft !== null);
  }
  return [];
}

/** As telas da coordenação de quem tem estes papéis, do escopo maior para o menor. */
export function coordinationScopes(input: CoordinationScopeInput): CoordinationScope[] {
  const delegated = new Set(input.grants.filter((grant) => grant.revokedAt === null).map((grant) => grant.roleAssignmentId));
  // Uma tela por destino: a monitoria da região pode vir do monitor nomeado e de cada casa coordenada ali.
  const byHref = new Map<string, CoordinationScope>();
  for (const row of input.assignments) {
    if (row.revokedAt !== null || row.unit.isArchived) continue;
    for (const draft of scopesOf(row, input)) {
      // A delegação marca só a tela do próprio papel, nunca a monitoria derivada do coordenador de casa.
      const ownScreen = row.role !== "house_coordinator" || draft.kind === "house";
      const hasQuestionnaireDelegation =
        (ownScreen && delegated.has(row.id)) || (byHref.get(draft.href)?.hasQuestionnaireDelegation ?? false);
      byHref.set(draft.href, { ...draft, hasQuestionnaireDelegation });
    }
  }
  const rank = (kind: CoordinationScopeKind) => coordinationScopeKinds.indexOf(kind);
  return [...byHref.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.title.localeCompare(b.title, "pt-BR"));
}
