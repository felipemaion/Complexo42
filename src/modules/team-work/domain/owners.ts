// Quem a tela oferece como responsável pela missão (ADR 0019 §2): os membros e, para quem conduz a equipe sem ser
// membro (só a coordenação), a própria pessoa (#684). O banco confere de novo (R15).
export function missionOwners(people: readonly { id: string; name: string | null; isMember: boolean }[], me: string, canRun: boolean, meLabel: string): { id: string; name: string | null }[] {
  const members = people.filter((p) => p.isMember).map((p) => ({ id: p.id, name: p.name }));
  if (!canRun || members.some((p) => p.id === me)) return members;
  return [...members, { id: me, name: meLabel }];
}
