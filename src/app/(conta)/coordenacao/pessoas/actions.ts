"use server";
// A busca de pessoas (#23, #420) recebida por POST. Com nome ou e-mail, o resultado volta como estado da tela: o termo
// não vai para URL nem log. Sem termo, só há filtros não pessoais, e eles vão para a URL (dá para salvar a busca).
// Conforto, não segurança (R15): cada função do banco confere de novo quem pode.
import { notFound, redirect } from "next/navigation";
import { readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { parseSearchForm, searchQueryString } from "@/modules/skills";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { requireUserClient } from "@/server/auth/session";
import { searchAccess } from "./search-access";
import { loadSearch, type SearchData } from "./search-data";

export async function searchPeopleAction(_previous: SearchData | null, formData: FormData): Promise<SearchData> {
  const { user, client: authClient } = await requireUserClient();
  const access = searchAccess((await readCoordinationMenu(authClient, user.id)).waitlist, await readCoordinationScopes(authClient, user.id));
  if (!access.allowed) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const form = parseSearchForm(formData);
  const { filters, page, current, rest, total } = form;
  // Nome ou e-mail só para o gestor: para o coordenador de casa, o campo nem aparece, e um termo enviado à mão é ignorado.
  const q = access.byName ? form.q : undefined;
  if (!q) {
    const query = searchQueryString(filters);
    // Mesma URL de antes: o `v` força a tela a recomeçar e tirar o resultado de uma busca por texto anterior.
    const target = query === current ? [query, "v=1"].filter(Boolean).join("&") : query;
    redirect(`/coordenacao/pessoas?${target}`);
  }
  return loadSearch({ client, userId: user.id, access, filters, q, page, current, rest, total });
}
