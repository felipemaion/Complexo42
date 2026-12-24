# ADR 0011: A casa é nacional; o coordenador de casa tem casa e território

- **Status:** Aceito (pelo gestor, em 2026-11-19)
- **Data:** 2026-11-19
- **Substitui:** o modelo de "casa como unidade dentro de cada região" do ADR 0008 §2. O
  restante do ADR 0008 continua valendo: escolha, questionário, aceite e avaliação dupla.

## Contexto

O gestor esclareceu que:
- a casa é a **trilha de formação** (Atenas, Esparta, Alexandria, Siracusa) e **não tem relação
  com o município**;
- pode haver **coordenador de casa em qualquer nível**: regional, municipal, estadual ou nacional;
- **uma casa pode ter mais de um coordenador**, inclusive no mesmo nível.

O modelo da #76 criava uma unidade de casa dentro de cada região e fazia do coordenador de casa
o `monitor` dessa unidade. Esse modelo não atende o coordenador estadual nem o nacional, e
obrigava a pessoa a ter região antes de escolher a casa.

## Decisão

1. **A casa é uma entidade nacional**, fora da árvore de território:
   `houses(key, name, active)`. Os nomes e os textos vêm de `config/` (R17).
2. **A pessoa escolhe e aceita a casa sem depender de região:** um vínculo de casa por
   pessoa, com `join_method`, `accepted_at` e a versão do termo do questionário. As regras de
   aceite, de consentimento e de remoção pela coordenação da #76 continuam iguais.
3. **O papel de coordenador de casa tem casa e território:** um `role_assignment` com
   `role = 'house_coordinator'`, `unit_id` (o território) e `house_key`.
   - **Quem ele vê:** as pessoas **ativas** da casa `house_key`, com vínculo aceito, cujo
     vínculo de território esteja em `unit_id` ou abaixo dele.
   - **Exemplo:** o coordenador de Esparta em SP vê os membros de Esparta de todo o estado de
     SP. O de Esparta no ABC vê só os do ABC.
   - **Quantos:** pode haver vários por casa e por território.
   - **Contato:** ele conta como "coordenação do escopo" no ADR 0010 só para os membros da sua
     casa, dentro do seu território. Na região, vale a ampliação do item 6.
4. **A coordenação territorial não muda:** `monitor` e `manager` de uma unidade veem todos dessa
   unidade e abaixo, de qualquer casa.
5. **Quem concede:** o papel de coordenador de casa é concedido pelas mesmas regras do ADR
   0002, ou seja, por um `manager` acima do território (e, desde o item 7, também pelo
   coordenador regional e pelo estadual na própria unidade). Ninguém concede papel a si mesmo.
   - **Só a quem é da casa (decisão do gestor em 2026-12-12, #540):** o nomeado sempre tem vínculo
     de casa aceito e aberto com **aquela** casa e vínculo de território vigente na unidade ou
     abaixo, seja quem for que nomeie e por qualquer caminho (a função da tela ou o insert direto
     pela RLS). Assim, uma pessoa não coordena uma casa que não é a dela.
   - **Exceção da raiz (aprovada pelo gestor no PR #141):** o coordenador de casa **nacional**
     (na unidade raiz) é concedido pelo `manager` ativo da própria raiz, que não tem ninguém
     acima. O mesmo manager ativo da raiz também o **revoga**, mesmo sem ter sido quem
     concedeu (por exemplo, quando quem concedeu saiu ou excluiu a conta). A exceção vale só
     para este papel e só na raiz; os outros papéis seguem "estritamente acima".

6. **Na região, o coordenador de casa é também monitor (#582; decisão do gestor em 2026-12-12):** o
   `house_coordinator` numa unidade do tipo `region` (a incubadora) conta como `monitor` da **região
   inteira**, derivado no banco (`app.effective_scopes`), sem linha nova em `role_assignments`. O
   acesso é o mesmo de um monitor nomeado: todos os membros da região, de qualquer casa,
   **inclusive os contatos** (ADR 0010). O líder da casa da incubadora atua como monitor nas
   equipes. Não ganha nada de gestor (equipes estaduais ou regionais, espera, bloqueio, papéis).
   A alternativa de limitar a monitoria às equipes da sua casa foi descartada. No estado e na
   raiz, nada muda.

7. **Emenda (#526, 2026-12-11): o papel na equipe vem da casa, e o líder de casa vem do coordenador
   regional.**
   - Cada casa cumpre, no máximo, um papel na equipe, definido na config (`houses[].teamRole`) e
     gravado em `houses.team_role`: Esparta → coordenador da equipe, Atenas → porta-voz,
     Alexandria → pesquisador, Siracusa → mediador. Quem não tem papel é militante. Pesquisador e
     mediador não têm tabela: são os membros com a casa aceita correspondente.
   - A nomeação **nova** do coordenador da equipe e do porta-voz só aceita quem tem a casa aceita
     certa. Quem já ocupava o cargo fora da regra continua até ser trocado; a tela o marca "fora da
     regra da casa" e oferece a troca. Nada some sem uma ação humana.
   - Um coordenador e um porta-voz por equipe. O segundo da mesma casa é militante. O porta-voz
     não tem ciclo: é da equipe até ser trocado ou sair. Equipe sem ninguém de Esparta ou de Atenas
     fica sem coordenador ou sem porta-voz.
   - O coordenador regional (`manager` na própria região) concede e revoga o `house_coordinator`
     **só na própria incubadora**, inclusive o nomeado por quem está acima, e nenhum outro papel no
     mesmo nível. Continua podendo haver mais de um líder da mesma casa no mesmo território.
   - **Líder de casa, só membro da casa** (decisão de 2026-12-11): o nomeado tem vínculo de casa
     aceito e aberto com **aquela** casa e vínculo de território vigente na região ou abaixo. Senão,
     ninguém é nomeado e a tela diz isso. O motivo (fora do território ou de outra casa) só aparece
     para quem já gere a pessoa; e-mail sem conta e pessoa fora do alcance dão a mesma resposta
     (emenda de 2026-12-22: a tela dizia "Pedido concluído" mesmo sem nomear). Na prática, o coordenador regional passa a
     criar monitores da casa na própria região, limitados a quem já é da casa e da região.
   - **Estadual e nacional (#540, decisão de 2026-12-12):** o coordenador estadual (`manager` no
     estado) também concede e revoga o `house_coordinator` **no próprio estado**, além das regiões
     abaixo dele, nunca em outro estado. Pode haver mais de um por casa, e o nomeado pode ser um
     coordenador regional daquele estado. O nacional nomeia na raiz (o coordenador nacional de
     cada casa) e em qualquer estado ou região. A regra do membro da casa vale para todos eles, na
     própria unidade ou abaixo (§5). O papel só cabe na raiz, num estado ou numa região, nunca
     numa equipe.

## Consequências

- (+) A escolha da casa acontece logo no cadastro, sem esperar a coordenação definir a região.
- (+) Coordenadores de casa em qualquer nível, sem criar uma unidade para cada combinação de
  casa e região.
- (−) As funções de escopo (`app.can_view_*`) ganham um segundo caminho, "casa dentro do
  território". Isso pede uma matriz de permissões nova e revisão adversarial (R16).
- (−) A troca de casa de quem já é coordenador ou porta-voz não tira o cargo: a coordenação vê o
  aviso "fora da regra da casa" e decide (#526).
- (−) Refazer o banco da #76. Nada está em produção, então não há dado a migrar.
