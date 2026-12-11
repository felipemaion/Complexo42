import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import { COORDINATION_PATH } from "@/modules/access";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { BrazilMapSvg, StateCoordinationPicker, isStateCode, livesOutside, readStateCoordination, type StatePickerItem } from "@/modules/regions";
import { noticeClass, PageShell } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { fill, shortDate } from "../casas/format";
import { nameStateCoordinatorAction, revokeStateCoordinatorAction } from "./actions";

export const metadata: Metadata = { title: instance.coordination.states.title };

type Query = { uf?: string; retirado?: string; erro?: string };

// Coordenação estadual pelo mapa do Brasil (#541). Só a coordenação nacional vê a tela, por duas travas: o escopo
// nacional da navegação, antes de ler, e a própria leitura, que devolve null a quem não é nacional. Nomear e retirar
// continuam decididos pelo banco: `grant_role_by_email` e a RLS de `role_assignments` (R15).
export default async function StatesPage({ searchParams }: Readonly<{ searchParams: Promise<Query> }>) {
  const { client, user } = await requireUserClient();
  const scopes = await readCoordinationScopes(client, user.id);
  if (!scopes?.some((scope) => scope.kind === "national")) redirect(COORDINATION_PATH);
  const query = await searchParams;
  const text = instance.coordination.states;
  const rows = await readStateCoordination(client, user.id);
  if (!rows) redirect(COORDINATION_PATH);
  const states: StatePickerItem[] = rows.map((state) => ({
    ...state,
    coordinators: state.coordinators.map((person) => {
      const name = person.name ?? text.noName;
      return {
        ...person,
        name,
        since: fill(text.since, { data: shortDate(person.grantedAt) }),
        removeLabel: fill(text.removeLabel, { nome: name, estado: state.name }),
        confirm: fill(text.confirmRemove, { nome: name, estado: state.name }),
        // S4: só a UF que a RLS já mostrou junto com o nome; nenhuma leitura a mais.
        outside: person.homeState && livesOutside(person.homeState, state.code) ? fill(text.livesOutside, { uf: person.homeState }) : null,
      };
    }),
  }));
  const error = query.erro === "forbidden" || query.erro === "failed" ? text.errors[query.erro] : null;
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {query.retirado === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.removed}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      <StateCoordinationPicker
        states={states}
        initialCode={isStateCode(query.uf) ? query.uf : null}
        text={text}
        actions={{ name: nameStateCoordinatorAction, revoke: revokeStateCoordinatorAction }}
      >
        <BrazilMapSvg />
      </StateCoordinationPicker>
    </PageShell>
  );
}
