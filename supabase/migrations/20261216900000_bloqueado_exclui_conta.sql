-- Bloqueado que exclui a conta (#703, decisão da #130, opção A; ADR 0008 §1): quem foi bloqueado e exclui a conta sai da
-- lista de autorizados e, se voltar, cai na espera. Nada dela fica guardado: nem marca de bloqueio, nem HMAC.
--
-- `public.delete_own_account(p_email_hmac)`: a mesma exclusão de `delete_own_account()` (#18; reautenticação recente,
-- cascata, `account_deleted`), numa transação só com a retirada da lista. O HMAC é do e-mail da sessão, calculado no
-- servidor do app (`auth.getUser()` + a chave do servidor, como em `resolve_access`); o banco não tem a chave e não
-- confere que é o e-mail da conta, mas sem a chave ninguém calcula o HMAC de outro e-mail, e nenhuma função devolve HMAC.
-- A retirada só acontece se a conta de quem chama está `blocked`: a exclusão de conta não bloqueada não mexe na lista
-- (quem sai por vontade própria e volta continua autorizado). Formato inválido: a lista fica como está e a exclusão
-- segue. Se a exclusão falhar (login antigo, PT401), a retirada volta junto.
create function public.delete_own_account(p_email_hmac text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is not null
    and p_email_hmac ~ '^[0-9a-f]{64}$'
    and exists (select 1 from public.profiles as p where p.id = caller and p.access_status = 'blocked')
  then
    delete from public.access_allowlist where email_hmac = p_email_hmac;
  end if;
  perform public.delete_own_account();
end;
$$;

comment on function public.delete_own_account(text) is
  'Exclui a própria conta; se ela está bloqueada, tira o HMAC do e-mail da sessão da lista de autorizados (#703, ADR 0008 §1).';

revoke execute on function public.delete_own_account(text) from public, anon;
grant execute on function public.delete_own_account(text) to authenticated;

notify pgrst, 'reload schema';
