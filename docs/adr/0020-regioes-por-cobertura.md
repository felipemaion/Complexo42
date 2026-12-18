# ADR 0020: Regiões desenhadas pela coordenação estadual (cobertura por município e distrito)

- **Status:** Aceito (decisões do gestor na #528, em 2026-12-09)
- **Data:** 2026-12-09
- **Estendido por:** ADR 0028 (remanejamento de pessoas entre regionais e entre estados, #743).
- **Emenda:** ADR 0005 §2 (a região deixa de ser só um nó da árvore e passa a cobrir áreas) e ADR 0011 (a
  coordenação por território passa a enxergar também pela área do membro).

## Contexto

A coordenação nacional escolhe a estadual. A estadual desenha as regiões do estado: escolhe o coordenador de cada
região e quais municípios ou distritos ficam com ele. A divisão muda com o tempo: se uma região fica cheia e outra
vazia, municípios trocam de região. Uma região pode juntar cidades de fora da região metropolitana e ter mais de um
polo de concentração.

Até aqui a região era só um nó abaixo do estado, sem área nenhuma. Quem se cadastrava entrava no estado, e ir para a
região era uma movimentação manual.

## Decisão

1. **A região cobre áreas** (`unit_coverage`): municípios inteiros ou distritos. Uma área fica em uma região só.
   - **O distrito prevalece sobre o município.** Assim dá para dividir a capital.
   - **Município com só parte dos distritos coberta:** quem não informou o distrito fica no estado.
2. **A região é uma incubadora só,** com um coordenador regional, mesmo quando tem vários polos. Polo não é unidade.
3. **Quem desenha:** o `manager` com escopo sobre o estado da região, ou seja, o estadual ou o nacional
   (`app.can_set_coverage`). O coordenador regional não redesenha a própria região. Cada mudança fica no
   `audit_log` só com ids e contagens.
4. **Alocação automática:** ao concluir o perfil, a pessoa entra na região que cobre o seu distrito ou município.
   Sem cobertura, fica no estado.
5. **Mudança de cobertura:** quando uma área passa para outra região, tudo passa junto: os membros e as equipes
   regionais. O vínculo antigo é encerrado, não apagado (histórico, ADR 0007 §2), e fica no `audit_log`.
   - **Equipe que ficaria com membros em regiões diferentes:** a tela mostra essas equipes antes de salvar. A
     coordenação estadual decide se sobe a equipe para o estado ou se a mantém numa das regiões, tirando quem não é
     coberto.
6. **Onde a equipe fica:** sob a menor unidade que cobre todos os integrantes.
   - **Equipe regional:** só aceita membros cobertos pela região.
   - **Equipe estadual:** só o gestor estadual cria, com pessoas do estado todo.
   - **Equipe nacional:** só o gestor nacional cria, com pessoas do país todo.
   - **Região ainda sem áreas** só exige que a pessoa seja do estado da região, até ser desenhada. Assim as regiões
     anteriores à cobertura continuam funcionando.
7. **Membro de equipe que troca de cidade** continua na equipe, mesmo que a cidade nova seja de outra região. A troca
   de perfil não é bloqueada. A equipe fica marcada como mista e aparece no mesmo aviso da coordenação estadual
   (item 5).
8. **A equipe faz parte da região (e do estado) de todos os integrantes.** Numa equipe estadual ou nacional, quem
   coordena a área do membro continua vendo e acompanhando o membro. A área é a região que cobre o município ou o
   distrito dele; sem região, o estado dele. Isso vale para a coordenação da região, para o gestor estadual (que assim
   vê o membro do seu estado numa equipe nacional) e para os coordenadores de casa no território.
   - **Só ver e acompanhar:** perfil, contato, formação, busca de pessoas, busca por turma e leitura do `audit_log`.
   - **Agir fica com quem coordena a equipe:** bloquear, desbloquear, decidir acesso, conceder papel, mexer no vínculo
     de casa, delegar o questionário e dar medalha seguem só pelo vínculo aberto.
9. **Acúmulo de funções:** a mesma pessoa pode ser gestora do estado e coordenadora de uma região do estado.
   - **Sem autoconcessão:** ninguém concede papel a si mesmo (ADR 0002), por isso o papel regional do gestor estadual
     é concedido pela coordenação nacional. Não há exceção em `app.can_grant_role`.
   - **Na tela:** quando a pessoa escolhida é o próprio gestor estadual, a tela de regiões explica isso em vez de dar
     erro.
   - **Revogação:** revogar um papel não mexe no outro.

`units.municipality_code`, citada na #528, nunca existiu no banco. Não há coluna a remover.

## Alternativas consideradas

- **Um município por região (coluna em `units`):** não comporta região com várias cidades nem a divisão da capital.
- **Polo como unidade abaixo da região:** multiplica coordenadores e líderes de casa sem pedido da coordenação.
- **Exceção em `app.can_grant_role` para o gestor estadual se nomear coordenador regional:** abriria a primeira
  autoconcessão do sistema. O gestor preferiu manter a regra (decisão de 2026-12-09).

## Consequências

- (+) A coordenação estadual redistribui as regiões sem mover pessoas uma a uma.
- (+) Quem se cadastra já cai na região certa.
- (−) As funções de escopo ganham um terceiro caminho, a área do membro. Ele pede índice nas chaves de área e
  medição com o volume de produção antes de entrar na RLS.
- (−) Mudar a cobertura move pessoas em lote. Isso exige prévia na tela, histórico e auditoria.
