# ADR 0028 — Remanejamento de pessoas entre regionais e entre estados

- **Status:** Aceito (2026-12-18). Decisões de produto da reunião de 16/12 com os líderes. Exceção por pessoa, saída da
  equipe, remanejamento direto, exportação e aviso sem autor, decididos pelo gestor na #743. Papel na origem,
  arquivamento, escopo dos dois lados, tarefas e mapa, decididos pelo gestor na revisão do #754.
- **Estende:** ADR 0020 (regiões por cobertura). Issue #743.

## Contexto

A regional de cada pessoa vem do endereço: o município, ou o bairro, cai na cobertura de uma região (ADR 0020). Quando
a coordenação olhar os dados, a proporção entre casas vai variar por regional. Uma regional pode ter muitos espartanos
e poucos atenienses, e outra o contrário. Para equilibrar, a coordenação decide mover pessoas de uma regional para
outra. A pessoa continua morando onde mora e continua na mesma casa; muda a regional em que atua.

Na reunião de 16/12 ficou decidido:

- entre regionais do mesmo estado, quem autoriza é o coordenador estadual;
- entre estados, quem autoriza é a Nacional.

Hoje não há como registrar isso: a região sai sempre da cobertura, e uma mudança de cidade refaria o vínculo.

## Decisão

### 1. Uma exceção por pessoa, acima da cobertura

A tabela `profile_region_overrides` (`profile_id` pk, `unit_id`, `set_by`, `set_at`) guarda a unidade escolhida pela
autoridade, que pode ser uma região ou um estado ativo. A tabela tem RLS, sem política e com `revoke all`. A leitura e
a escrita passam por funções.

- `app.home_unit(pessoa)` devolve a exceção, se houver, ou a cobertura (`app.covering_unit`, com o estado como
  reserva).
- Tudo o que hoje decide a regional pela cobertura passa a usar `app.home_unit`, cada função recriada a partir da
  última versão:
  - o gatilho do município (`tg_join_state_unit`): mudar de cidade não desfaz o remanejamento;
  - `app.team_accepts`: a pessoa entra nas equipes da regional nova;
  - a visibilidade pela área (`app.coverage_region_of`, ADR 0020 §8): quem coordena a regional antiga deixa de ver a
    pessoa, e quem coordena a nova passa a ver, mesmo com ela numa equipe estadual;
  - a realocação ao redesenhar a cobertura (`app.reallocate_state`, ADR 0020 §5) e a prévia dela: quem tem exceção não
    é movido nem aparece como movido;
  - a marca de equipe mista (ADR 0020 §7): o remanejado não torna mista a equipe da regional nova;
  - a saída de equipe (`remove_team_member`): quem sai volta para a unidade da exceção, não para a da cobertura;
  - o mapa de membros (`member_map`): o remanejado conta na regional de destino. A regional antiga não o vê no
    mapa, e a nova o vê sem a localização, porque o endereço dele fica fora da área dela.
- A exceção vale até uma autoridade desfazer. Ela não expira e não cai quando a pessoa muda de cidade.
- Remanejar a pessoa de volta para a unidade da própria cobertura apaga a exceção.

### 2. Quem remaneja

`public.relocate_person(p_person, p_to)`, feito direto pela autoridade, sem pedido intermediário:

- **Entre regionais do mesmo estado, ou de volta ao estado:** o `manager` do estado, com escopo sobre a origem e o
  destino, ou a Nacional.
- **Entre estados:** só a Nacional (`manager` na raiz). O estado da origem e o do destino decidem se é entre estados.
- **Ninguém mais:** nem a própria pessoa, nem o líder de casa, nem o coordenador regional ou o monitor.
- **Ninguém remaneja a si mesmo:** seria uma autoconcessão de alcance (ADR 0002).

Barreiras:

- O destino precisa ser uma região ou um estado ativo, e diferente da unidade atual.
- Quem não está ativo, ou está sem vínculo territorial, não é remanejado.
- **Papel ativo na origem recusa o remanejamento** (22023): um líder de casa, um coordenador de equipe ou um monitor
  com papel na unidade de origem, ou abaixo dela, continuaria atuando onde já não está. A autoridade revoga o papel
  antes, e a mensagem diz qual papel impede.

O coordenador regional pode pedir, e a autoridade decide (§7).

### 3. O que acontece com a pessoa

- **Equipe:** a pessoa só sai da equipe atual se a equipe não a aceitar mais (`app.team_accepts` com a exceção nova).
  A equipe regional da regional antiga não a aceita, e ela sai. Uma equipe estadual que continua a aceitando, ou a
  nacional, fica, e o remanejamento muda só a área dela. Quando sai, o vínculo atual, de equipe ou de território, fecha
  com `left_reason = 'moved'` e `ended_by` = quem remanejou, e abre um vínculo na unidade nova. Um pedido de troca de
  equipe pendente fecha pelo gatilho que já existe.
- **Tarefas abertas na equipe que ela deixa:** seguem a saída de equipe que já existe (`app.release_team_work`, ADR 0019 §5). O
  fechamento do vínculo desatribui a pessoa das tarefas e das subtarefas em aberto, com o evento de sempre.
- **Casa e série:** não mudam, porque a casa é a mesma (a série recomeça só na troca de casa, #605).
- **Visibilidade:** quem coordena a regional nova, e o líder da casa nela, passam a ver a pessoa, e quem coordena a
  antiga deixa de ver. O vínculo e a área (`coverage_region_of` pelo `home_unit`) apontam para a regional nova.
  O `audit_log` da pessoa acompanha: o coordenador novo lê o `member_relocated`; o antigo não lê mais.

### 4. Região arquivada

Arquivar uma região (`tg_units_archive_with_coverage`) apaga as exceções que apontam para ela, e cada pessoa ganha um
`member_relocated` da região arquivada para a unidade da própria cobertura, com o ator do arquivamento. O arquivamento
já exige a região sem vínculo aberto e sem equipe ativa: quem tem a exceção está numa equipe estadual ou nacional e
continua nela, e a área volta a ser a da cobertura. Esvaziar a cobertura não apaga a exceção, porque a região continua
ativa.

### 5. Registro, aviso e exportação

- **Auditoria:** cada remanejamento grava `member_relocated` no `audit_log`, com quem autorizou (`actor_id`), quem foi
  remanejado (`target_id`), a origem (`from_unit_id`) e o destino (`to_unit_id`).
- **Aviso:** um cartão derivado na área de novidades da pessoa (ADR 0022), "Você agora atua em {unidade}.", com a data, lido
  do último `member_relocated` dela nos últimos 14 dias. O cartão não mostra quem remanejou: a decisão é da
  coordenação, não de alguém em particular.
- **Exportação:** o remanejamento entra em "Baixar meus dados" (`export_own_data`), com a origem, o destino e a data,
  sem quem autorizou.

### 6. Tela

Em `/coordenacao/pessoas`, no resultado da busca, a ação "Remanejar" aparece para quem pode remanejar aquela pessoa. Ela
abre um select das unidades de destino: o `manager` do estado vê as regionais do estado e o próprio estado; a Nacional
vê todas, agrupadas por estado. Depois vem a confirmação, que diz a pessoa, onde ela atua hoje e onde passa a atuar, se
ela sai da equipe atual (ou continua, se a equipe a aceita na unidade nova) e quantas tarefas abertas dela ali ficam
sem responsável (`relocation_preview`). O termo da tela e do aviso é "atua em".

### 7. O pedido do coordenador regional (#753)

O coordenador regional não remaneja, mas pede. A tabela `relocation_requests` guarda a pessoa, a origem, o destino, o
motivo, a situação, quem pediu e quem decidiu. Ela tem RLS, sem política e sem acesso direto.

- **Quem pede:** o `manager` da regional onde a pessoa atua, sem alcance sobre o estado (quem tem remaneja direto). Nem o
  monitor, nem o líder de casa, nem a própria pessoa. O destino é outra regional ativa, de qualquer estado.
- **Motivo** (decidido pelo gestor na #753): uma lista: equilibrar as casas, completar equipe, proximidade, a pessoa pediu,
  ou outro. "Outro" leva um texto de 3 a 120 letras, e a tela avisa para não incluir dado pessoal. O texto não vai para a
  auditoria.
- **Quem decide:** a mesma autoridade do §2. Dentro do estado, o coordenador estadual ou a Nacional; entre estados, só a
  Nacional. Aprovar passa pela confirmação da tela "Remanejar" e chama `relocate_person`, que confere tudo de novo. Se um
  papel na origem impede, o pedido continua pendente.
- **Um pendente por pessoa.** Ele expira em 14 dias, quem pediu pode cancelar, e fecha sozinho se deixou de valer (a pessoa
  foi remanejada direto, mudou de regional ou saiu, ou o destino foi arquivado). Sem tarefa agendada: as funções encerram
  os vencidos antes de agir.
- **A pessoa não vê o pedido pendente**, nem na exportação. Encerrado, ele sai em "Baixar meus dados" com origem,
  destino, motivo (com o texto de "outro"), situação e datas, sem quem pediu nem quem decidiu. Aprovado, ela vê o aviso de sempre (§5).
- **Quem pediu** vê os próprios pedidos e o resultado por 14 dias. Depois de aprovado, sem o nome: a pessoa já é de outra
  regional.
- **Auditoria:** `relocation_requested` (com o motivo), `relocation_request_approved`, `_refused`, `_cancelled`, `_expired`
  e `_closed`, com a pessoa como alvo, a origem e o destino.
- **Telas:** "Pedir remanejamento" na busca de pessoas, e `/coordenacao/remanejamentos`, com os pedidos a decidir e os
  feitos. A fila aparece em "Para fazer agora".

## Alternativas consideradas

- **Mudar o município da pessoa:** falsificaria o endereço, que é dado pessoal da própria pessoa, e seria desfeito na
  próxima edição do perfil.
- **Redesenhar a cobertura:** move a área inteira, não uma pessoa.
- **Só por pedido e aprovação:** a decisão da reunião é que a autoridade faz o remanejamento. O pedido (§7) é um caminho a
  mais, não uma etapa obrigatória.
- **Manter a pessoa na equipe antiga (equipe mista):** a equipe é montada na regional, e o remanejamento existe para a
  pessoa atuar na outra.

## Entrega em partes

1. Este ADR e o critério da issue.
2. Banco e servidor: a exceção e `app.home_unit` em tudo o que decide pela cobertura (o gatilho, `team_accepts`,
   `coverage_region_of`, `reallocate_state` e a prévia, a equipe mista, o mapa e `remove_team_member`);
   `relocate_person` com as barreiras;
   o arquivamento; a auditoria; a exportação; o MODELO_DADOS; pgTAP e a matriz de permissões.
3. A tela em `/coordenacao/pessoas`, o cartão de aviso e o E2E.
4. O pedido do coordenador regional (§7, #753).

## Consequências

- A regional deixa de ser só uma função do endereço: com a exceção, ela é a escolha da coordenação.
- Os relatórios por regional, a visibilidade e o mapa contam a pessoa onde ela atua.
- Desfazer o remanejamento é remanejar de volta, também registrado.
