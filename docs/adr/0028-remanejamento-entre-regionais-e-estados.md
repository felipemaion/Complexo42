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

Um pedido feito pelo coordenador regional, para a autoridade aprovar depois, fica para uma issue separada.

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

## Alternativas consideradas

- **Mudar o município da pessoa:** falsificaria o endereço, que é dado pessoal da própria pessoa, e seria desfeito na
  próxima edição do perfil.
- **Redesenhar a cobertura:** move a área inteira, não uma pessoa.
- **Pedido e aprovação:** o fluxo de pedido do coordenador regional fica para depois. A decisão da reunião é que a
  autoridade faz o remanejamento.
- **Manter a pessoa na equipe antiga (equipe mista):** a equipe é montada na regional, e o remanejamento existe para a
  pessoa atuar na outra.

## Entrega em partes

1. Este ADR e o critério da issue.
2. Banco e servidor: a exceção e `app.home_unit` em tudo o que decide pela cobertura (o gatilho, `team_accepts`,
   `coverage_region_of`, `reallocate_state` e a prévia, a equipe mista, o mapa e `remove_team_member`);
   `relocate_person` com as barreiras;
   o arquivamento; a auditoria; a exportação; o MODELO_DADOS; pgTAP e a matriz de permissões.
3. A tela em `/coordenacao/pessoas`, o cartão de aviso e o E2E.

## Consequências

- A regional deixa de ser só uma função do endereço: com a exceção, ela é a escolha da coordenação.
- Os relatórios por regional, a visibilidade e o mapa contam a pessoa onde ela atua.
- Desfazer o remanejamento é remanejar de volta, também registrado.
