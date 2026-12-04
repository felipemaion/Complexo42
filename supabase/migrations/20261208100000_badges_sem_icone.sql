-- Limpeza do expand/contract da #503 (#507): sai o que ficou só para o app anterior ao #506. Roda depois que a imagem
-- do #506 está no ar e um deploy seguinte rodou, para a volta atrás também cair numa imagem que não usa o ícone.

-- 1. A assinatura antiga do create_badge, que gravava o ícone.
drop function public.create_badge(uuid, text, text, text);

-- 2. As funções do perfil sem `icon` (mudar o retorno exige recriar).
drop function public.my_badges();
drop function public.public_profile_badges(uuid);

create function public.my_badges()
returns table (award_id uuid, badge_id uuid, name text, description text, unit_name text, seq integer, awarded_at timestamptz, reason text, shown boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.id, b.name, b.description, u.name, a.seq, a.awarded_at, a.reason, a.shown
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = (select auth.uid())
    and a.revoked_at is null
    and app.is_active_member()
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

create function public.public_profile_badges(p_id uuid)
returns table (award_id uuid, badge_id uuid, name text, description text, unit_name text, seq integer, awarded_at timestamptz, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.id, b.name, b.description, u.name, a.seq, a.awarded_at, a.reason
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = p_id
    and a.revoked_at is null
    and a.shown
    and (select auth.uid()) is not null
    and app.is_active_member()
    and app.is_active_profile(p_id)
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

comment on function public.my_badges() is 'As próprias medalhas ativas, com a escolha de mostrar, na ordem do perfil (#37).';
comment on function public.public_profile_badges(uuid) is
  'Medalhas que o perfil mostra a quem está ativo (#37): sem revogada, oculta, motivo de revogação nem autor.';

revoke execute on function public.my_badges(), public.public_profile_badges(uuid) from public, anon;
grant execute on function public.my_badges(), public.public_profile_badges(uuid) to authenticated;

-- 3. A coluna (o check de lista fechada e o grant de coluna saem junto com ela).
alter table public.badges drop column icon;
