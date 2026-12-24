# ADR 0031 — Entregas semanais por série

- **Status:** Proposto (2026-12-24). Só desenho: o código vem depois que as séries (ADR 0029) entrarem na `main`. Cria dado
  pessoal novo (R4): precisa da aprovação do gestor e do termo (§6), e das respostas do §8.
- **Estende:** ADR 0029 (séries), ADR 0027 (links conferidos pelo líder) e ADR 0016 (ciclos). Issue #763.

## Contexto

No ciclo de março a maio, quem está nas séries C, B e A entrega vídeos e uma análise por semana, e o líder da casa
confere (reunião de 21/12 da casa de Atenas). O gestor decidiu em 24/12:

- **não há quantidade fixa por série:** o líder da casa decide o que cada uma entrega;
- a entrega atrasada vale **até o fim do ciclo**, e quem avalia aprova ou não;
- a falta de entrega **não trava** a passagem de série: o líder vê "X de Y semanas completas" e decide;
- o líder pode **dispensar uma semana** (recesso ou prova);
- a análise escrita à mão pode ficar no Google Drive, OneDrive, iCloud ou Dropbox;
- tarefa extra é uma atividade da casa, que já existe (ADR 0021);
- os links são apagados **30 dias depois do fim do ciclo**. Antes disso, exportam a própria pessoa e **também o líder**, as
  da casa dele.

## Decisão

### 1. O líder monta a semana

As semanas são contadas do início do ciclo em andamento, de segunda a domingo, no horário de Brasília. Sem ciclo em
andamento, não há semana.

Para cada semana, o líder da casa informa:

- **o que cada série entrega:** quantos links de cada tipo. Zero é um valor válido, e a série pode não ter nenhum;
- o **tema da semana** e o **link do vídeo da análise**;
- se a semana está **dispensada**.

**A semana nova já vem com o conjunto da anterior,** e o líder só muda o que for diferente. É o que a #763 pede: não
recriar tarefa a tarefa toda semana. O tema e o vídeo da análise não se repetem. A primeira semana do ciclo começa vazia:
sem conjunto definido, nada é cobrado.

**Depois da primeira entrega da semana, o líder só pode reduzir o conjunto ou dispensar a semana, nunca acrescentar.**
Assim, quem já completou não passa a dever, como na ADR 0027 §1. Antes da primeira entrega, muda à vontade.

Os tipos ficam na config (R17), com o banco espelhando só as chaves: vídeo de um tema escolhido, vídeo do tema da semana,
análise à mão, vídeo externo e colaboração. As quantidades não ficam na config: são do líder.

### 2. A pessoa envia links

- Um link `https://` por entrega. O app não baixa, não abre e não hospeda nada.
- O host aceito depende do tipo: para vídeo, a regra da ADR 0027; para a análise, os quatro serviços de arquivo. O vídeo
  que o líder indica segue a regra dos cursos (ADR 0026). O app não confere se o arquivo está aberto para o líder, e a tela avisa.
- Ela envia cada link quando quiser, também de semanas passadas, até o fim do ciclo. O atrasado fica marcado.
- Vale o conjunto da série em que ela está. A D não tem entrega semanal.
- **Quem sai da D com o ciclo em andamento participa a partir do seguinte** (ADR 0029 §2): neste ciclo, não deve entregas. O
  efeito do rebaixamento está em aberto (§8).
- Semana dispensada não conta como falta.

### 3. O líder confere

- Confere **quem pode mudar a série da pessoa**, pela mesma função do banco (R15, ADR 0029 §2): o líder da casa dela, numa
  unidade que a alcança, ou o gestor nacional. Ninguém confere a si mesmo. O líder também tem série: as entregas dele são
  conferidas por um líder da casa acima ou, se não houver, pelo gestor nacional.
- Monitor, gestores de estado e de região, colegas e outras casas não veem as entregas, nem pela auditoria (ADR 0029 §3).
- Ele abre a semana de uma pessoa e confirma tudo de uma vez, ou devolve um link com motivo de lista fechada. Não há
  texto livre.
- Cada pessoa mostra "X de Y semanas completas". Y são as semanas já encerradas, não dispensadas e com algo pedido à série
  dela. O app não muda a série sozinho.

Conferir por semana, e não por link, é o que cabe no trabalho do líder: 20 pessoas podem somar 90 links por semana.

### 4. Dados

- `series_weeks`: casa, unidade, ciclo, semana, tema, vídeo da análise e dispensa.
- `series_week_items`: o conjunto da semana, por série e tipo, com a quantidade.
- `series_deliveries`: vínculo de casa, ciclo, semana, tipo, posição, link cifrado, situação, motivo da devolução e datas.

RLS em todas, sem leitura direta pela API. O conjunto fica gravado por semana, e mudar a semana seguinte não altera o que
já foi pedido. O banco recusa acrescentar depois da primeira entrega (§1).

**Por que não atividades da casa (ADR 0021):** seriam dezenas por semana, cada uma com prazo e resposta próprios.
**Por que não os modelos de missão (ADR 0025):** são da equipe, e a entrega é da pessoa na casa.

### 5. Exportar

- **A própria pessoa,** em "Baixar meus dados": cada entrega, com o link decifrado. A tela avisa a data em que os links
  serão apagados.
- **O líder,** num arquivo com as entregas da casa dele: pessoa, série, semana, tipo, situação e link. Só entram as pessoas
  que ele pode conferir. O arquivo é montado na hora e não fica guardado no servidor.
- **Exportar conta como ler:** cada pessoa do arquivo vai ao `audit_log`, sem os links, e vê quem levou as entregas dela.
- **Limite próprio:** uma exportação por dia para cada casa e unidade, fora do limite de 60 pessoas por hora das outras
  leituras. Com aquele limite, um líder com mais de 60 pessoas não conseguiria baixar o arquivo.

O arquivo do líder **tira dado sensível do app**, porque o link de um vídeo de opinião liga a pessoa a uma posição
política. O gestor escolheu assim sabendo disso. A tela diz isso antes de baixar, e o apagamento em 30 dias não alcança
o arquivo baixado.

### 6. Guarda e dado pessoal

- O link vai cifrado (R13, ADR 0003), com o contexto da linha.
- Ler as entregas de outra pessoa segue a ADR 0027: registro no `audit_log`, limite de 60 pessoas por hora e aviso em "quem acessou o meu
  contato".
- 30 dias depois do fechamento do ciclo (ADR 0016), os links são apagados. Ficam o tipo, a semana e a situação. Reabrir o
  ciclo não traz de volta o que já foi apagado.
- Na exclusão da conta, tudo sai em cascata.
- O **termo** precisa dizer que as entregas são guardadas, quem as vê e que o líder pode exportá-las. O termo v2 (#819) fala
  da série e da trilha, não das entregas.

### 7. Entrega em partes

1. Este ADR.
2. Depois das séries: banco, com `docs/MODELO_DADOS.md`, "Baixar meus dados", exclusão, pgTAP e matriz de permissões.
3. Tela da pessoa, em "Minha casa", com E2E.
4. Tela do líder: montar a semana e conferir, com E2E.
5. Apagamento em 30 dias, com o aviso à pessoa, e a exportação do líder, no mesmo PR: um não vai ao ar sem o outro.

### 8. Em aberto

O código das partes 2 a 5 espera estas respostas:

1. **Dois líderes da mesma casa** (o do estado e o da região) alcançam a mesma pessoa. Quem monta a semana dela?
   Recomendação: o mais próximo dela, o da região antes do estado.
2. **Foi rebaixado no meio do ciclo,** inclusive para a D, que não tem entrega semanal: o conjunto da série nova vale já na
   semana em curso ou só na próxima? Recomendação: só na próxima.
3. **Saiu da casa antes do fim do ciclo:** os links são apagados na saída, como na trilha, ou seguem os 30 dias?
   Recomendação: na saída.
4. **Dispensa por prova:** a semana é dispensada para a casa toda ou também para uma pessoa só? Se for por pessoa, sem
   guardar o motivo, que pode revelar dado de saúde. Recomendação: também por pessoa, sem motivo.
5. **O gestor nacional também exporta** as entregas, ou só o líder da casa? Ele já confere quem não tem líder acima.
   Recomendação: só o líder, para o dado circular menos.
6. **Termo:** as entregas entram no v2 antes de publicar ou numa versão seguinte, antes de março? Recomendação: no v2, se
   ele ainda não foi publicado, para não pedir um segundo aceite.

## Alternativas consideradas

- **Quantidades fixas por série na config** (rascunho de 22/12): o gestor preferiu a decisão do líder.
- **Só a pessoa exporta:** recomendada pela privacidade; o gestor escolheu incluir o líder.
- **Apagar o link na confirmação,** como na ADR 0027: o líder perderia a evolução da pessoa dentro do ciclo.
- **Travar a passagem por falta de entrega:** o app não conhece o motivo da falta.

## Consequências

- (+) Cada casa ajusta a carga de cada série sem mudar o código.
- (+) O líder confere por semana, e o que não mudou não é redigitado.
- (−) O que uma série entrega pode variar entre casas e semanas; "X de Y semanas" compara pessoas da mesma casa e série, não
  casas diferentes.
- (−) O arquivo exportado pelo líder fica fora do controle do app.
