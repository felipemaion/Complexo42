import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import {
  houseNameForRole,
  managesAbove,
  readManagerPaths,
  readTeam,
  readTeamRoles,
  teamMaxMembers,
  teamRolesView,
  teamVacancies,
  type RoleSlot,
} from "@/modules/teams";
import { teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { archiveTeamAction, removeMemberAction, setLeadAction, setSpokespersonAction } from "../actions";

export const metadata: Metadata = { title: instance.teams.title };

const errorKeys = ["invalid", "forbidden", "not_member", "wrong_house", "failed"] as const;
const doneKeys = {
  criada: "created",
  lider: "leadSet",
  "sem-lider": "leadRemoved",
  "porta-voz": "spokespersonSet",
  "sem-porta-voz": "spokespersonRemoved",
  removida: "removed",
  "nao-estava": "notInTeam",
} as const;

/** Uma linha do resumo de papéis: quem ocupa (e se está fora da regra da casa) ou por que a equipe está sem. */
function SlotLine({ label, slot, holderName, house, none, noCandidate, offRule }: {
  label: string;
  slot: RoleSlot;
  holderName: string | null;
  house: string;
  none: string;
  noCandidate: string;
  offRule: string;
}) {
  return (
    <div className="flex flex-col gap-1" data-testid="role-slot">
      <p className="text-lg">
        <span className="font-semibold">{label}:</span>{" "}
        {slot.holder ? holderName : <span className="text-ink-muted">{(slot.candidates ? none : noCandidate).replaceAll("{house}", house)}</span>}
      </p>
      {slot.offRule && <p className={noticeClass("info")}>{offRule.replaceAll("{house}", house)}</p>}
    </div>
  );
}

/** Contagem da URL (`n`, `r`): só dígitos e até 200 (o teto do banco); o resto vira 0. */
function count(raw: string | undefined): number {
  return raw !== undefined && /^\d{1,3}$/.test(raw) && Number(raw) <= 200 ? Number(raw) : 0;
}

// A equipe (#28, #29): membros, líder, tirar da equipe e arquivar. Equipe que a pessoa não enxerga (a RLS decide) ou que
// não está ativa dá 404. Conforto, não segurança (R15): cada função do banco confere o escopo de quem chama.
export default async function TeamPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ id: string }>; searchParams: Promise<{ erro?: string; ok?: string; n?: string; r?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const { id } = await params;
  const team = await readTeam(client, id, decryptField);
  if (!team) notFound();
  const query = await searchParams;
  const text = instance.teams;
  const error = errorKeys.find((key) => key === query.erro);
  const doneKey = Object.entries(doneKeys).find(([param]) => param === query.ok)?.[1];
  const added = query.ok === "adicionadas" ? count(query.n) : 0;
  const refused = query.ok === "adicionadas" ? count(query.r) : 0;
  const vacancies = teamVacancies(team.members.length);
  // Papéis pela casa (#526). Sem a leitura (falha), a tela segue como antes: o banco decide de qualquer jeito (R15).
  const [roles, managerPaths] = await Promise.all([readTeamRoles(client, team.id), readManagerPaths(client, user.id)]);
  const view = roles ? teamRolesView(roles) : null;
  // Só o manager acima da equipe nomeia o porta-voz (o banco confere): para os outros, o botão nem aparece.
  const canSetSpokesperson = view !== null && managesAbove(managerPaths, team.path);
  const nameOf = (id: string | null) => team.members.find((m) => m.profileId === id)?.name ?? text.detail.unnamed;
  const leadHouse = houseNameForRole("lead", instance.houses) ?? "";
  const spokespersonHouse = houseNameForRole("spokesperson", instance.houses) ?? "";
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{team.name}</h1>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {(doneKey || added > 0 || refused > 0) && (
        <div role="status" className="flex flex-col gap-2">
          {doneKey && <p className={noticeClass("success")}>{text.done[doneKey]}</p>}
          {added > 0 && <p className={noticeClass("success")}>{text.done.added.replace("{count}", String(added))}</p>}
          {refused > 0 && <p className={noticeClass("info")}>{text.done.refused.replace("{count}", String(refused))}</p>}
        </div>
      )}
      <Link href={teamWorkPath(team.id)} className={buttonClass("secondary", "md")}>
        {instance.teamWork.teamLink}
      </Link>
      {view && (
        <section aria-labelledby="team-roles" className={`${cardClass()} flex flex-col gap-3`} data-testid="team-roles">
          <h2 id="team-roles" className="text-xl font-bold">
            {text.detail.rolesTitle}
          </h2>
          <SlotLine
            label={text.detail.roleLabels.lead}
            slot={view.lead}
            holderName={nameOf(view.lead.holder)}
            house={leadHouse}
            none={text.detail.leadNone}
            noCandidate={text.detail.leadNoCandidate}
            offRule={text.detail.offRuleLead}
          />
          <SlotLine
            label={text.detail.roleLabels.spokesperson}
            slot={view.spokesperson}
            holderName={nameOf(view.spokesperson.holder)}
            house={spokespersonHouse}
            none={text.detail.spokespersonNone}
            noCandidate={text.detail.spokespersonNoCandidate}
            offRule={text.detail.offRuleSpokesperson}
          />
          <p className="text-base text-ink-muted" data-testid="roles-hint">
            {text.detail.rulesHint.replace("{leadHouse}", leadHouse).replace("{spokespersonHouse}", spokespersonHouse)}
            {!canSetSpokesperson && ` ${text.detail.spokespersonByAbove}`}
          </p>
        </section>
      )}
      <section aria-labelledby="team-members" className="flex flex-col gap-3">
        <h2 id="team-members" className="text-xl font-bold">
          {text.detail.membersTitle}
        </h2>
        {team.members.length === 0 ? (
          <p className="text-lg text-ink-muted">{text.detail.membersEmpty}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {team.members.map((member) => {
              const name = member.name ?? text.detail.unnamed;
              const role = roles?.get(member.profileId);
              const isSpokesperson = role?.teamRole === "spokesperson";
              const showLead = member.isLead || view === null || view.canBeLead(member.profileId);
              const showSpokesperson = canSetSpokesperson && (isSpokesperson || view.canBeSpokesperson(member.profileId));
              // Com o cargo ocupado, o botão diz que passa o cargo (troca, não acrescenta).
              const leadText = member.isLead ? text.detail.removeLead : view?.lead.holder ? text.detail.replaceLead : text.detail.makeLead;
              const spokespersonText = isSpokesperson
                ? text.detail.removeSpokesperson
                : view?.spokesperson.holder
                  ? text.detail.replaceSpokesperson
                  : text.detail.makeSpokesperson;
              return (
                <li key={member.profileId} className={`${cardClass()} min-w-0`} data-testid="team-member" data-person-id={member.profileId}>
                  <p className="text-lg font-bold break-words">
                    <Link href={`/pessoas/${member.profileId}`} className={textLinkClass()}>
                      {name}
                    </Link>
                    {!role && member.isLead && <span className="ml-2 text-base font-semibold text-ink-muted">({text.detail.leadLabel})</span>}
                  </p>
                  {role && (
                    <p className="flex flex-wrap items-center gap-2 text-base" data-testid="member-role" data-role={role.teamRole}>
                      <span className="font-semibold text-ink-muted">
                        {text.detail.roleLabels[role.teamRole]}
                        {role.houseRole && ` · ${houseNameForRole(role.houseRole, instance.houses) ?? ""}`}
                      </span>
                      {!role.houseFits && (
                        <span className="rounded-full bg-soft px-2 text-base font-semibold" data-testid="off-rule">
                          {text.detail.offRuleBadge}
                        </span>
                      )}
                    </p>
                  )}
                  <div className="flex min-w-0 flex-wrap gap-3">
                    {showLead && (
                      <form action={setLeadAction}>
                        <input type="hidden" name="equipe" value={team.id} />
                        <input type="hidden" name="pessoa" value={member.isLead ? "" : member.profileId} />
                        <button type="submit" className={buttonClass("secondary", "md")} aria-label={`${leadText}: ${name}`}>
                          {leadText}
                        </button>
                      </form>
                    )}
                    {showSpokesperson && (
                      <form action={setSpokespersonAction}>
                        <input type="hidden" name="equipe" value={team.id} />
                        <input type="hidden" name="pessoa" value={isSpokesperson ? "" : member.profileId} />
                        <button
                          type="submit"
                          className={buttonClass("secondary", "md")}
                          aria-label={`${spokespersonText}: ${name}`}
                        >
                          {spokespersonText}
                        </button>
                      </form>
                    )}
                    <form action={removeMemberAction}>
                      <input type="hidden" name="equipe" value={team.id} />
                      <input type="hidden" name="pessoa" value={member.profileId} />
                      <button type="submit" className={buttonClass("secondary", "md")} aria-label={`${text.detail.removeButton}: ${name}`}>
                        {text.detail.removeButton}
                      </button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-base text-ink-muted" data-testid="team-vacancies">
          {text.detail.vacancies.replace("{open}", String(vacancies)).replace("{max}", String(teamMaxMembers))}
        </p>
        {vacancies === 0 && <p className={noticeClass("info")}>{text.detail.full}</p>}
        <p className="text-base text-ink-muted">{text.detail.addHint}</p>
        <Link href="/coordenacao/pessoas" className={buttonClass("secondary", "md")}>
          {text.detail.addLink}
        </Link>
      </section>
      <section aria-labelledby="team-archive" className={cardClass()}>
        <h2 id="team-archive" className="text-xl font-bold">
          {text.detail.archiveTitle}
        </h2>
        {team.members.length === 0 ? (
          <form action={archiveTeamAction}>
            <input type="hidden" name="equipe" value={team.id} />
            <button type="submit" className={buttonClass("secondary", "md")}>
              {text.detail.archiveButton}
            </button>
          </form>
        ) : (
          <p className="text-base text-ink-muted">{text.detail.archiveHint}</p>
        )}
      </section>
      <Link href="/coordenacao/equipes" className={`${textLinkClass()} self-center`}>
        {text.detail.backLink}
      </Link>
    </PageShell>
  );
}
