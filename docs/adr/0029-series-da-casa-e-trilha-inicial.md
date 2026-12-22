# ADR 0029 — Séries da casa e trilha da série inicial

- **Status:** Proposto (2026-12-22). Cria dado pessoal novo (R4): o código só entra depois da aprovação do gestor (§8).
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
- **falta no módulo teatral impede a passagem**, inclusive de quem entra direto na B;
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
gestor nacional. **Ninguém muda a própria série.** A mudança é por `set_series(p_person, p_level, p_reason)`, com motivo
de uma **lista fechada** da config, sem texto livre:

| Movimento | Motivos | Regra no banco |
|---|---|---|
| D para C | cumpriu a trilha | todos os itens confirmados (§4) |
| Ingresso direto na B | avaliação do líder (provisório, §8) | só a partir da D, e só para quem **nunca saiu dela** neste vínculo |
| Subir (C para B, B para A) | cumpriu os critérios | um degrau |
| Rebaixar | não cumpriu as entregas; faltou ao módulo; outro | qualquer degrau abaixo, fora de ciclo em andamento |

Até a trilha existir (parte 3), a saída da D para a C é decisão do líder, com o mesmo motivo.

Com ciclo em andamento (ADR 0016), o banco **recusa toda mudança de quem está na C, B ou A**, inclusive rebaixar para a
D. Sair da D continua permitido, porque a D é fora do ciclo. Quem sai dela depois do início de um ciclo participa a partir
do seguinte: a informação vem da data do evento comparada ao `started_at` do ciclo em andamento. (Provisório, §8.)

**Volta à D** (rebaixamento fora do ciclo): a trilha recomeça vazia, com prazo novo (§4), e a saída é de novo só para a C,
com todos os itens confirmados.

Até haver o módulo (#764) e a regra das metas, o banco não confere presença nem seguidores: o líder julga no motivo
"cumpriu os critérios" ou "avaliação".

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

**O vídeo da análise** é um link `https://` que o líder informa na tela de membros, um por casa e território, com a regra
de host dos vídeos dos cursos (ADR 0026). A pessoa o vê no próprio item, sem precisar falar com ninguém; sem vídeo
informado, o item diz que ele ainda não chegou e o líder vê o aviso. Fica em `series_trail_videos` (`house_key`,
`unit_id`, `url`, `updated_by`, `updated_at`); vale o da unidade mais próxima da pessoa. (Provisório, §8.)

Os estados são os das atividades: fazendo, entregue, confirmado, devolvido com motivo de lista fechada. Confirma e devolve
quem pode mudar a série, nunca a própria pessoa. A passagem **não é automática**: com tudo confirmado, o líder libera.

**Prazo (provisório):** um mês, mais três, contado do **mais recente** entre o aceite na casa (`accepted_at`), o dia em que
a trilha passou a valer para a casa (gravado pela parte 3) e o rebaixamento para a D. Assim, quem já era membro não nasce
atrasado. Passados os quatro meses, a pessoa continua na D, marcada como fora do prazo para ela e para o líder; o app não
muda a série sozinho.

### 5. Dado pessoal

- `analysis_enc` e `url_enc` vão cifrados (R13, ADR 0003), com o contexto da linha.
- O único texto livre é a análise, que a reunião pede no app. Os motivos são todos de lista fechada.
- **Guarda (provisória):** links, análise e motivo do perfil antigo só existem enquanto há o que conferir. São apagados
  na confirmação do item, **quando a pessoa sai da D** (por qualquer caminho, confirmados ou não), quando o vínculo de casa
  se encerra e **quando acaba o prazo de quatro meses** (a partir desse dia a leitura recusa, e a limpeza periódica da
  parte 3 apaga). Ficam o estado, as colunas e os eventos. A tela avisa a pessoa para guardar o texto.
- Ler links ou análise de outra pessoa vai ao `audit_log`, soma no **mesmo** limite de 60 pessoas por hora das outras
  leituras (todas as funções que contam passam a incluir este evento) e aparece em "quem acessou o meu contato".
- Tudo entra em "Baixar meus dados" (decifrado, para a própria pessoa), sai em cascata na exclusão da conta e é descrito
  no `docs/MODELO_DADOS.md` na parte que criar cada campo.

### 6. Telas

- **A pessoa**, em "Minha casa": "Sua série"; na D, a lista de itens com o que falta, o prazo e um formulário por item,
  que funciona sem JavaScript.
- **O líder**, nos membros da casa: a série de cada um e o contador de itens a confirmar; na ficha, os itens (links lado a
  lado, como na ADR 0027), "Confirmar", "Devolver" e "Passar para…" com o motivo.

### 7. Entrega em partes

1. Este ADR.
2. #605 mínimo: `series_events`, `set_series`, série inicial, telas de ver e mudar, exportação, MODELO_DADOS, pgTAP e matriz.
3. #762, banco e servidor: a trilha, a guarda e a leitura registrada.
4. #762, telas, com E2E.

**Fora deste ADR:** as entregas semanais (#763) e o módulo teatral (#764, com a presença da #741), que valem no ciclo e
ganham decisão própria, inclusive o bloqueio da passagem por falta; e a regra de equipe só a partir da B, que entra com a
elegibilidade para equipe (#606, #608).

### 8. Pendente

| Pendência | Quem decide | O que trava |
|---|---|---|
| Aprovar o dado pessoal novo (série, colunas, análise, links, motivos) e a guarda do §5; dizer se o termo precisa de nova versão | gestor | o merge das partes 2 a 4 |
| Os alunos do piloto são da casa que tem séries? | gestor | o piloto ver a trilha |
| Prazo: de quando conta e o que acontece depois de quatro meses | gestor | nada (provisório) |
| Quem avalia o ingresso direto na B (em aberto na #605; aqui, o líder) | gestor | nada (provisório) |
| Vídeo da análise: um por casa e território, ou um por pessoa | coordenação | nada (provisório) |
| Metas de seguidores são obrigatórias? Como comprovar? | coordenação | nada: o banco não confere |
| Tempo mínimo na C (um ou dois ciclos) | coordenação | nada: o banco não confere |
| Rebaixar no meio do ciclo: a regra de 16/12 (o líder rebaixa) e a de 21/12 (ninguém muda no ciclo) se chocam; aqui vale a mais nova | gestor | nada (provisório) |
| O líder precisa rever os links depois de confirmados (seguidores, vídeos)? | coordenação | a guarda dos links |
| O papel da Elite, agora que existe a A | coordenação | só a lista na config |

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
