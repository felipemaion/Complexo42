# LGPD e segurança

> Não é parecer jurídico. Os pontos marcados **[jurídico]** precisam de validação.

## 1. Princípio: "se invadirem, que não tenham nada pra roubar"

Na prática, isso vira quatro camadas:

1. **Não coletar:** só os campos de `MODELO_DADOS.md`. Sem CPF, endereço ou data de nascimento.
2. **Não expor:** RLS negada por padrão; o WhatsApp só aparece para quem precisa.
3. **Não acumular:** exclusão real da conta; retenção limitada; sem exportações soltas.
4. **Não guardar segredos no lugar errado:** nada de chave no repositório nem no navegador.

### Decisões que materializam isso

- **ADR 0003:** nome, WhatsApp, redes e mensagens ficam **cifrados** (AES-256-GCM), com a chave fora do
  banco. Um dump do banco não identifica ninguém.
- **ADR 0002:** cada monitor e gestor vê só o seu escopo (equipe, UF, nacional), com
  ver contato auditado.
- **ADR 0005:** cada uso do código é uma instância separada (outro banco, outras chaves);
  a base da Academia nunca é compartilhada com outra instância.

## 2. LGPD — checklist

| Item | Como atendemos |
|---|---|
| Base legal | Consentimento (art. 7º, I) ao entrar [jurídico]. Tela `/termo` antes do perfil: caixa desmarcada, botão só habilita depois de marcar; o aceite (versão e data) fica na conta, em `consent_acceptances`, com auditoria, e o banco só deixa gravar o perfil de quem aceitou a versão vigente; versão nova pede novo aceite. Baixar os dados e excluir a conta funcionam sem aceite (#11) |
| Finalidade | Organizar alunos em equipes e ações da Academia. Texto no termo |
| Minimização | Lista fechada de campos + checagem no CI |
| Transparência | Página "Seus dados": o que guardamos, por quê e quem vê |
| Acesso e portabilidade | Botão "Baixar meus dados" (JSON) na Conta, junto do termo aceito (`/conta/termo`), só com os dados de quem pede, auditado e limitado a 5 por hora (#20; detalhes em `MODELO_DADOS.md`) |
| Respostas do questionário (#256) | **Finalidade:** comparar casas na troca de casa (o que se espera em cada uma, a partir das respostas da própria pessoa). **Retenção:** só a última resposta válida; um novo resultado a substitui e um resultado decidido pela coordenação a apaga; nada de histórico. **Exclusão:** some com a conta (cascata) junto do resultado. **Exportação:** entram em "Baixar meus dados" (`respostasGuardadas`, decifradas só no servidor). **Acesso:** cifradas (AES-256-GCM, AAD com o id da pessoa), coluna sem leitura pela API; a coordenação não vê respostas individuais; nunca vão ao log. O termo geral menciona a guarda; o do questionário ainda precisa (texto do Cortez: decisão do orquestrador/Felipe). **[jurídico]** falta parecer sobre notas dos eixos e respostas guardadas serem dado sensível (art. 11): #643. **Uso na troca de casa (#268):** o servidor lê, decifra e usa só para montar o "o que se espera" da própria pessoa; sem elas, a tela mostra só o gráfico, sem expectativas. Nada chega ao navegador além do texto e da intensidade. |
| Totem do questionário (#303, ADR 0014 revisão de 28/11) | **Finalidade:** a medalha do totem, ao lado do brasão da casa, que dá o "tom" da pessoa dentro da casa. **Quem vê:** todo membro logado (decisão de 28/11); as notas dos eixos e as respostas seguem internas. **Guarda:** cifrado (AES-256-GCM, AAD com o id da pessoa); só o servidor decifra e entrega ao navegador o código. **Acesso:** a função `member_totems` devolve a membro ativo só o id e o valor cifrado de pessoas ativas; um membro ativo pode obter o texto cifrado de outros pela API, o que é aceito porque o totem é visível a todos e não se decifra sem a chave. **Exportação e exclusão:** como o resto do resultado. O termo geral diz que o totem é visto pelos membros; o do questionário ainda precisa [decisão do orquestrador/Felipe]. |
| Medalhas recebidas (#34) | **Finalidade:** reconhecer feitos. **Guarda:** qual medalha, quando, quem concedeu e a justificativa (texto livre público, sem dado pessoal). **Quem vê:** a própria pessoa e monitor ou gestor da unidade da medalha. **Saída:** apaga com a conta; entra em "Baixar meus dados". |
| Pontos (#32, ADR 0006, revisão de 2026-12-22) | **Finalidade:** acompanhar a participação em cursos e atividades. **Guarda:** valor, origem, casa creditada e data, sem texto livre. **Quem vê:** a própria pessoa e o monitor ou gestor acima dela; o líder de casa, só o creditado à casa dele; sem ranking individual. **Saída:** entra em "Baixar meus dados"; com a conta excluída, o lançamento fica sem dono. |
| Foto do perfil (#308, ADR 0006 revisão 2026-11-28) | **Finalidade:** a coordenação reconhecer a pessoa na vida real. **Guarda:** só uma miniatura (~256 px, WebP, ~20 KB), sem EXIF e sem o original. **Regras:** foto da própria pessoa, real, estilo 3x4, sem anime nem imagem de IA; é **opcional** por ora; a coordenação confere conversando com a pessoa (sem fluxo de moderação no sistema). **Quem vê:** só membros logados. **Consentimento:** envio por ato da pessoa, com aviso; ela troca ou remove quando quiser. **Exclusão:** some com a conta e entra em "Baixar meus dados". **Chave:** o envio fica desligado (`profile.photoEnabled`) até o termo v2 (#311) cobrir a foto; limite de 10 envios por hora e de 2 MB. Dado biométrico (art. 5º, II) só se a foto for usada para identificar a pessoa por máquina, o que não fazemos [jurídico: confirmar]. |
| Habilidades e portfólio (#305, ADR 0007 §5.1) | **Quem vê:** quem já vê a pessoa pelo escopo; equipe e casa, ou todo membro ativo, só se a pessoa abrir. **Padrão:** fechado. A leitura é de uma pessoa por vez, sem listagem em massa. |
| Formação e atividade profissional (#304) | **Finalidade:** encaixar a pessoa num eixo da casa e achar quem pode ajudar. **Opcional**, cifrada, e vista só pela própria pessoa e pela coordenação do escopo; fora do perfil público. Entra em "Baixar meus dados" e some com a conta. |
| Eliminação | Botão "Excluir minha conta" (#18): apaga na hora a conta (`auth.users`), o perfil, o contato e os vínculos, com confirmação escrita e login de no máximo 10 minutos (conferido no banco), sem `service_role`; preserva só a contagem anônima de ações e um `account_deleted` sem dado pessoal. Detalhes e regra para tabelas novas em `MODELO_DADOS.md` |
| Menores | Só maiores de 18 no piloto (decisão de 2026-12-16); jurídico a confirmar |
| Dado sensível | Uma lista de membros de um movimento político pode indicar opinião política (art. 5º, II) [jurídico] |
| Controlador e encarregado | Definir quem é [?] |
| Incidente | Plano em `SECURITY.md`; comunicação à ANPD em prazo razoável (art. 48) |
| Operadores | Supabase e a hospedagem: verificar a região dos dados e os termos (transferência internacional, art. 33) [jurídico] |

### Provas de que o dado pessoal só existe cifrado (#155)
- **pgTAP `colunas_cifradas`:** toda coluna `*_enc` de `public` e `app` tem um CHECK com `app.is_encrypted_value`, e nenhuma coluna de dado pessoal (nome, WhatsApp, redes, bairro, formação, atividade, foto, e-mail) existe sem `_enc` ou `_hmac`. Coluna nova sem o CHECK reprova no CI.
- **Varredura no "Staging de mentira"** (`scripts/staging-ci/varredura.sh`): depois do E2E, o nome, o WhatsApp e o e-mail digitados não podem estar em nenhuma coluna de nenhuma tabela (o e-mail só em `auth.*`), e todo valor `*_enc` tem a forma cifrada. Só SQL no container, sem dump; a saída traz `esquema.tabela.coluna`, nunca o valor.
- **Exportar e excluir** (mesmo job): a 2ª pessoa do E2E baixa os próprios dados (o arquivo traz o nome dela e nada da coordenação), exclui a conta pela interface, e a varredura roda de novo: nome, WhatsApp e e-mail dela não podem estar em coluna nenhuma, `auth.*` inclusive.
- **Exceção conhecida:** o perfil do Google em `auth.*` (ADR 0003, tabela de riscos residuais).

## 3. Modelo de ameaças (resumo)

| Ameaça | Controle |
|---|---|
| Leitura direta da API do Supabase com a chave pública | RLS em todas as tabelas + teste no CI que **falha se existir tabela sem RLS** |
| Aluno lê dados de outro aluno | Testes pgTAP por política ("usuário A não lê B") |
| Aluno se promove a admin | Papéis só em `role_assignments`, concedidos de cima para baixo (ADR 0002) + teste |
| Monitor ou gestor acessa fora do seu escopo | Funções `app.can_*` em todas as políticas + matriz de testes de permissão |
| Dump do banco ou backup vazado | Nome, WhatsApp e redes cifrados; chave só nos secrets da hospedagem (ADR 0003) |
| Monitor copia contatos em massa | Contato fora da listagem; "ver contato" auditado; exportação só por administrador e sem WhatsApp |
| Base da Academia reaproveitada em outro uso | Instâncias separadas: banco, chaves e domínio próprios (ADR 0005) |
| Avaliação reservada vazada ou usada para disputa interna | Cifrada; lê quem avaliou (só a que deu) e a coordenação estadual e nacional, auditado; desligada até parecer jurídico (ADR 0007 §4) |
| Portfólio usado para injetar conteúdo | Sem upload; prévia só de domínios de lista fechada com `frame-src` restrito; demais links como link comum (ADR 0007 §5) |
| Segredo commitado | gitleaks no CI + `.gitignore` + rotação de chaves |
| Conta de admin roubada | MFA obrigatório nas contas do GitHub, Supabase e hospedagem; no máximo 3 admins |
| Injeção (XSS) via redes sociais ou "feitos" | Escape padrão do React; proibido `dangerouslySetInnerHTML`; links só `https://` e com `rel="noopener noreferrer"` |
| Cadastro em massa por robô | Lista de autorizados: quem não está nela fica em espera (ADR 0008 §1, #26); rate limit do Auth por IP e de e-mails por hora (`supabase/config.toml` e `GOTRUE_RATE_LIMIT_*`, #9); regra de rate limit da Cloudflare em `/auth/v1/*` (ADR 0009 §6) |
| Sessão roubada por script injetado | Cookie de sessão `httpOnly`, `SameSite=Lax` e `Secure`; não há cliente Supabase no navegador (#9) |
| Token do link mágico em histórico, `Referer` ou log | O GET de `/auth/confirmar` o move para um cookie `HttpOnly` de 10 minutos preso à rota e redireciona para o endereço limpo; o formulário leva só o nonce desse cookie, e o POST é recusado se outra aba ou outro site o tiver trocado; a rota manda `Referrer-Policy: strict-origin`. O primeiro GET ainda leva o token na URL: o log de acesso da borda não deve guardar a query (#422) |
| Link de login usado para mandar a pessoa a outro site | Destino pós-login só por caminho interno (`safeNextPath`, #9); mensagens de erro só por código conhecido |
| Senha opcional (ADR 0018): sequestro prévio da conta, força bruta, senha fraca ou vazada, senha em log | Senha só definida por quem já está logado (`updateUser`); `/auth/v1/signup` responde 404 no Kong e `/token`, `/recover`, `/otp`, `/user` só atendem o app (404 vindo de fora, `deploy/kong.test.sh`); política de 12 a 72 bytes com lista local e HIBP no GoTrue; mesma mensagem para senha errada, e-mail sem conta e e-mail não confirmado; Turnstile conferido antes de cada tentativa; troca exige a senha atual ou a sessão de recuperação, e reautenticação se a sessão tem mais de 24 h; o acesso segue por `requireUser` e pela lista de autorizados depois de qualquer login; o log leva só o código do erro, nunca a senha nem o e-mail |
| Token de uso único (link do e-mail, `code`, tokens de sessão) vazando na URL do login | O destino pós-login (`next`) leva só o caminho, nunca query nem fragmento; caminhos de link antigo (`/verify`, `/callback`, ...) e `/entrar` com credencial na query viram `/entrar?erro=legacy_link` sem ecoar nada; lista central de parâmetros de credencial em `src/server/auth/routes.ts`; o log do app registra só códigos, nunca URL nem query de auth (#231) |
| Planilha exportada vazando | Exportação só por administradores, sem WhatsApp, com registro no `audit_log` |
| Dependência maliciosa | Dependabot; regra R9 (justificar toda dependência); `npm ci` com lockfile |
| Voluntário com acesso a produção | Voluntários **não** têm acesso a produção; usam o Supabase local com dados fictícios |

## 4. Controles operacionais

- MFA obrigatório na organização ou conta do GitHub, no Supabase e na hospedagem.
- Chaves de produção: só os mantenedores, como *secrets* da hospedagem.
- Backups da produção: dump diário cifrado com `age` (a chave privada fica fora do servidor),
  7 diários e 4 semanais (o mais antigo com menos de 4 semanas), cópia no Google Drive e restauração testada todo mês.
  O staging não tem backup, por decisão: não guarda dado real. Ver OPERACAO.md, "Backup cifrado
  e restauração (#84)".
- Revisão de acessos mensal: quem é admin ou coordenador.
