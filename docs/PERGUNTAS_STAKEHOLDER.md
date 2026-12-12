# Perguntas para o stakeholder

Só as perguntas em aberto e as respostas recentes. Os números são fixos, porque ADRs e outros
documentos os citam. As respostas anteriores estão nas ADRs e nas issues.

## Em aberto

A **sugestão padrão**, quando há, vale até a resposta.

### Incubadora

| # | Pergunta | Onde |
|---|---|---|
| 100 | **Formação de equipes:** a proposta será autorizada? Qual coordenação faz a primeira, e como o líder de casa aloca no app quem sobrar? | #608 |
| 70 | **Draft:** ordem, prazo, tamanho, restrição por série e se o coordenador pode recusar um porta-voz Elite. A ordem de escolha cria um ranking interno? Quem o vê? | #609 |
| 101 | **Séries D, C, B e Elite:** o que muda entre elas, critérios de passagem, série inicial e se a pessoa pode descer. | #605 |
| 102 | **Onboarding:** quais as tarefas de cada casa, e quem marca o cumprimento? | #606 |
| 103 | **Cadastro fora do período do ciclo:** quem entra pela primeira vez vai para a espera, mesmo estando na lista de autorizados? *Hoje o período é só informativo.* | #612 |
| 74 | **Tamanho da equipe** (cerca de 12?). | — |

### Avaliação e placar

| # | Pergunta | Onde |
|---|---|---|
| 64 | **Nota oculta do próprio avaliado:** o jurídico aceita? (LGPD art. 18, II) | #72 |
| 104 | A opção "quem avaliou continua vendo a nota" vale também para o coordenador da equipe e o porta-voz? A nota segue bronze/prata/ouro? | #72 |
| 66 | **Placar de equipes:** só por período, zerando, sem acumulado? Pontos e nota são coisas diferentes? | #58 |

### Questionário das casas

| # | Pergunta | Onde |
|---|---|---|
| 73 | **Licença:** quem detém os direitos das perguntas e da adaptação? Até a resposta, o texto fica fora do repositório público. | #394 |
| 94 | **Nomes oficiais** das dimensões, dos polos e dos totens, o significado das letras e o perfil de cada casa em cada totem. *Hoje, provisórios no arquivo privado.* | ADR 0014 |

### Núcleos

| # | Pergunta | Onde |
|---|---|---|
| 91 | Quem cria núcleos de topo e designa o primeiro coordenador? *Padrão: o gestor da raiz.* | ADR 0013 |
| 92 | Para pedir um subnúcleo, é preciso ser membro do núcleo pai? *Padrão: não.* | ADR 0013 |
| 93 | Núcleos entram em algum placar? *Padrão: não.* | ADR 0013 |

### Dados, jurídico e piloto

| # | Pergunta | Onde |
|---|---|---|
| 19 | **Termo de consentimento:** validação do jurídico. | #7 |
| 18 | **Controlador e encarregado** dos dados: quem são? | `LGPD_E_SEGURANCA.md` |
| 17 | **Idade mínima.** *Sugestão: só maiores de 18 no piloto.* | `TERMO_CONSENTIMENTO.md` |
| 44 | **Exportação de listas** pela coordenação: existe? *Sugestão: sem WhatsApp, ou só para administradores, com registro.* | `LGPD_E_SEGURANCA.md` |
| 45 | **Retenção:** por quanto tempo guardar os dados de quem sai, e os relatos de "Reportar problema"? | #604 |
| 2 | **Como saberemos que o piloto deu certo?** | `PLANEJAMENTO.md` §2 |

## Respondidas (11 e 12/12/2026)

| # | Tema | Resposta | Onde |
|---|---|---|---|
| 67 | Quem entra | Quem fez a Academia, sem exigir aprovação, ano ou número de vezes. Pode ser revisto | #610 |
| 62 | Ciclos | A coordenação nacional abre, fecha e reabre à mão; calendário opcional, com datas editáveis. Equipe não tem duração própria | #607 |
| 82 | Trocar de casa e de equipe | Janela de 1 semana antes a 1 semana depois do início do ciclo. Na equipe, o membro pede e a coordenação aprova, recusa ou move para onde quiser | #607 |
| — | Equipe sem coordenador ou porta-voz | Permitida, com alerta para a coordenação | #608 |
| — | Nota da avaliação | Oculta, dada pelo líder de casa; a coordenação estadual e a nacional veem. Se quem avaliou continua vendo é configurável (padrão: não) | #72 |
| — | Quem nomeia líder de casa | Estadual: no próprio estado e nas regiões dele. Nacional: nos níveis nacional, estadual e regional. O nomeado é da casa e do território | ADR 0011 |
| — | Aviso de problemas no app | Botão "Reportar problema"; só o admin técnico lê | #604 |
| 80 | Colegas veem o perfil? | Todo membro logado vê o perfil público (foto, nome e medalhas); o contato segue por consentimento | #305, ADR 0010 |
