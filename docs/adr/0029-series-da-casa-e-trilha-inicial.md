# ADR 0029 — Séries da casa e trilha da série inicial

- **Status:** Aceito (2026-12-24). O gestor aprovou o dado pessoal novo, com nova versão do termo, e mudou pontos
  do texto original. Os PRs #775, #777 e #778 ainda precisam segui-los.
- **Estende:** ADR 0011 (casas), ADR 0016 (ciclos) e ADR 0027 (links das redes). Issues #605 e #762; #763 e #764 ficam para
  depois.

## Contexto

Reuniões de 16/12 (líderes de casa) e 21/12 (casa de Atenas):

- as séries são **D** (preliminar, cerca de um mês, fora do ciclo), **C**, **B** e **A**; todos começam na D;
- o **líder de casa** autoriza a passagem e **pode rebaixar**; quem tem experiência pode entrar direto na B, por avaliação;
- **ninguém muda de série no meio do ciclo**;
- quem troca de casa recomeça na D;
- na D a pessoa cria cinco redes com o mesmo @ e a mesma foto e informa os links (quem não criou perfil novo justifica),
  escolhe **3 de 6 colunas** e entrega uma **análise de uma página** sobre a forma de um vídeo;
- quem não cumpre a D não entra no ciclo e tem mais três meses;
- **equipe e colaboração só a partir da B**;
- metas de seguidores: mil por rede para ir à B e 5 mil para ir à A (não se decidiu se são obrigatórias nem como comprovar);
- o módulo teatral é obrigatório, inclusive para quem entra direto na B (o efeito da falta está no §2);
- a C tem tempo mínimo de um ou dois ciclos (sem decisão).

A estrutura foi apresentada só para Atenas.

## Decisão

### 1. Série é da pessoa no vínculo de casa

Cada pessoa tem um vínculo de casa aberto por vez (`house_members`, ADR 0011), e a série se prende a ele. Trocar de casa
abre outro vínculo, que começa na primeira série, sem gatilho nem cópia.

- As séries, a ordem, os nomes e **quais casas têm séries** ficam na config (R17). O banco espelha as chaves em funções, e
  um teste compara as duas.
- `series_events` (`house_member_id`, `from_level`, `to_level`, `reason`, `actor_id`, `created_at`) é a única tabela. A
  série atual é o `to_level` do último evento; sem evento, a primeira da lista. Não há linha por pessoa para preencher
  nem migração de quem já é membro.
- Toda mudança vai também para o `audit_log`.

### 2. Quem muda

`app.can_manage_series(pessoa)`: o **líder da casa** da pessoa, numa unidade que a alcança (`app.leads_person`), ou o
gestor nacional. **Ninguém muda a própria série.** O líder de casa também tem série: a dele é conferida e mudada por um
líder da mesma casa em nível acima ou, se não houver, pelo gestor nacional. Para subir alguém, o líder **pode pedir** que
um líder acima confira; não é obrigatório. A mudança é por `set_series(p_person, p_level, p_reason)`, com motivo
de uma **lista fechada** da config, sem texto livre:

| Movimento | Motivos | Regra no banco |
|---|---|---|
| D para C | cumpriu a trilha | todos os itens confirmados (§4) |
| Ingresso direto na B | avaliação do líder | só a partir da D, e só para quem **nunca saiu dela** neste vínculo |
| Subir (C para B, B para A) | cumpriu os critérios | um degrau, só entre ciclos |
| Rebaixar | não cumpriu as entregas; faltou ao módulo; outro | qualquer degrau abaixo, a qualquer momento |

Até a trilha existir (parte 3), a saída da D para a C é decisão do líder, com o mesmo motivo.

Com ciclo em andamento (ADR 0016), o líder **pode rebaixar a qualquer momento**, mas **subir de C, B ou A só entre
ciclos**. Sair da D continua permitido, porque a D é fora do ciclo. Quem sai dela depois do início de um ciclo participa a partir
do seguinte: a informação vem da data do evento comparada ao `started_at` do ciclo em andamento. O líder de casa também
tem série.

**Volta à D** (rebaixamento): a trilha recomeça vazia, com prazo novo (§4), e a saída é de novo só para a C,
com todos os itens confirmados.

A presença no módulo teatral (#764) **não trava sozinha**: quem cria a missão define o limite de faltas, registra e
decide. O banco não confere presença nem seguidores; o líder julga no motivo "cumpriu os critérios" ou "avaliação".

### 3. Quem vê

A própria pessoa e quem pode mudar a série dela. Monitor, gestor de estado ou de região, colegas e outras casas não veem.
Pela auditoria também não: `series_changed` entra nas exceções de `app.can_read_audit`, que por padrão deixaria quem
acompanha a pessoa ler o evento. Em "Baixar meus dados" saem a mudança, o motivo e a data, **sem quem mudou**, como no
remanejamento (ADR 0028).

### 4. Trilha da série inicial

Uma atividade (ADR 0021) não serve: o prazo dela é um só para todos os que a recebem, o da D é de cada pessoa, e a
resposta não guarda texto. A trilha tem tabelas próprias, presas ao vínculo de casa:

- `series_trail_items` (`house_member_id`, `item`, `status`, `return_reason`, `columns`, `analysis_enc`,
  `profile_reason`, `delivered_at`, `confirmed_by`, `confirmed_at`), um item por linha;
- `series_trail_links` (`house_member_id`, `network`, `url_enc`).

Itens (quais, por casa, na config):

| Item | O que a pessoa informa |
|---|---|
| Redes | um link `https://` por rede, com as redes e a regra de host da ADR 0027; "Usar os do meu perfil" |
| Perfil antigo (só para quem não criou do zero) | um motivo de lista fechada |
| Colunas | exatamente 3 da lista da config |
| Análise | texto de até 4.000 caracteres |

**O vídeo da análise** é um link `https://` que o líder informa na ficha, **um por pessoa**, com a regra
de host dos vídeos dos cursos (ADR 0026). A pessoa o vê no próprio item, sem precisar falar com ninguém; sem vídeo
informado, o item diz que ele ainda não chegou e o líder vê o aviso. Fica preso ao vínculo de casa, como os itens.

Os estados são os das atividades: fazendo, entregue, confirmado, devolvido com motivo de lista fechada. Confirma e devolve
quem pode mudar a série, nunca a própria pessoa. A passagem **não é automática**: com tudo confirmado, o líder libera.

**Prazo:** um mês, mais três, contado do **mais recente** entre o aceite na casa (`accepted_at`), o dia em que a trilha
passou a valer para a casa (gravado pela parte 3) e o rebaixamento para a D. Assim, quem já era membro não nasce atrasado.
Passados os quatro meses, a pessoa continua na D, marcada como fora do prazo para ela e para o líder, e **ainda pode
enviar**; o que for enviado depois do prazo é guardado por 30 dias sem conferência (§5). O app não muda a série sozinho.

### 5. Dado pessoal

- `analysis_enc` e `url_enc` vão cifrados (R13, ADR 0003), com o contexto da linha.
- O único texto livre é a análise, que a reunião pede no app. Os motivos são todos de lista fechada.
- **Guarda:**
  - **Análise e motivo do perfil antigo:** apagados quando o líder confirma a entrega, quando a pessoa sai da D ou da
    casa.
  - **Links das redes confirmados:** guardados enquanto o vínculo com a casa estiver aberto, para quem pode mudar a série
    acompanhar. Voltar à D os apaga, porque a trilha recomeça vazia (§2).
  - **Entregue e não conferido** (inclusive os links): apagado 30 dias depois do prazo final ou do envio, o que vier por
    último, com aviso ao líder; ou antes, se a pessoa sair da D ou da casa.
    Se faltar quem possa conferir em algum momento desse período, os 30 dias recomeçam quando alguém puder, com limite de
    90 dias depois do prazo final ou do envio, o que vier por último (implementado na #828).
  - **Não entregue:** o rascunho é apagado no fim do prazo.
  - Ficam sempre o estado, as colunas e os eventos. A tela avisa a pessoa para guardar o texto.
- Ler links ou análise de outra pessoa vai ao `audit_log`, soma no **mesmo** limite de 60 pessoas por hora das outras
  leituras (todas as funções que contam passam a incluir este evento) e aparece em "quem acessou o meu contato".
- Tudo entra em "Baixar meus dados" (decifrado, para a própria pessoa), sai em cascata na exclusão da conta e é descrito
  no `docs/MODELO_DADOS.md` na parte que criar cada campo.
- **Quem pode conferir, para a guarda (#828):** `app.series_reviewable`, isto é, um líder da casa acima ou outro gestor
  nacional, com a pessoa no aceite vigente. A limpeza diária anota em `unreviewable_at` a última vez sem ninguém, e o prazo
  novo conta dali mais um dia. Sem essa chamada diária, o envio sai antes da hora.

### 6. Telas

- **A pessoa**, em "Minha casa": "Sua série"; na D, a lista de itens com o que falta, o prazo e um formulário por item,
  que funciona sem JavaScript.
- **O líder**, nos membros da casa: a série de cada um e o contador de itens a confirmar; na ficha, os itens (links lado a
  lado, como na ADR 0027), "Confirmar", "Devolver" e "Passar para…" com o motivo.
- **A Nacional**, em "Séries que a Nacional confere" (#823, #828): líderes e membros que nenhum líder da mesma casa, com
  acesso, pode conferir (`series_without_house_leader`), com busca, páginas e as mesmas ações da tela do líder. Quem espera
  conferência vem primeiro. O gestor nacional único não confere a própria trilha: a tela pede que
  ele nomeie um líder da casa acima dele. Se ele já lidera a casa no país, só o operador resolve, com outro gestor na raiz
  (`bootstrap-coordenacao.sh --adicionar-outro`).

### 7. Entrega em partes

1. Este ADR.
2. #605 mínimo: `series_events`, `set_series`, série inicial, telas de ver e mudar, exportação, MODELO_DADOS, pgTAP e matriz.
3. #762, banco e servidor: a trilha, a guarda e a leitura registrada.
4. #762, telas, com E2E.

**Fora deste ADR:** as entregas semanais (#763) e o módulo teatral (#764, com a presença da #741), que valem no ciclo e
ganham decisão própria; e a regra de equipe só a partir da B em Atenas, configurável por casa, que entra com a
elegibilidade para equipe (#606, #608).

### 8. Decidido em 24/12

Ingresso direto na B avaliado pelo líder; metas de seguidores só informam; sem tempo mínimo na C; a Elite continua acima
da A, sem trilha no app; a conferência por um líder acima para subir é opcional; o líder de casa tem série.

O texto do termo v2 aguarda a leitura do gestor antes de publicar.

## Alternativas consideradas

- **Coluna `level` no vínculo:** não guarda quem mudou, quando e por quê.
- **Trilha como atividades da casa:** prazo coletivo, sem texto e sem escolha de colunas (§4).
- **Passagem automática ao confirmar o último item:** contraria a #605, em que o líder autoriza.
- **Motivo em texto livre:** abre espaço para dado pessoal na trilha.

## Consequências

- (+) Trocar de casa volta à primeira série sem código próprio.
- (+) Outra casa ganha séries só com config e o espelho das chaves.
- (−) Duas tabelas de links no banco (atividade e trilha); a regra do link no servidor é a mesma função.
- (−) Depois de confirmada, a análise não existe mais no app.
