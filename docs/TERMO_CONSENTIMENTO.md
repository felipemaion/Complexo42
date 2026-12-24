# Termo de consentimento: rascunho para o jurídico (versão `v2`)

> **Rascunho.** Precisa ser validado pelo jurídico que já cuida da LGPD da organização antes
> do lançamento (#7). Os trechos entre colchetes são preenchidos pela instância. Os itens
> marcados **[jurídico]** pedem decisão. Linguagem simples de propósito: o público inclui
> pessoas mais velhas, e o stakeholder pediu clareza acima de tudo.
>
> A versão do texto vai para `profiles.consent_version` (hoje `v2`). Mudar o texto exige
> nova versão e novo aceite. **Na tela (#11):** o texto mora em `config/consent.ts`. Para trocar o texto e a
> versão (ex.: `v3`), edite a config **e** acrescente uma migration que redefine
> `app.current_consent_version()` (o banco só aceita a vigente; um teste confere que os dois
> batem). Todos aceitam de novo. Os
> itens **[jurídico]** e **[decidir]** não aparecem (o app recusa subir com eles); entram quando
> o jurídico decidir. Faltam hoje: controladora e encarregado, região do servidor e
> transferência internacional, idade mínima (e a caixa de 18 anos), as listas da coordenação, o
> prazo das cópias de segurança, o responsável técnico e o provedor de e-mail.

---

## O que mudou na `v2`

Só para quem já aceitou uma versão anterior, acima do texto completo.

O termo mudou, e para continuar você precisa aceitar de novo. Veja o resumo e, logo abaixo, o texto completo. Se concordar, marque a caixa no fim da página.

- A casa que você escolher é usada para montar as equipes. Suas respostas e notas do questionário, não.
- Outros membros só veem suas habilidades e seu portfólio se você deixar.
- Algumas casas agora têm séries. Nelas, guardamos a sua série e o que você enviar na trilha, como os links das suas redes e a sua análise.
- Sua série e sua trilha são vistas só por você, pelo líder da sua casa e pela coordenação nacional. Quando um deles abre os links ou a análise, isso fica registrado.
- Os links que o líder confirmar ficam guardados enquanto você estiver na casa ou até a trilha recomeçar. A análise é apagada quando ele confirma. O que ninguém conferir sai 30 dias depois do prazo final ou do envio, o que vier por último; se faltar quem possa conferir nesse período, em até 90 dias.

---

## Seus dados no [NOME DA PLATAFORMA]

**Quem cuida dos seus dados:** [NOME DA ORGANIZAÇÃO], que decide como eles são usados
(controladora). Para qualquer dúvida ou pedido sobre seus dados, fale com [NOME E E-MAIL DO
ENCARREGADO]. **[jurídico: definir controladora e encarregado]**

**Para que usamos:** para organizar quem fez a Academia em casas, equipes e
atividades; para a coordenação encontrar pessoas por habilidade e região; e para acompanhar as
missões e o desempenho de cada um. Não vendemos nem cedemos seus dados a ninguém.

### O que guardamos

| Dado | Por quê |
|---|---|
| Nome | Para a coordenação e sua equipe saberem quem é você |
| E-mail | Para você entrar na plataforma e para a coordenação falar com você |
| WhatsApp | Para a coordenação falar com você |
| Município, distrito e bairro (opcional) | Para organizar as equipes por região |
| Redes sociais (opcional) | Para mostrar seu trabalho, se você quiser |
| Habilidades e formação | Para encontrar quem pode ajudar em cada atividade |
| A casa que você escolher | Para montar as equipes e organizar as atividades. As respostas e as notas do questionário não são usadas para montar equipes |
| Casa sugerida, medalha do totem e notas do questionário | Para indicar sua casa de formação |
| Suas respostas do questionário | Guardamos só a última, cifrada, para você comparar as casas e trocar de casa. A coordenação não vê as respostas guardadas |
| Missões, pontos, medalhas e avaliações | Para acompanhar sua participação |
| Série e trilha (só nas casas que têm séries) | A sua série, as colunas que você escolher, os links das suas redes, a sua análise e os motivos de cada passo. Para o líder da casa acompanhar a sua formação |
| Mensagens que você envia e recebe | Para você conversar com outros membros |

**Não pedimos:** CPF, RG, endereço completo, data de nascimento nem foto de documento.

### Quem vê

- **A coordenação responsável pela sua região** vê seu nome, suas habilidades e sua
  participação. Ela vê seu **WhatsApp, e-mail e redes** só quando clica em "ver contato", e
  cada clique fica registrado.
- **Sua equipe e sua casa** veem seu contato **só se você autorizar**, em "Quem vê meu
  contato". Você pode mudar isso quando quiser.
- **Outros membros** só veem suas habilidades e seu portfólio **se você deixar**, em "Quem vê meu perfil".
- **Sua série e sua trilha** são vistas por você, pelo líder da sua casa e pela coordenação nacional. Quando um
  deles abre os links ou a análise, isso fica registrado.
- **Todos os membros logados** veem a sua medalha do totem. As notas do questionário, só a
  coordenação nacional e quem ela autorizar. Elas também entram, sem o seu nome, na média
  arredondada da casa, mostrada a quem compara as casas (só quando a casa tem membros suficientes).
- **As avaliações** são internas: não aparecem para os colegas.
- Suas mensagens são vistas por você e pela outra pessoa.
- Outros membros podem achar você pelo nome para escrever; veem só seu nome e sua casa.
- Se a outra pessoa denunciar uma mensagem ou a conversa, a coordenação pode ler a conversa inteira até o momento da denúncia, inclusive o que você apagou da sua caixa e o que não chegou porque você estava bloqueado. Cada abertura fica registrada.
- **Ninguém de fora** da organização tem acesso.
- **[decidir]** A coordenação pode gerar listas das pessoas da sua região para organizar as
  atividades da organização.

### Como protegemos

Nome, WhatsApp, redes e mensagens ficam **cifrados**: mesmo quem tiver acesso ao banco de dados não
consegue lê-los sem a chave, que fica só com os responsáveis técnicos. Toda a comunicação é
protegida (HTTPS). Avisaremos você e a autoridade (ANPD) se houver um incidente de segurança.

### Por quanto tempo

Enquanto sua conta existir. Quando você excluir a conta, apagamos seus dados na hora, menos as
mensagens que você enviou (abaixo). As cópias de segurança são apagadas automaticamente em até
[35] dias. Só fica uma contagem anônima das atividades, sem nada que identifique você.

- Na trilha, os links das suas redes que o líder confirmar ficam guardados enquanto você estiver na casa ou até a trilha recomeçar, para ele acompanhar.
- A análise e o motivo de manter o perfil antigo são apagados quando o líder confirma a entrega, quando você muda de série ou quando sai da casa. O que ninguém conferir, inclusive os links, sai 30 dias depois do prazo final ou do envio, o que vier por último. Se faltar quem possa conferir em algum momento desse período, os 30 dias recomeçam quando alguém puder, com limite de 90 dias depois do prazo final ou do envio, o que vier por último.
- As mensagens são apagadas 180 dias depois do envio.
- Ao apagar para os dois, o texto sai na hora das duas caixas e é apagado de vez em 7 dias, se não houver denúncia.
- Se houver denúncia, a conversa é guardada até ela ser resolvida, no máximo 180 dias depois da denúncia.
- Se você excluir sua conta, as mensagens que você enviou continuam com quem as recebeu, sem o seu nome, até o prazo.
- As cópias de segurança guardam as mensagens por até 4 semanas depois de apagadas.


### Seus direitos

A qualquer momento, na própria plataforma, você pode:

- **ver e corrigir** seus dados;
- **baixar** uma cópia dos seus dados;
- **excluir** sua conta;
- **retirar** este consentimento, o que exclui a conta.

Para qualquer outro pedido, fale com [E-MAIL DO ENCARREGADO].

### Serviços que usamos

- **Hospedagem:** em servidor próprio, operado por [RESPONSÁVEL TÉCNICO].
  **[jurídico: região do servidor e eventual transferência internacional, art. 33]**
- **Proteção de acesso:** Cloudflare, que protege o site contra ataques.
- **Login:** Google, se você entrar com Google.
- **Envio de e-mail:** [PROVEDOR SMTP], para o link de entrada.

Esses serviços só tratam o necessário para funcionar e não usam seus dados para outros fins.

### Idade

A plataforma é só para maiores de 18 anos. **[jurídico: confirmar; menores exigem consentimento
dos responsáveis, art. 14]**

---

☐ **Li e concordo** com o uso dos meus dados como descrito acima.

[Continuar] (botão grande, só habilita depois de marcar)

---

## Notas para o jurídico

1. **Dado sensível (art. 5º, II e art. 11):** participar desta plataforma pode indicar a
   ligação da pessoa com a organização. Se isso for considerado dado sensível, o
   consentimento precisa ser **específico e destacado**. O texto acima tenta cumprir isso com
   a caixa de aceite própria, sem vir marcada.
2. **Base legal:** consentimento (art. 7º, I). Avaliar se alguma finalidade, como as listas
   da coordenação, cabe melhor em outra base.
3. **Questionário das casas:** o termo próprio do questionário (#91) é separado. Guardam-se a casa
   sugerida e, cifrados, o totem, as notas por dimensão e a última resposta (#256). O termo próprio
   precisa dizer isso. **[jurídico: notas e respostas são dado sensível (art. 11)? #643]**
4. **Exportação de listas pela coordenação:** o item **[decidir]** está no texto para não
   ser preciso pedir novo aceite depois. Se não for usado, remova antes do lançamento.
