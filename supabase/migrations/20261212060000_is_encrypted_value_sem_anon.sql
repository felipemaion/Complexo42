-- app.is_encrypted_value só confere o formato do valor cifrado, mas era a única função do schema app executável por
-- anon (EXECUTE padrão do Postgres para PUBLIC). Anon não grava em tabela nenhuma, então não precisa dela.
-- Fica com authenticated e service_role: ela roda nos CHECK das colunas *_enc com o privilégio de quem grava.
revoke execute on function app.is_encrypted_value(text, integer) from public, anon;
grant execute on function app.is_encrypted_value(text, integer) to authenticated, service_role;
