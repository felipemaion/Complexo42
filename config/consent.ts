import { instance } from "@config/instance";
import { parseConsentTerm } from "@/modules/privacy";

/*
 * Termo de consentimento (#11). O texto mora aqui. Versão nova = mudar `version` e o texto aqui E
 * redefinir `app.current_consent_version()` numa migration (o banco só aceita a vigente;
 * tests/consent-version.test.ts confere que os dois batem). Todos veem o termo e aceitam de novo.
 *
 * Fonte: docs/TERMO_CONSENTIMENTO.md (rascunho `v2`, ainda sem validação do jurídico, #7).
 * Os itens marcados [jurídico] ou [decidir] no rascunho NÃO entram aqui (o parse recusa): a
 * controladora e o encarregado, a transferência internacional, a idade mínima e as listas da
 * coordenação voltam quando o jurídico decidir. Quando o texto definitivo chegar, troque o
 * conteúdo abaixo, a `version` (ex.: "v3") e a migration. Validado na carga do app, como o config/instance.ts.
 */
const platform = instance.name;

export const consentTerm = parseConsentTerm({
  version: "v2",
  title: `Seus dados em ${platform}`,
  intro: "Antes de preencher o seu perfil, leia com calma como usamos os seus dados. Se concordar, marque a caixa no fim da página.",
  // Só para quem já aceitou uma versão anterior, acima do texto completo. Versão nova = reescrever o resumo.
  changes: {
    intro: "O termo mudou, e para continuar você precisa aceitar de novo. Veja o resumo e, logo abaixo, o texto completo. Se concordar, marque a caixa no fim da página.",
    title: "O que mudou nesta versão",
    items: [
      "A casa que você escolher é usada para montar as equipes. Suas respostas e notas do questionário, não.",
      "Outros membros só veem suas habilidades e seu portfólio se você deixar.",
      "Algumas casas agora têm séries. Nelas, guardamos a sua série e o que você enviar na trilha, como os links das suas redes e a sua análise.",
      "Sua série e sua trilha são vistas só por você, pelo líder da sua casa e pela coordenação nacional. Quando um deles abre os links ou a análise, isso fica registrado.",
      "Os links que o líder confirmar ficam guardados enquanto você estiver na casa ou até a trilha recomeçar. A análise é apagada quando ele confirma. O que ninguém conferir sai 30 dias depois do prazo final ou do envio, o que vier por último; se faltar quem possa conferir nesse período, em até 90 dias.",
    ],
  },
  sections: [
    {
      heading: "Para que usamos",
      paragraphs: [
        "Para organizar quem fez a Academia em casas, equipes e atividades; para a coordenação encontrar pessoas por habilidade e região; e para acompanhar as missões e o desempenho de cada um. Não vendemos nem cedemos seus dados a ninguém.",
      ],
    },
    {
      heading: "O que guardamos",
      rows: [
        { label: "Nome", text: "Para a coordenação e sua equipe saberem quem é você." },
        { label: "E-mail", text: "Para você entrar na plataforma e para a coordenação falar com você." },
        { label: "WhatsApp", text: "Para a coordenação falar com você." },
        { label: "Município, distrito e bairro (opcional)", text: "Para organizar as equipes por região." },
        { label: "Redes sociais (opcional)", text: "Para mostrar seu trabalho, se você quiser." },
        { label: "Habilidades e formação", text: "Para encontrar quem pode ajudar em cada atividade." },
        {
          label: "A casa que você escolher",
          text: "Para montar as equipes e organizar as atividades. As respostas e as notas do questionário não são usadas para montar equipes.",
        },
        { label: "Casa sugerida, medalha do totem e notas do questionário", text: "Para indicar sua casa de formação." },
        {
          label: "Suas respostas do questionário",
          text: "Guardamos só a última, cifrada, para você comparar as casas e trocar de casa. A coordenação não vê as respostas guardadas.",
        },
        { label: "Missões, pontos, medalhas e avaliações", text: "Para acompanhar sua participação." },
        {
          label: "Série e trilha (só nas casas que têm séries)",
          text: "A sua série, as colunas que você escolher, os links das suas redes, a sua análise e os motivos de cada passo. Para o líder da casa acompanhar a sua formação.",
        },
        { label: "Mensagens que você envia e recebe", text: "Para você conversar com outros membros." },
      ],
      paragraphs: ["Não pedimos CPF, RG, endereço completo, data de nascimento nem foto de documento."],
    },
    {
      heading: "Quem vê",
      bullets: [
        "A coordenação responsável pela sua região vê seu nome, suas habilidades e sua participação. Ela vê seu WhatsApp, e-mail e redes só quando clica em “ver contato”, e cada clique fica registrado.",
        "Sua equipe e sua casa veem seu contato só se você autorizar, em “Quem vê meu contato”. Você pode mudar isso quando quiser.",
        "Outros membros só veem suas habilidades e seu portfólio se você deixar, em “Quem vê meu perfil”.",
        "Sua série e sua trilha são vistas por você, pelo líder da sua casa e pela coordenação nacional. Quando um deles abre os links ou a análise, isso fica registrado.",
        "Todos os membros logados veem a sua medalha do totem. As notas do questionário, só a coordenação nacional e quem ela autorizar. Elas também entram, sem o seu nome, na média arredondada da casa, mostrada a quem compara as casas (só quando a casa tem membros suficientes).",
        "As avaliações são internas: não aparecem para os colegas.",
        "Suas mensagens são vistas por você e pela outra pessoa.",
        "Outros membros podem achar você pelo nome para escrever; veem só seu nome e sua casa.",
        "Se a outra pessoa denunciar uma mensagem ou a conversa, a coordenação pode ler a conversa inteira até o momento da denúncia, inclusive o que você apagou da sua caixa e o que não chegou porque você estava bloqueado. Cada abertura fica registrada.",
        "Ninguém de fora da organização tem acesso.",
      ],
    },
    {
      heading: "Como protegemos",
      paragraphs: [
        "Nome, WhatsApp, redes e mensagens ficam cifrados: mesmo quem tiver acesso ao banco de dados não consegue lê-los sem a chave, que fica só com os responsáveis técnicos. Toda a comunicação é protegida (HTTPS). Avisaremos você e a autoridade (ANPD) se houver um incidente de segurança.",
      ],
    },
    {
      heading: "Por quanto tempo",
      paragraphs: [
        "Enquanto sua conta existir. Quando você excluir a conta, apagamos seus dados na hora, menos as mensagens que você enviou (abaixo). Só fica uma contagem anônima das atividades, sem nada que identifique você.",
      ],
      bullets: [
        "Na trilha, os links das suas redes que o líder confirmar ficam guardados enquanto você estiver na casa ou até a trilha recomeçar, para ele acompanhar.",
        "A análise e o motivo de manter o perfil antigo são apagados quando o líder confirma a entrega, quando você muda de série ou quando sai da casa. O que ninguém conferir, inclusive os links, sai 30 dias depois do prazo final ou do envio, o que vier por último. Se faltar quem possa conferir em algum momento desse período, os 30 dias recomeçam quando alguém puder, com limite de 90 dias depois do prazo final ou do envio, o que vier por último.",
        "As mensagens são apagadas 180 dias depois do envio.",
        "Ao apagar para os dois, o texto sai na hora das duas caixas e é apagado de vez em 7 dias, se não houver denúncia.",
        "Se houver denúncia, a conversa é guardada até ela ser resolvida, no máximo 180 dias depois da denúncia.",
        "Se você excluir sua conta, as mensagens que você enviou continuam com quem as recebeu, sem o seu nome, até o prazo.",
        "As cópias de segurança guardam as mensagens por até 4 semanas depois de apagadas.",
      ],
    },
    {
      heading: "Seus direitos",
      paragraphs: ["A qualquer momento, na própria plataforma, você pode:"],
      bullets: [
        "ver e corrigir seus dados;",
        "baixar uma cópia dos seus dados;",
        "excluir sua conta;",
        "retirar este consentimento, o que exclui a conta.",
      ],
    },
    {
      heading: "Serviços que usamos",
      bullets: [
        "Hospedagem: em servidor próprio.",
        "Proteção de acesso: Cloudflare, que protege o site contra ataques.",
        "Login: Google, se você entrar com Google.",
        "Envio de e-mail: para o link de entrada.",
      ],
      paragraphs: ["Esses serviços só tratam o necessário para funcionar e não usam seus dados para outros fins."],
    },
  ],
  checkboxLabel: "Li e concordo com o uso dos meus dados como descrito acima.",
  continueButton: "Continuar",
  uncheckedHint: "Marque a caixa acima para poder continuar.",
  declineButton: "Não concordo e quero sair",
  rightsTitle: "Seus direitos, mesmo sem concordar",
  errors: {
    unchecked: "Para continuar, marque a caixa dizendo que leu e concorda.",
    failed: "Não foi possível registrar o seu aceite agora. Tente de novo em instantes.",
  },
});
