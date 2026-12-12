// Papéis na equipe pela casa (#526, ADR 0011 item 7). Regras puras da tela: a leitura de `team_member_roles` e o que se
// oferece a cada membro. Quem decide é o banco (R15): nomeação nova só da casa que cumpre o papel; o cargo de antes da
// regra fica, marcado "fora da regra da casa", até alguém o trocar.
import { z } from "zod";

export const teamRoles = ["lead", "spokesperson", "researcher", "mediator", "militant"] as const;
export type TeamRole = (typeof teamRoles)[number];
/** O papel que a casa de alguém cumpre (`houses.team_role`), ou nulo. */
export type HouseRole = Exclude<TeamRole, "militant"> | null;

export type MemberRole = { teamRole: TeamRole; houseFits: boolean; houseRole: HouseRole };

const rows = z.array(
  z.object({
    profile_id: z.guid(),
    team_role: z.enum(teamRoles),
    house_fits: z.boolean(),
    house_role: z.enum(["lead", "spokesperson", "researcher", "mediator"]).nullable(),
  }),
);

/** As linhas de `team_member_roles`, por pessoa. Fora do formato: nulo (a tela não mostra papéis nem as escolhas). */
export function parseTeamMemberRoles(raw: unknown): Map<string, MemberRole> | null {
  const parsed = rows.safeParse(raw);
  if (!parsed.success) return null;
  return new Map(parsed.data.map((r) => [r.profile_id, { teamRole: r.team_role, houseFits: r.house_fits, houseRole: r.house_role }]));
}

/** O nome da casa que cumpre o papel (da config), para os textos "alguém de {house}". */
export function houseNameForRole(
  teamRole: Exclude<TeamRole, "militant">,
  houses: readonly { name: string; teamRole?: Exclude<TeamRole, "militant"> | undefined }[],
): string | null {
  return houses.find((h) => h.teamRole === teamRole)?.name ?? null;
}

/** Quem ocupa o cargo, se está fora da regra da casa e se há na equipe alguém da casa certa para escolher. */
export type RoleSlot = { holder: string | null; offRule: boolean; candidates: boolean };

export type TeamRolesView = {
  lead: RoleSlot;
  spokesperson: RoleSlot;
  canBeLead: (profileId: string) => boolean;
  canBeSpokesperson: (profileId: string) => boolean;
};

function slot(roles: ReadonlyMap<string, MemberRole>, role: "lead" | "spokesperson"): RoleSlot {
  const holder = [...roles.entries()].find(([, r]) => r.teamRole === role);
  const candidates = [...roles.values()].some((r) => r.houseRole === role && r.teamRole !== role);
  return { holder: holder?.[0] ?? null, offRule: holder ? !holder[1].houseFits : false, candidates };
}

export function teamRolesView(roles: ReadonlyMap<string, MemberRole>): TeamRolesView {
  const can = (role: "lead" | "spokesperson") => (profileId: string) => {
    const r = roles.get(profileId);
    return r !== undefined && r.houseRole === role && r.teamRole !== role;
  };
  return { lead: slot(roles, "lead"), spokesperson: slot(roles, "spokesperson"), canBeLead: can("lead"), canBeSpokesperson: can("spokesperson") };
}

/** Quem é `manager` num nível acima da equipe (o mesmo alcance do banco para nomear o porta-voz). Conforto da tela. */
export function managesAbove(managerPaths: readonly string[], teamPath: string): boolean {
  return managerPaths.some((path) => teamPath.startsWith(`${path}.`));
}
