-- Seed da instância piloto (issue #46, ADR 0008 §2). Só dados fictícios do ambiente LOCAL:
-- nenhuma pessoa, nenhum papel. Roda no `supabase db reset` e no `supabase start`.
--
-- A estrutura e o catálogo fixos (tipos de unidade, raiz nacional, casas, habilidades) vêm da
-- migration `..._estrutura_instancia.sql`, que também vai ao servidor. Aqui fica só a árvore de
-- exemplo abaixo da raiz: estado → região (incubadora) → equipes (ADR 0011: as casas são
-- nacionais, fora da árvore). Os rótulos exibidos vêm de `unit_types.label` (R17).

-- Insere uma unidade abaixo do pai indicado pelo `path`; o trigger calcula o `path` dela.
create function pg_temp.seed_unit(
  p_type text, p_parent text, p_slug text, p_name text, p_state char(2) default null
)
returns void
language sql
as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, p.id, p_slug, p_name, p_state, p_slug::extensions.ltree
  from public.unit_types as t
  left join public.units as p on p.path = p_parent::extensions.ltree
  where t.key = p_type;
$$;

-- Os estados (sp, mg e os demais) já vêm da migration `20261128230000_estados_da_instancia.sql` (#365): as
-- regiões abaixo se penduram neles.

select pg_temp.seed_unit('region', 'br.sp', 'abc', 'Incubadora ABC');
select pg_temp.seed_unit('region', 'br.sp', 'zona_leste', 'Incubadora Zona Leste');
select pg_temp.seed_unit('region', 'br.mg', 'central', 'Incubadora Central');

select pg_temp.seed_unit('team', 'br.sp.abc', 'equipe_1', 'Equipe 1');
select pg_temp.seed_unit('team', 'br.sp.abc', 'equipe_2', 'Equipe 2');
select pg_temp.seed_unit('team', 'br.sp.zona_leste', 'equipe_1', 'Equipe 1');
select pg_temp.seed_unit('team', 'br.mg.central', 'equipe_1', 'Equipe 1');

-- Modelo de missão de exemplo (ADR 0025): "Campanha de doação de sangue", na raiz, para todas as esferas e sem dono:
-- não aparece em "Meus modelos" de ninguém, e a gestão nacional o arquiva se não servir.
with tmpl as (
  insert into public.mission_templates (title, description, anchor_unit_id)
  select 'Campanha de doação de sangue',
    'Uma campanha para levar a turma a doar sangue: local, pré-requisitos, material e divulgação.', u.id
  from public.units as u where u.path = 'br'::extensions.ltree
  returning id
),
spheres as (
  insert into public.mission_template_spheres (template_id, sphere)
  select tmpl.id, s from tmpl, unnest(array['national', 'state', 'regional', 'monitor', 'house', 'team_lead', 'team']) as s
),
tasks as (
  insert into public.mission_template_tasks (template_id, position, title, description, start_offset_days, due_offset_days)
  select tmpl.id, t.position, t.title, t.description, t.start_offset, t.due_offset
  from tmpl, (values
    (1, 'Escolher o local', 'Hemocentro ou coleta móvel, com data e horário combinados.', 0, 7),
    (2, 'Levantar pré-requisitos', 'O que quem vai doar precisa saber antes.', 0, 5),
    (3, 'Preparar material', 'Peças para divulgar, com os pré-requisitos.', 8, 14),
    (4, 'Divulgar nas redes', 'Publicar o material e lembrar perto da data.', 15, 28)
  ) as t(position, title, description, start_offset, due_offset)
  returning id, position
),
deps as (
  insert into public.mission_template_dependencies (template_id, task_id, depends_on)
  select tmpl.id, t.id, b.id
  from tmpl, tasks as t join tasks as b on (t.position, b.position) in ((3, 1), (3, 2), (4, 3))
)
insert into public.mission_template_items (template_task_id, position, title)
select t.id, i.position, i.title
from tasks as t join (values
  (2, 1, 'Idade e peso mínimos'), (2, 2, 'Documento com foto'), (2, 3, 'Alimentação antes de doar'),
  (2, 4, 'Intervalo entre doações'), (2, 5, 'Impedimentos temporários'),
  (3, 1, 'Cartaz'), (3, 2, 'Post para as redes'), (3, 3, 'Texto com os pré-requisitos'),
  (4, 1, 'Instagram'), (4, 2, 'Facebook'), (4, 3, 'WhatsApp'), (4, 4, 'X'), (4, 5, 'TikTok')
) as i(task_position, position, title) on i.task_position = t.position;

-- Versão do termo do questionário de exemplo (config/questionnaire.example.json). Uma versão só
-- é aceita se estiver aqui (ADR 0008 §2.1, #76); na instância real, a do arquivo instalado
-- entra por migration.
insert into app.questionnaire_term_versions (version) values ('termo-exemplo-1');

-- Chave de assinatura do resultado do questionário (ADR 0014), SÓ DE DESENVOLVIMENTO: a mesma de
-- .env.example e do playwright.config.ts. Em produção o seed não roda: a chave é instalada por
-- quem opera (docs/OPERACAO.md).
insert into app.server_secrets (name, value)
values ('questionnaire_signing_key', 'YWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWE=');
