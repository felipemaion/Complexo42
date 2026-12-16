// Quem a tela oferece como responsável pela missão (ADR 0019 §2): os membros e, para quem conduz a equipe sem ser
// membro (só a coordenação), a própria pessoa (#684). O banco confere de novo (R15).
export function missionOwners(people: readonly { id: string; name: string | null; isMember: boolean }[], me: string, canRun: boolean, meLabel: string): { id: string; name: string | null }[] {
  const members = people.filter((p) => p.isMember).map((p) => ({ id: p.id, name: p.name }));
  if (!canRun || members.some((p) => p.id === me)) return members;
  return [...members, { id: me, name: meLabel }];
}

type OwnerLabels = { noOne: string; unnamed: string; you: string; coordination: string };

/** O responsável no cartão da missão: quem coordena sem ser membro se reconhece, e fora da lista é "Coordenação" (#690). */
export function ownerName(people: readonly { id: string; name: string | null; isMember: boolean }[], ownerId: string | null, me: string, labels: OwnerLabels): string {
  if (ownerId === null) return labels.noOne;
  const found = people.find((p) => p.id === ownerId);
  if (ownerId === me && !found?.isMember) return labels.you;
  return found ? (found.name ?? labels.unnamed) : labels.coordination;
}
