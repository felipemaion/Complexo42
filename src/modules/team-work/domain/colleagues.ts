// Colegas da equipe (#29): quem está HOJE na equipe, menos a própria pessoa, com o líder primeiro e o resto pelo nome.
// Quem só aparece citado numa tarefa antiga (saiu da equipe, ou é da coordenação) não é colega. O contato não passa por
// aqui: cada colega tem o link do perfil, onde "ver contato" segue a regra do ADR 0010 (só o que a pessoa autorizou para
// a equipe, e só enquanto os dois estão nela).

export type Colleague = { id: string; name: string | null; isLead: boolean };

export function colleagues(people: ReadonlyArray<Colleague & { isMember: boolean }>, me: string): Colleague[] {
  return people
    .filter((p) => p.isMember && p.id !== me)
    .map(({ id, name, isLead }) => ({ id, name, isLead }))
    .sort((a, b) => Number(b.isLead) - Number(a.isLead) || (a.name ?? "￿").localeCompare(b.name ?? "￿", "pt-BR") || a.id.localeCompare(b.id));
}
