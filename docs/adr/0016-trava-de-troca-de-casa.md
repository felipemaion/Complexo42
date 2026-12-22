# ADR 0016: Troca de casa (trava de 4 meses, substituída pela janela de transferência)

- **Status:** Aceito em 2026-11-27 (trava de 4 meses). **Revisado em 2026-11-28:** a janela de
  transferência substitui a trava (decisão do Felipe, a partir da reunião com o Cortez). **Revisado em
  2026-12-12 (#607):** a janela passa a seguir os ciclos da incubadora.
- **Data:** 2026-11-27; revisões 2026-11-28 e 2026-12-12
- **Refs:** issues #209, #302 e #607; ADR 0007, ADR 0008 §2, ADR 0011, ADR 0014.

## Decisão (vale desde 2026-11-28)

1. A troca de casa vem **de cima para baixo**: a **coordenação nacional abre uma janela de
   transferência**. Enquanto ela está aberta, o perfil mostra "Trocar de casa" a quem quiser
   (a tela de comparação das casas, #268). Fora da janela, a pessoa não troca sozinha.
2. A troca **não depende** da data do aceite do termo, do questionário nem da casa.
3. A **trava individual de 4 meses deixa de existir** (removida do código pela #302). Antes de definir a
   casa (tela de sugestão), "Escolher outra casa" continua livre.
4. A **coordenação nacional** troca a casa de qualquer pessoa a qualquer momento (decisão do Felipe,
   2026-11-28: **só a nacional**, não mais a coordenação com alcance de gestão sobre a pessoa;
   ajustado na #302: `coordination_set_house`). A delegação de **leitura** não vira poder de escrita.
5. Toda troca vai para o `audit_log` (`house_changed`, motivo `self` ou `coordination`); abrir e
   fechar a janela também.
6. Na lista e no resultado da coordenação aparecem a casa **sugerida** e a **escolhida** (vínculo
   aberto; vazia se ainda não aceitou), com destaque quando diferem, a data da escolha e se a troca
   foi da coordenação; filtro "escolheu outra casa" no banco (`coordination_other_house_results`),
   sobre todas as pessoas do alcance. Abrir o resultado continua auditado.

## Ciclos (desde 2026-12-12, #607)

7. A incubadora roda em **ciclos**, criados, iniciados, fechados e reabertos (para corrigir erro) pela
   coordenação nacional, por botão. Cada ciclo tem um **calendário opcional**: datas previstas de início e fim,
   que podem ser alteradas.
8. A **janela de troca** (de casa e de equipe) vai de **1 semana antes a 1 semana depois** do início do ciclo, e
   o **cadastro** abre **1 mês antes**. Com datas, as aberturas são calculadas (modo automático); sem datas, a
   nacional abre e fecha à mão. Em qualquer caso, a nacional pode forçar cada janela aberta ou fechada.
9. Na janela, o membro **pede** a troca de equipe; a coordenação aprova, recusa ou move a pessoa para onde
   quiser, inclusive sem pedido. Fora da janela, ninguém troca sozinho.
10. As equipes continuam **sem duração própria**: fechar um ciclo não encerra equipe.
11. Fora do período de cadastro, quem entra pela primeira vez vai para a espera, mesmo estando na lista
    de autorizados (#612). **Fora do período é sem ciclo aberto:** um ciclo aberto pela nacional conta como
    período aberto, mesmo sem datas, além do mês anterior ao início previsto (item 8). O fechamento forçado
    da janela pela nacional continua valendo (decisões de 2026-12-16). Quando o cadastro abre, quem está na
    lista e esperava só por isso entra sem análise (#701).

## Estado do código (a partir da #607)

Os ciclos ficam em `cycles` e as janelas em `cycle_windows` (uma linha, com o modo de cada janela:
automático, aberta ou fechada), que substitui a antiga `house_transfer_window` (aberta ou fechada, sem
datas). A janela que estava aberta virou "aberta"; a fechada virou automático, que, sem ciclo com data,
continua fechada. Só a coordenação nacional (gestor da raiz) mexe nos ciclos e nas janelas, e cada
mudança vai para o `audit_log` (`cycle_*`, `cycle_window_set`); os eventos antigos `house_window_opened` e
`house_window_closed` ficam no histórico. Detalhes em docs/MODELO_DADOS.md.
A tela é `/coordenacao/ciclos` (só a nacional): o ciclo em andamento, o próximo e o último fechado,
com as datas previstas e as datas das janelas automáticas, e o modo de cada janela. Fechar e reabrir pedem
confirmação, com o que vai acontecer escrito antes. O endereço antigo `/coordenacao/casas/janela` leva a ela.
`accept_house` recusa a troca de quem já tem casa aceita com a janela de troca fechada (`C7605`; `C7604` se a
casa mudou no meio da troca); a primeira escolha é livre. Saíram `house_members.locked_until`, o
gatilho, o `C7603` e os avisos de 4 meses (nenhuma data na tela). `coordination_set_house` passou a
exigir a coordenação nacional. Trocas (`moved`) não contam como "tirada pela coordenação" (`C7602`).
O item da área de novidades fica para a issue própria.
O pedido de troca de equipe fica em `team_swap_requests`: na janela, o membro numa equipe pede outra
equipe ativa da mesma região, ou "qualquer outra", sem texto livre, um pedido aberto por vez, e pode
desistir. Só a gestão (manager; não o líder de casa nem o monitor) com alcance sobre a equipe atual aprova, recusa ou move para outra equipe do
seu alcance, pelo mesmo caminho da tela de equipes. O pedido aberto expira quando a janela fecha (também o
de uma abertura anterior) e fecha
sozinho se a pessoa for movida por outro caminho. Tudo vai para o `audit_log` (`team_swap_*`). O membro
pede e acompanha em `/tarefas/troca-de-equipe` (o Início avisa com a janela aberta); a gestão decide na
tela de equipes.

O cadastro (#701, `20261222100000`) está aberto com um ciclo em andamento, mesmo sem datas, ou de 1 mês antes até o
início previsto do próximo (passou o início e o ciclo não foi iniciado: fecha). A abertura pela nacional libera quem
espera na hora; a abertura pelo calendário, na próxima visita de alguém que espera, que libera todos (não há agendador
no banco). Decisões técnicas da implementação:
- importar a lista com o cadastro fechado não libera ninguém: senão, reenviar a mesma lista furaria o período;
- a coordenação ainda pode liberar à mão, na fila, quem está **fora** da lista, com o cadastro aberto ou fechado;
- enquanto a raiz não tem gestor, a trava não vale, porque ninguém poderia abrir o cadastro.
A tela de ciclos mostra quantas pessoas da lista esperam o cadastro abrir; elas não entram na fila de liberação.

## Consequências

- Troca em massa, no começo de cada ciclo, em vez de trocas a qualquer hora; a pessoa precisa esperar
  a próxima janela. Com datas, a janela abre e fecha sozinha; forçada à mão, a nacional pode esquecê-la
  aberta: a tela da coordenação mostra o estado e o `audit_log` guarda quem mudou e quando.
- A pessoa tirada da casa pela coordenação continua sem voltar sozinha (ADR 0011).
- A chave e as perguntas do questionário não mudam aqui.
