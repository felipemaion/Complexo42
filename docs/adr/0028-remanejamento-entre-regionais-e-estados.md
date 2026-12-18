# ADR 0028 — Remanejamento de pessoas entre regionais e entre estados

- **Status:** Aceito (2026-12-18). Decisões de produto da reunião de 16/12 com os líderes. Exceção por pessoa, saída da
  equipe, remanejamento direto, exportação e aviso sem autor, decididos pelo gestor na #743.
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
- O gatilho do município (`tg_join_state_unit`) e `app.team_accepts` passam a usar `app.home_unit`. Assim, mudar de
  cidade não desfaz o remanejamento, e a pessoa pode entrar nas equipes da regional nova.
- A exceção vale até uma autoridade desfazer. Ela não expira e não cai quando a pessoa muda de cidade.
- Remanejar a pessoa de volta para a unidade da própria cobertura apaga a exceção.

### 2. Quem remaneja

`public.relocate_person(p_person, p_to)`, feito direto pela autoridade, sem pedido intermediário:

- **Entre regionais do mesmo estado, ou de volta ao estado:** o `manager` do estado, ou a Nacional.
- **Entre estados:** só a Nacional (`manager` na raiz).
- **Ninguém mais:** nem a própria pessoa, nem o líder de casa, nem o coordenador regional ou o monitor.

O destino precisa ser uma região ou um estado ativo, e diferente da unidade atual. Quem não está ativo, ou está sem
vínculo territorial, não é remanejado.

Um pedido feito pelo coordenador regional, para a autoridade aprovar depois, fica para uma issue separada.

### 3. O que acontece com a pessoa

- **Equipe:** a pessoa sai da equipe atual, porque a equipe é da regional antiga. O vínculo atual, de equipe ou de
  território, fecha com `left_reason = 'moved'` e `ended_by` = quem remanejou, e abre um vínculo na unidade nova. Um
  pedido de troca de equipe pendente fecha pelo gatilho que já existe.
- **Casa e série:** não mudam, porque a casa é a mesma (a série recomeça só na troca de casa, #605).
- **Visibilidade:** quem coordena a regional nova, e o líder da casa nela, passam a ver a pessoa. Quem coordena a
  antiga deixa de ver. Isso já sai do vínculo, como em qualquer mudança de unidade.

### 4. Registro, aviso e exportação

- **Auditoria:** cada remanejamento grava `member_relocated` no `audit_log`, com quem autorizou (`actor_id`), quem foi
  remanejado (`target_id`), a origem (`from_unit_id`) e o destino (`to_unit_id`).
- **Aviso:** um cartão derivado na área de novidades da pessoa (ADR 0022), "Você agora faz parte da {regional}", lido
  do último `member_relocated` dela nos últimos 14 dias. O cartão não mostra quem remanejou: a decisão é da
  coordenação, não de alguém em particular.
- **Exportação:** o remanejamento entra em "Baixar meus dados" (`export_own_data`), com a origem, o destino e a data,
  sem quem autorizou.

### 5. Tela

Em `/coordenacao/pessoas`, no resultado da busca, a ação "Remanejar" aparece para quem pode remanejar aquela pessoa. Ela
abre um select das unidades de destino: o `manager` do estado vê as regionais do estado e o próprio estado; a Nacional
vê todas, agrupadas por estado. Depois vem a confirmação.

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
2. Banco e servidor: a exceção, `app.home_unit` no gatilho e em `team_accepts`, `relocate_person`, a auditoria, a
   exportação, o MODELO_DADOS, pgTAP e a matriz de permissões.
3. A tela em `/coordenacao/pessoas`, o cartão de aviso e o E2E.

## Consequências

- A regional deixa de ser só uma função do endereço: com a exceção, ela é a escolha da coordenação.
- Os relatórios por regional contam a pessoa onde ela atua.
- Desfazer o remanejamento é remanejar de volta, também registrado.
