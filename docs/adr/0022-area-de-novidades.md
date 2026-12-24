# ADR 0022 — Área de novidades na tela inicial

- **Status:** Aceito (2026-12-12), pelo orquestrador.
- **Estende:** a tabela `news` (#307, 28/11), o ADR 0016 (trocas de casa e de equipe) e o ADR 0021
  (atividades). Issue #307.

## Contexto

A tela inicial já tinha três avisos, cada um com a sua regra:

- o cartão da atividade da Nacional por entregar (#527);
- a nota da troca de equipe dentro do cartão de equipes (#607);
- a seção "Novidades", com o cartão da janela de troca de casa e as novidades publicadas (`news`).

A issue pede uma área de "coisas novas para você ver" com três critérios:

- quem publica e o alcance (nacional, estado, casa);
- texto curto com data, que some depois de lido ou de vencer;
- sem dado pessoal e com RLS.

A tabela `news` já resolve a publicação por unidade, o texto curto e o arquivamento. Faltam duas coisas: o alcance de
casa e o "some depois de lido". A validade também era opcional, então novidades sem validade se acumulavam.

## Decisão

1. **Uma área e um modelo de item.** A seção "Novidades" vira a única área de avisos da tela inicial, no topo. Ela tem
   dois tipos de item, na mesma lista e no mesmo estilo:
   - **Derivados do estado**, sem linha no banco: somem quando o estado muda e não têm "marcar como lida". Vêm nesta
     ordem:
     1. a atividade da Nacional por entregar;
     2. a troca de equipe (pedido aguardando ou janela aberta);
     3. a janela de troca de casa aberta;
     4. os cursos abertos de outras casas que a pessoa ainda pode fazer (#746, ADR 0026 §11).
   - **Publicados** (`news`): os não lidos e no ar, os mais novos primeiro, até 5, cada um com "Marcar como lida".

   O cartão da Nacional e a nota da troca de equipe saem dos lugares de hoje e entram na área.
2. **Quem publica e o alcance.** Valem as regras do ADR 0021:
   - **Nacional e estado:** o gestor com escopo sobre a unidade, como já era.
   - **Casa:** o líder da casa (`house_coordinator`), só para a própria casa e na própria unidade. A coluna
     `news.house_key` é nula para a unidade inteira.
   - **Quem vê:** o membro ativo com vínculo na unidade ou abaixo dela e, na novidade de casa, quem é daquela casa
     (vínculo aceito).
   - **Monitor** não publica.
   - **Arquivar:** quem tem escopo de gestor sobre a unidade (moderação); na de casa, também o líder que pode publicá-la.
3. **Validade obrigatória:** 14 dias por padrão, 90 no máximo, contados da publicação. As novidades que já existem:
   - sem validade, recebem a publicação + 90 dias;
   - com mais de 90 dias, ficam em 90.
4. **Lida.** Os dados:
   - a tabela `news_reads` (pessoa, novidade, quando), uma linha por par;
   - a pessoa lê só as próprias linhas;
   - grava só `mark_news_read`, que confere se ela vê a novidade.

   Quando conta como lida:
   - só pelo botão "Marcar como lida";
   - abrir a tela inicial não conta e não grava nada.

   A trilha:
   - a leitura não vai para o `audit_log`: seria ruído e dado de comportamento;
   - publicar e arquivar continuam auditados.

   Os dados da pessoa:
   - nenhum campo pessoal novo; o vínculo pessoa–novidade está em `docs/MODELO_DADOS.md`;
   - vai na exportação (título e data);
   - some com a conta.

## Alternativas consideradas

- **Lida num cookie ou no `localStorage`.** Seria mais simples e não guardaria nada no banco. Foi descartada porque
  não sincroniza entre o celular e o computador e não dá para testar com RLS.
- **Lida ao abrir a tela.** Gravaria a cada carregamento e marcaria como lido o que a pessoa nem rolou para ver.
- **Uma área nova ao lado dos avisos de hoje.** Seriam três sistemas de aviso, cada um com a sua ordem e a sua regra de
  sumir. É o que a issue quer evitar.

## Entrega em partes

1. **Banco:**
   - `house_key`, a validade obrigatória e `news_reads`;
   - as funções `mark_news_read` e `unread_news`;
   - publicar, arquivar e listar com casa;
   - a exportação e os testes.
2. **Telas:**
   - a área única na tela inicial;
   - o alcance "Casa" e a validade no formulário de publicar;
   - "Marcar como lida";
   - capturas e parecer de UX.

## Consequências

- Todo aviso novo da tela inicial entra como item da área, derivado ou publicado, e não como bloco solto.
- O líder de casa ganha um canal com a própria casa, no mesmo modelo das atividades.
- A lista de não lidas mostra no máximo 5. Uma novidade lida não volta, mas a coordenação ainda a vê na lista de
  gestão até vencer ou ser arquivada.
