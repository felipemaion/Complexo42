// As habilidades de uma pessoa em chips, por grupo (#406): no perfil, na página da pessoa e nos resultados da
// busca da coordenação. Só apresentação. `highlight` põe à frente, em destaque, as que a busca pediu.
import { groupSkills } from "../domain/skill-browse";

type Skill = { id: string; name: string; category: string };

type Props = {
  skills: readonly Skill[];
  /** Ids a destacar (as habilidades buscadas), que vêm primeiro em cada grupo. */
  highlight?: readonly string[];
  /** Sem os títulos dos grupos (cartões compactos de resultado). */
  compact?: boolean;
};

const chip = "inline-flex min-h-9 items-center rounded-full border px-3 py-1 text-base break-words";

export function SkillChips({ skills, highlight = [], compact = false }: Readonly<Props>) {
  const first = (a: Skill, b: Skill) => Number(highlight.includes(b.id)) - Number(highlight.includes(a.id));
  const ordered = [...skills].sort(first);
  const list = (items: readonly Skill[]) => (
    <ul className="flex flex-wrap gap-2">
      {items.map((skill) => {
        const isHighlighted = highlight.includes(skill.id);
        return (
          <li
            key={skill.id}
            data-testid="skill-chip"
            className={`${chip} ${isHighlighted ? "border-primary-ink bg-soft font-semibold" : "border-line bg-surface"}`}
          >
            {skill.name}
          </li>
        );
      })}
    </ul>
  );
  if (compact) return <div data-testid="skill-chips">{list(ordered)}</div>;
  return (
    <div className="flex flex-col gap-3" data-testid="skill-chips">
      {groupSkills([...skills].sort((a, b) => a.category.localeCompare(b.category, "pt-BR"))).map((group) => (
        <div key={group.category} className="flex flex-col gap-1">
          <p className="text-base font-semibold text-ink-muted break-words">{group.category}</p>
          {list([...group.skills].sort(first))}
        </div>
      ))}
    </div>
  );
}
