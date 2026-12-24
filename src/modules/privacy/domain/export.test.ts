// Arquivo do "Baixar meus dados" (#20): todo campo do banco chega ao arquivo, decifrado com o
// AAD certo; nada de HMAC nem id; falha de decifragem vira null sem derrubar o resto.
import { describe, expect, it, vi } from "vitest";
import {
  buildOwnDataExport,
  exportFilename,
  isSameOrigin,
  ownDataRowsSchema,
  parseMyDataStatus,
  serializeExport,
  type CipherContext,
  type OwnDataRows, googleProfileFrom } from "./export";

const USER = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";
const AT = new Date("2026-11-20T01:30:00Z"); // 22h30 de 19/11 em Brasília
const VIEWER = "7d1c0a2b-9e8f-4a6b-8c5d-3e2f1a0b9c8d";

const rows: OwnDataRows = {
  badge_prefs: [{ badge_kind: "totem", position: 1, shown: true }],
  item_visibility: [{ item: "portfolio", scope: "members" }, { item: "skills", scope: "team_house" }],
  portfolio_items: [{ id: "item-1", url_enc: "enc:https://exemplo.org/a", kind: "image", title: "Arte", created_at: "2026-11-19T17:00:00+00:00" }],
  activities: [{ title: "Ler o capítulo", origin: "house", due_on: "2026-12-20", status: "approved", refusal_reason: null, delivered_at: "2026-11-19T17:00:00+00:00", approved_at: "2026-11-19T18:00:00+00:00" }],
  activities_created: [{ title: "Levantar demandas", due_on: "2026-12-21", status: "open", created_at: "2026-11-19T16:00:00+00:00" }],
  activity_events: [{ event: "response_approved", actor: false, subject: true, old_due_on: null, new_due_on: null, created_at: "2026-11-19T18:00:00+00:00" }],
  activity_links: [{ activity_id: "act-1", network: "youtube", url_enc: "enc:https://youtube.com/@perfil", updated_at: "2026-11-19T18:30:00+00:00" }],
  problem_reports: [{ route: "/inicio", message: "o botão não responde", status: "handled", created_at: "2026-11-19T17:00:00+00:00" }],
  profile: {
    display_name_enc: "enc:nome",
    municipality_code: 3550308,
    municipality_name: "São Paulo",
    state_code: "SP",
    district_code: 355030878,
    district_name: "Sé",
    neighborhood_enc: "enc:bairro",
    status: "active",
    access_status: "active",
    consent_version: "v1",
    consent_at: "2026-11-19T12:00:00+00:00",
    profile_completed_at: "2026-11-19T12:00:00+00:00",
    created_at: "2026-11-19T11:00:00+00:00",
    updated_at: "2026-11-19T12:00:00+00:00",
  },
  contact: {
    whatsapp_enc: "enc:zap",
    social_links_enc: "enc:redes",
    updated_at: "2026-11-19T12:00:00+00:00",
  },
  profile_photo: { photo_enc: "enc:foto", updated_at: "2026-11-19T12:40:00+00:00" },
  background: {
    education_level_enc: "enc:nivel",
    education_detail_enc: "enc:qual",
    occupation_enc: "enc:atividade",

    updated_at: "2026-11-19T12:30:00+00:00",
  },
  badges: [
    { name: "Falar na tribuna", unit: "São Paulo", seq: 3, reason: "Discursou na sessão.", awarded_at: "2026-11-30T10:00:00+00:00", revoked_at: null, revoked_reason: null, shown: false, position: 2 },
  ],
  badges_granted: [{ name: "Primeiro corte", awarded_at: "2026-11-30T11:00:00+00:00" }],
  team_tasks: [
    { team: "Equipe 1", mission: "Mutirão", title: "Imprimir listas", description: null, due_on: "2026-12-10", status: "approved", points: 20, created_at: "2026-11-27T10:00:00+00:00", delivered_at: "2026-11-28T10:00:00+00:00", approved_at: "2026-11-29T10:00:00+00:00" },
  ],
  team_missions: [
    { team: "Equipe 1", title: "Mutirão", description: "Praça", due_on: "2026-12-20", status: "open", created_at: "2026-11-27T09:00:00+00:00", closed_at: null },
  ],
  team_events: [
    { team: "Equipe 1", event: "task_refused", by_you: true, about_you: true, old_due_on: null, new_due_on: null, refusal_reason: "no_time", created_at: "2026-11-27T11:00:00+00:00" },
  ],
  team_swap_requests: [
    { from_team: "Equipe 1", to_team: null, status: "cancelled", created_at: "2026-12-01T10:00:00+00:00", closed_at: "2026-12-01T11:00:00+00:00" },
    { from_team: "Equipe 1", to_team: "Equipe 2", status: "pending", created_at: "2026-12-02T10:00:00+00:00", closed_at: null },
  ],
  news_reads: [{ title: "Reunião da casa", read_at: "2026-12-03T10:00:00+00:00" }],
  messages: [
    { id: "msg-1", from_me: true, other_id: VIEWER, other_name_enc: "enc:quemviu", body_enc: "enc:oi", created_at: "2026-12-04T10:00:00+00:00", read_at: "2026-12-04T10:05:00+00:00", erased: false },
    { id: "msg-2", from_me: false, other_id: null, other_name_enc: null, body_enc: null, created_at: "2026-12-04T11:00:00+00:00", read_at: null, erased: true },
  ],
  blocked_members: [{ id: VIEWER, name_enc: "enc:quemviu", created_at: "2026-12-05T10:00:00+00:00" }],
  message_reports: [{ about: "conversation", reason: null, status: "open", created_at: "2026-12-06T10:00:00+00:00" }],
  academy_years: [
    { year_enc: "enc:ano2021", state: "approved", decided_at: "2026-11-25T10:00:00+00:00" },
    { year_enc: "enc:ano2023", state: "refused", decided_at: "2026-11-26T10:00:00+00:00" },
    { year_enc: "enc:ano2024", state: "pending", decided_at: null },
  ],
  memberships: [
    { unit_name: "São Paulo", unit_type: "Estado", member_role: "member", joined_at: "2026-11-19T11:00:00+00:00", left_at: null },
  ],
  house_memberships: [
    {
      house_key: "casa-um",
      join_method: "questionnaire",
      consent_version: "termo-1",
      joined_at: "2026-11-19T11:30:00+00:00",
      accepted_at: "2026-11-19T11:30:00+00:00",
      left_at: null,
    },
  ],
  questionnaire_consents: [{ term_version: "termo-1", consented_at: "2026-11-19T11:20:00+00:00" }],
  skills: [{ name: "Teatro", category: "Artes" }],
  skill_suggestions: [{ name: "Cestaria", status: "open", created_at: "2026-11-28T10:00:00+00:00", decided_at: null }],
  questionnaire_result: {
    house_key: "casa-um",
    totem_enc: "enc:totem",
    totem_state: "decided",
    scores_enc: "enc:notas",
    // As últimas respostas guardadas (#256), cifradas.
    answers_enc: "enc:respostasguardadas",
    term_version: "termo-1",
    source: "questionnaire",
    created_at: "2026-11-19T11:25:00+00:00",
  },
  house_analysis_requests: [
    {
      status: "open",
      resolution: null,
      term_version: "termo-1",
      tied_axes: ["house1"],
      answers_enc: "enc:respostas",
      created_at: "2026-11-19T11:26:00+00:00",
      resolved_at: null,
    },
  ],
  questionnaire_access_grants: [{ unit_name: "São Paulo", unit_type: "Estado", granted_at: "2026-11-19T17:00:00+00:00", revoked_at: null }],
  consent_acceptances: [{ version: "v1", accepted_at: "2026-11-19T11:00:00+00:00" }],
  roles: [
    { role: "spokesperson", unit_name: "Equipe 1", unit_type: "Equipe", house_key: null, granted_at: "2026-11-19T13:00:00+00:00", revoked_at: null },
    { role: "house_coordinator", unit_name: "Região 1", unit_type: "Região", house_key: "casa-fora-da-config", granted_at: "2026-11-19T14:00:00+00:00", revoked_at: null },
  ],
  audit_events: [
    { event: "questionnaire_consented", reason: null, term_version: "termo-1", house_key: null, created_at: "2026-11-19T11:20:00+00:00" },
    { event: "house_accepted", reason: "questionnaire", term_version: "termo-1", house_key: "casa-um", created_at: "2026-11-19T11:30:00+00:00" },
    { event: "data_exported", reason: null, term_version: null, house_key: null, created_at: "2026-11-20T01:30:00+00:00" },
  ],
  relocations: [{ from_unit: "Região 1", to_unit: "Região 2", relocated_at: "2026-11-21T10:00:00+00:00" }],
  points: [
    { points: 10, reason: "course", elective: true, house_key: "casa-um", title: "Curso aberto", adjustment_reason: null, created_at: "2026-11-22T10:00:00+00:00" },
    { points: -4, reason: "adjustment", elective: true, house_key: "casa-um", title: null, adjustment_reason: "error", created_at: "2026-11-23T10:00:00+00:00" },
  ],
  relocation_requests: [
    { from_unit: "Região 1", to_unit: "Região 2", reason: "house_balance", reason_note: null, status: "refused", created_at: "2026-11-20T10:00:00+00:00", closed_at: "2026-11-21T09:00:00+00:00" },
    { from_unit: "Região 1", to_unit: "Região 2", reason: "other", reason_note: "Mudança de turno", status: "expired", created_at: "2026-11-01T10:00:00+00:00", closed_at: "2026-11-15T10:00:00+00:00" },
  ],
  series: [{ house_key: "casa-um", from_level: "d", to_level: "c", reason: "trail_done", created_at: "2026-11-22T10:00:00+00:00" }],
  series_trail: [{ item: "analysis", status: "delivered", columns: null, analysis_enc: "enc:minha análise", profile_reason: null, return_reason: null, delivered_at: "2026-11-23T10:00:00+00:00", confirmed_at: null }],
  series_trail_links: [{ network: "youtube", url_enc: "enc:https://youtube.com/@trilha", updated_at: "2026-11-23T10:00:00+00:00" }],
  series_trail_videos: [{ url: "https://youtu.be/analise", updated_at: "2026-11-22T10:00:00+00:00" }],
  contact_views: [
    { viewer_id: VIEWER, viewer_name_enc: "enc:quemviu", kind: "whatsapp", viewed_at: "2026-11-19T15:00:00+00:00" },
    { viewer_id: null, viewer_name_enc: null, kind: "email", viewed_at: "2026-11-19T16:00:00+00:00" },
  ],
  contact_requests: [
    { side: "requester", status: "pending", kinds: [], created_at: "2026-11-19T17:00:00+00:00", decided_at: null },
    { side: "owner", status: "granted", kinds: ["whatsapp", "email"], created_at: "2026-11-19T18:00:00+00:00", decided_at: "2026-11-19T18:30:00+00:00" },
  ],
};

const plain: Record<string, string> = {
  "enc:nome": "Maria Aparecida",
  "enc:bairro": "Vila Exemplo",
  "enc:zap": "+5511987654321",
  "enc:redes": JSON.stringify(["https://exemplo.org/maria"]),
  "enc:quemviu": "Joana Coordena",
  "enc:oi": "Oi, tudo bem?",
  "enc:totem": "AB",
  "enc:https://exemplo.org/a": "https://exemplo.org/a",
  "enc:https://youtube.com/@perfil": "https://youtube.com/@perfil",
  "enc:minha análise": "minha análise",
  "enc:https://youtube.com/@trilha": "https://youtube.com/@trilha",
  "enc:respostas": JSON.stringify({ q01: -3, q02: 2 }),
  "enc:notas": JSON.stringify({ house1: -40, house2: 75, totem1: 0, totem2: -100 }),
  "enc:nivel": "college_complete",
  "enc:qual": "Engenharia Civil",
  "enc:atividade": "Professora de matemática",
  "enc:ano2021": "2021",
  "enc:ano2023": "2023",
  "enc:ano2024": "2024",
  "enc:foto": "UklGRgAAAABXRUJQ",
  "enc:respostasguardadas": JSON.stringify({ q01: -5, q02: 3, q03: 1 }),
};

function fakeDecrypt() {
  const seen: CipherContext[] = [];
  const decrypt = vi.fn(async (value: string, ctx: CipherContext) => {
    seen.push(ctx);
    const out = plain[value];
    if (out === undefined) throw new Error("decrypt_failed");
    return out;
  });
  return { decrypt, seen };
}

const build = (over: Partial<Parameters<typeof buildOwnDataExport>[0]> = {}) =>
  buildOwnDataExport({
    rows,
    userId: USER,
    loginEmail: "maria@exemplo.org",
    generatedAt: AT,
    description: "Cópia dos seus dados.",
    houseNames: { "casa-um": "Casa Um" },
    contactRequestOtherSide: "Membro da equipe",
    decrypt: fakeDecrypt().decrypt,
    ...over,
  });

describe("buildOwnDataExport", () => {
  it("pedido de contato: quem pediu nunca leva a data da decisão, nem se o banco a mandar (#534)", async () => {
    const out = await build({
      rows: { ...rows, contact_requests: [{ side: "requester", status: "not_granted", kinds: [], created_at: "2026-11-19T17:00:00+00:00", decided_at: "2026-11-19T17:10:00+00:00" }] },
    });
    expect(out.pedidosDeContato).toEqual([
      { lado: "voce_pediu", outraPessoa: "Membro da equipe", situacao: "not_granted", tipos: [], pedidoEm: "2026-11-19T17:00:00+00:00", decididoEm: null },
    ]);
  });

  it("traz todos os campos, decifrados, com as chaves em português", async () => {
    expect(await build()).toEqual({
      sobre: { formato: 28, geradoEm: "2026-11-20T01:30:00.000Z", descricao: "Cópia dos seus dados." },
      conta: { emailDeLogin: "maria@exemplo.org", perfilDoGoogle: null },
      perfil: {
        nome: "Maria Aparecida",
        municipio: { codigoIbge: 3550308, nome: "São Paulo", uf: "SP" },
        perfilCompletoEm: "2026-11-19T12:00:00+00:00",
        distrito: { codigoIbge: 355030878, nome: "Sé" },
        bairro: "Vila Exemplo",
        situacaoDaConta: "active",
        liberacaoDeAcesso: "active",
        termoDeConsentimento: { versao: "v1", aceitoEm: "2026-11-19T12:00:00+00:00" },
        criadoEm: "2026-11-19T11:00:00+00:00",
        atualizadoEm: "2026-11-19T12:00:00+00:00",
      },
      contato: { whatsapp: "+5511987654321", redesSociais: ["https://exemplo.org/maria"], atualizadoEm: "2026-11-19T12:00:00+00:00" },
      foto: { formato: "image/webp", dadosBase64: "UklGRgAAAABXRUJQ", atualizadoEm: "2026-11-19T12:40:00+00:00" },
      formacaoEAtividade: {
        nivelDeFormacao: "college_complete",
        qual: "Engenharia Civil",
        atividadeProfissional: "Professora de matemática",
        atualizadoEm: "2026-11-19T12:30:00+00:00",
      },
      tarefasDeEquipe: [
        { equipe: "Equipe 1", missao: "Mutirão", titulo: "Imprimir listas", descricao: null, prazo: "2026-12-10", situacao: "approved", valorEmPontos: 20, criadaEm: "2026-11-27T10:00:00+00:00", entregueEm: "2026-11-28T10:00:00+00:00", aprovadaEm: "2026-11-29T10:00:00+00:00" },
      ],
      medalhasRecebidas: [
        { medalha: "Falar na tribuna", unidade: "São Paulo", numero: 3, justificativa: "Discursou na sessão.", concedidaEm: "2026-11-30T10:00:00+00:00", revogadaEm: null, motivoDaRevogacao: null, apareceNoPerfil: false, posicaoNoPerfil: 2 },
      ],
      medalhasConcedidas: [{ medalha: "Primeiro corte", concedidaEm: "2026-11-30T11:00:00+00:00" }],
      missoesSobSuaResponsabilidade: [
        { equipe: "Equipe 1", titulo: "Mutirão", descricao: "Praça", prazo: "2026-12-20", situacao: "open", criadaEm: "2026-11-27T09:00:00+00:00", encerradaEm: null },
      ],
      registrosDeMissoes: [
        { equipe: "Equipe 1", evento: "task_refused", feitoPorVoce: true, sobreVoce: true, prazoAnterior: null, prazoNovo: null, motivoDaRecusa: "no_time", em: "2026-11-27T11:00:00+00:00" },
      ],
      pedidosDeTrocaDeEquipe: [
        { deEquipe: "Equipe 1", paraEquipe: null, situacao: "cancelado", pedidoEm: "2026-12-01T10:00:00+00:00", encerradoEm: "2026-12-01T11:00:00+00:00" },
        { deEquipe: "Equipe 1", paraEquipe: "Equipe 2", situacao: "pendente", pedidoEm: "2026-12-02T10:00:00+00:00", encerradoEm: null },
      ],
      novidadesLidas: [{ titulo: "Reunião da casa", lidaEm: "2026-12-03T10:00:00+00:00" }],
      mensagens: [
        { de: "voce", outraPessoa: "Joana Coordena", texto: "Oi, tudo bem?", enviadaEm: "2026-12-04T10:00:00+00:00", lidaEm: "2026-12-04T10:05:00+00:00", apagada: false },
        { de: "outra_pessoa", outraPessoa: null, texto: null, enviadaEm: "2026-12-04T11:00:00+00:00", lidaEm: null, apagada: true },
      ],
      pessoasQueVoceBloqueou: [{ nome: "Joana Coordena", em: "2026-12-05T10:00:00+00:00" }],
      denunciasDeMensagem: [{ sobre: "conversa", motivo: null, situacao: "aberta", em: "2026-12-06T10:00:00+00:00" }],
      participacaoAnterior: {
        anos: [
          { ano: 2021, situacao: "aprovado", decididoEm: "2026-11-25T10:00:00+00:00" },
          { ano: 2023, situacao: "recusado", decididoEm: "2026-11-26T10:00:00+00:00" },
          { ano: 2024, situacao: "pendente", decididoEm: null },
        ],
        vezesAprovadas: 1,
      },
      vinculos: [{ unidade: "São Paulo", tipo: "Estado", papelNoGrupo: "member", entrouEm: "2026-11-19T11:00:00+00:00", saiuEm: null }],
      casas: [
        {
          casa: "Casa Um",
          formaDeEntrada: "questionnaire",
          versaoDoTermo: "termo-1",
          entrouEm: "2026-11-19T11:30:00+00:00",
          aceitaEm: "2026-11-19T11:30:00+00:00",
          saiuEm: null,
        },
      ],
      resultadoDoQuestionario: {
        casaSugerida: "Casa Um",
        totem: "AB",
        situacaoDoTotem: "decided",
        respostasGuardadas: { q01: -5, q02: 3, q03: 1 },
        notasPorEixo: { eixo1: -40, eixo2: 75, eixo3: 0, eixo4: -100 },
        versaoDoTermo: "termo-1",
        origem: "questionnaire",
        em: "2026-11-19T11:25:00+00:00",
      },
      acessosDelegados: [{ unidade: "São Paulo", tipo: "Estado", concedidoEm: "2026-11-19T17:00:00+00:00", revogadoEm: null }],
      pedidosDeAnalise: [
        {
          situacao: "open",
          resolucao: null,
          versaoDoTermo: "termo-1",
          eixosEmpatados: ["house1"],
          respostas: { q01: -3, q02: 2 },
          criadoEm: "2026-11-19T11:26:00+00:00",
          resolvidoEm: null,
        },
      ],
      termosDeConsentimento: [{ versao: "v1", aceitoEm: "2026-11-19T11:00:00+00:00" }],
      termosDoQuestionario: [{ versao: "termo-1", aceitoEm: "2026-11-19T11:20:00+00:00" }],
      relatosDeProblema: [{ tela: "/inicio", mensagem: "o botão não responde", situacao: "tratado", em: "2026-11-19T17:00:00+00:00" }],
      atividades: [{ titulo: "Ler o capítulo", origem: "casa", prazo: "2026-12-20", situacao: "aprovada", motivoDaRecusa: null, entregueEm: "2026-11-19T17:00:00+00:00", aprovadaEm: "2026-11-19T18:00:00+00:00" }],
      atividadesCriadas: [{ titulo: "Levantar demandas", prazo: "2026-12-21", situacao: "aberta", criadaEm: "2026-11-19T16:00:00+00:00" }],
      registrosDeAtividades: [{ evento: "response_approved", feitoPorVoce: false, sobreVoce: true, prazoAnterior: null, prazoNovo: null, em: "2026-11-19T18:00:00+00:00" }],
      linksDasRedes: [{ rede: "youtube", link: "https://youtube.com/@perfil", em: "2026-11-19T18:30:00+00:00" }],
      portfolio: [{ titulo: "Arte", tipo: "arte", link: "https://exemplo.org/a", em: "2026-11-19T17:00:00+00:00" }],
      medalhasDoPerfil: [{ tipo: "totem", posicao: 1, aparece: true }],
      quemVeMeuPerfil: [{ item: "portfólio", publico: "todos os membros" }, { item: "habilidades", publico: "equipe e casa" }],
      habilidades: [{ nome: "Teatro", grupo: "Artes" }],
      sugestoesDeHabilidade: [{ nome: "Cestaria", estado: "open", sugeridaEm: "2026-11-28T10:00:00+00:00", decididaEm: null }],
      papeis: [
        { papel: "spokesperson", unidade: "Equipe 1", tipo: "Equipe", casa: null, concedidoEm: "2026-11-19T13:00:00+00:00", revogadoEm: null },
        // Casa que não está mais na config: aparece pela chave.
        { papel: "house_coordinator", unidade: "Região 1", tipo: "Região", casa: "casa-fora-da-config", concedidoEm: "2026-11-19T14:00:00+00:00", revogadoEm: null },
      ],
      registrosSobreVoce: [
        { evento: "questionnaire_consented", motivo: null, versaoDoTermo: "termo-1", casa: null, em: "2026-11-19T11:20:00+00:00" },
        { evento: "house_accepted", motivo: "questionnaire", versaoDoTermo: "termo-1", casa: "Casa Um", em: "2026-11-19T11:30:00+00:00" },
        { evento: "data_exported", motivo: null, versaoDoTermo: null, casa: null, em: "2026-11-20T01:30:00+00:00" },
      ],
      // Remanejamento (ADR 0028): origem, destino e data, sem quem autorizou.
      remanejamentos: [{ de: "Região 1", para: "Região 2", em: "2026-11-21T10:00:00+00:00" }],
      // Pontos (#32): a casa é a que recebe o crédito; sem quem aprovou nem quem corrigiu.
      pontos: [
        { pontos: 10, origem: "curso", optativo: true, casa: "Casa Um", titulo: "Curso aberto", motivoDaCorrecao: null, em: "2026-11-22T10:00:00+00:00" },
        { pontos: -4, origem: "correcao", optativo: true, casa: "Casa Um", titulo: null, motivoDaCorrecao: "erro", em: "2026-11-23T10:00:00+00:00" },
      ],
      pedidosDeRemanejamento: [
        { de: "Região 1", para: "Região 2", motivo: "equilibrar as casas", situacao: "recusado", pedidoEm: "2026-11-20T10:00:00+00:00", encerradoEm: "2026-11-21T09:00:00+00:00" },
        { de: "Região 1", para: "Região 2", motivo: "Mudança de turno", situacao: "expirado", pedidoEm: "2026-11-01T10:00:00+00:00", encerradoEm: "2026-11-15T10:00:00+00:00" },
      ],
      // Séries (ADR 0029): de, para, motivo e data, sem quem decidiu.
      series: [{ casa: "Casa Um", de: "d", para: "c", motivo: "trail_done", em: "2026-11-22T10:00:00+00:00" }],
      trilha: [{ item: "analysis", situacao: "delivered", colunas: null, analise: "minha análise", motivoDoPerfilAntigo: null, motivoDaDevolucao: null, entregueEm: "2026-11-23T10:00:00+00:00", confirmadoEm: null }],
      trilhaLinks: [{ rede: "youtube", link: "https://youtube.com/@trilha", em: "2026-11-23T10:00:00+00:00" }],
      trilhaVideos: [{ link: "https://youtu.be/analise", em: "2026-11-22T10:00:00+00:00" }],
      quemViuSeuContato: [
        { quem: "Joana Coordena", contato: "whatsapp", em: "2026-11-19T15:00:00+00:00" },
        { quem: null, contato: "email", em: "2026-11-19T16:00:00+00:00" },
      ],
      // Pedidos de contato (#534): a outra ponta só como "membro da equipe"; quem pediu nunca tem a data da decisão.
      pedidosDeContato: [
        { lado: "voce_pediu", outraPessoa: "Membro da equipe", situacao: "pending", tipos: [], pedidoEm: "2026-11-19T17:00:00+00:00", decididoEm: null },
        {
          lado: "pediram_a_voce",
          outraPessoa: "Membro da equipe",
          situacao: "granted",
          tipos: ["whatsapp", "email"],
          pedidoEm: "2026-11-19T18:00:00+00:00",
          decididoEm: "2026-11-19T18:30:00+00:00",
        },
      ],
    });
  });

  it("decifra cada campo com o AAD da sua coluna e do id da pessoa (ADR 0003)", async () => {
    const { decrypt, seen } = fakeDecrypt();
    await build({ decrypt });
    expect(seen).toEqual(
      expect.arrayContaining([
        { table: "profiles", column: "display_name_enc", rowId: USER },
        { table: "profiles", column: "neighborhood_enc", rowId: USER },
        { table: "profile_contacts", column: "whatsapp_enc", rowId: USER },
        { table: "profile_contacts", column: "social_links_enc", rowId: USER },
        // Formação e atividade (#304): cifradas na linha da própria pessoa.
        { table: "profile_background", column: "education_level_enc", rowId: USER },
        { table: "profile_background", column: "education_detail_enc", rowId: USER },
        { table: "profile_background", column: "occupation_enc", rowId: USER },
        // Participação anterior no programa (#397): os anos, cifrados na linha da própria pessoa.
        { table: "profile_academy_years", column: "year_enc", rowId: USER },
        // A miniatura da foto (#308), em base64, cifrada na linha da própria pessoa.
        { table: "profile_photos", column: "photo_enc", rowId: USER },
        // O nome de quem viu o contato é da linha dela (#119).
        { table: "profiles", column: "display_name_enc", rowId: VIEWER },
        // Totem e respostas do questionário (ADR 0014): cifrados na linha da própria pessoa.
        { table: "questionnaire_results", column: "totem_enc", rowId: USER },
        { table: "questionnaire_results", column: "answers_enc", rowId: USER },
        { table: "house_analysis_requests", column: "answers_enc", rowId: USER },
        { table: "questionnaire_results", column: "scores_enc", rowId: USER },
        // O link do portfólio (#70): o AAD usa o id da linha do item.
        { table: "portfolio_items", column: "url_enc", rowId: "item-1" },
        // A mensagem (ADR 0023): o AAD usa o id da própria linha.
        { table: "messages", column: "body_enc", rowId: "msg-1" },
        // O link de uma rede (#742): o AAD é a linha, atividade:pessoa:rede.
        { table: "activity_response_links", column: "url_enc", rowId: `act-1_${USER}_youtube` },
        { table: "series_trail_items", column: "analysis_enc", rowId: USER },
        { table: "series_trail_links", column: "url_enc", rowId: `${USER}_youtube` },
      ]),
    );
    expect(seen).toHaveLength(23);
  });

  it("não leva HMAC, valor cifrado nem o id interno, mesmo se o banco mandar a mais", async () => {
    const extra = {
      ...rows,
      contact: { ...rows.contact, whatsapp_hmac: "a".repeat(64) },
      profile: { ...rows.profile, id: USER },
    };
    const text = serializeExport(await build({ rows: ownDataRowsSchema.parse(extra) }));
    expect(text).not.toMatch(/hmac/i);
    expect(text).not.toContain("a".repeat(64));
    expect(text).not.toContain("enc:");
    expect(text).not.toContain(USER);
    expect(text).not.toContain(VIEWER);
  });

  it("nome de quem viu que não decifra vira null e avisa só a coluna (#119)", async () => {
    const onDecryptError = vi.fn();
    const broken = { ...rows, contact_views: [{ ...rows.contact_views[0]!, viewer_name_enc: "enc:estragado" }] };
    const out = await build({ rows: broken, onDecryptError });
    expect(out.quemViuSeuContato).toEqual([{ quem: null, contato: "whatsapp", em: "2026-11-19T15:00:00+00:00" }]);
    expect(onDecryptError).toHaveBeenCalledWith("viewer_name_enc", expect.any(Error));
  });

  it("valor que não decifra vira null, avisa só a coluna e o resto do arquivo sai", async () => {
    const onDecryptError = vi.fn();
    const broken = { ...rows, profile: { ...rows.profile!, display_name_enc: "enc:estragado" } };
    const out = await build({ rows: broken, onDecryptError });
    expect(out.perfil?.nome).toBeNull();
    expect(out.contato?.whatsapp).toBe("+5511987654321");
    expect(onDecryptError).toHaveBeenCalledWith("display_name_enc", expect.any(Error));
  });

  it("redes que não são uma lista de textos viram null", async () => {
    const onDecryptError = vi.fn();
    const decrypt = async (v: string) => (v === "enc:redes" ? "{nao é json" : (plain[v] ?? ""));
    const out = await build({ decrypt, onDecryptError });
    expect(out.contato?.redesSociais).toBeNull();
    expect(onDecryptError).toHaveBeenCalledWith("social_links_enc", expect.anything());
  });

  it("sem redes cadastradas: lista vazia; sem aceite do termo: versão e data nulas", async () => {
    const out = await build({
      rows: {
        ...rows,
        profile: { ...rows.profile!, consent_version: "none", consent_at: "2026-11-19T11:00:00+00:00" },
        contact: { ...rows.contact!, social_links_enc: null },
      },
    });
    expect(out.contato?.redesSociais).toEqual([]);
    expect(out.perfil?.termoDeConsentimento).toEqual({ versao: null, aceitoEm: null });
  });

  it("participação anterior: situação de cada ano, e 'quantas vezes' conta só os aprovados", async () => {
    const out = await build();
    expect(out.participacaoAnterior?.vezesAprovadas).toBe(1);
    expect(out.participacaoAnterior?.anos?.map((a) => a.situacao)).toEqual(["aprovado", "recusado", "pendente"]);
  });

  it("sem declaração a participação é nula; ano que não decifra mantém a situação e some o ano", async () => {
    expect((await build({ rows: { ...rows, academy_years: [] } })).participacaoAnterior).toBeNull();
    const seen: string[] = [];
    const broken = await build({
      rows: { ...rows, academy_years: [{ year_enc: "enc:estragado", state: "approved", decided_at: "2026-11-25T10:00:00+00:00" }, rows.academy_years[2]!] },
      onDecryptError: (column) => seen.push(column),
    });
    expect(broken.participacaoAnterior).toEqual({ anos: null, vezesAprovadas: null });
    expect(seen).toContain("year_enc");
  });

  it("traz as medalhas recebidas, com o número de ordem e a justificativa (#34)", async () => {
    expect((await build({ rows })).medalhasRecebidas).toEqual([
      { medalha: "Falar na tribuna", unidade: "São Paulo", numero: 3, justificativa: "Discursou na sessão.", concedidaEm: "2026-11-30T10:00:00+00:00", revogadaEm: null, motivoDaRevogacao: null, apareceNoPerfil: false, posicaoNoPerfil: 2 },
    ]);
  });

  it("export sem a escolha do perfil ainda é aceito: a medalha aparece, sem posição (#37)", async () => {
    const before = rows.badges.map((badge) => Object.fromEntries(Object.entries(badge).filter(([key]) => key !== "shown" && key !== "position")));
    expect((await build({ rows: ownDataRowsSchema.parse({ ...rows, badges: before }) })).medalhasRecebidas[0]).toMatchObject({ apareceNoPerfil: true, posicaoNoPerfil: null });
  });

  it("export antigo, sem a lista de medalhas, ainda é aceito (#34)", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => key !== "badges" && key !== "badges_granted"));
    expect((await build({ rows: ownDataRowsSchema.parse(old) })).medalhasRecebidas).toEqual([]);
    expect((await build({ rows: ownDataRowsSchema.parse(old) })).medalhasConcedidas).toEqual([]);
  });

  it("export antigo, sem as missões de equipe, ainda é aceito (#430)", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => !["team_tasks", "team_missions", "team_events"].includes(key)));
    const out = await build({ rows: ownDataRowsSchema.parse(old) });
    expect(out).toMatchObject({ tarefasDeEquipe: [], missoesSobSuaResponsabilidade: [], registrosDeMissoes: [] });
  });

  it("a tarefa sem valor, de export antigo, vale 0; o lançamento dela sai com o título (#834)", async () => {
    const team_tasks = rows.team_tasks.map((task) => Object.fromEntries(Object.entries(task).filter(([key]) => key !== "points")));
    const points = [{ points: 20, reason: "team_task", elective: false, house_key: null, title: "Imprimir listas", adjustment_reason: null, created_at: "2026-11-29T10:00:00+00:00" }];
    const out = await build({ rows: ownDataRowsSchema.parse({ ...rows, team_tasks, points }) });
    expect(out.tarefasDeEquipe[0]?.valorEmPontos).toBe(0);
    expect(out.pontos).toEqual([{ pontos: 20, origem: "tarefa_de_equipe", optativo: false, casa: null, titulo: "Imprimir listas", motivoDaCorrecao: null, em: "2026-11-29T10:00:00+00:00" }]);
  });

  it("traz os pedidos de troca de equipe; \"qualquer outra\" vem como equipe nula (#607)", async () => {
    expect((await build()).pedidosDeTrocaDeEquipe).toEqual([
      { deEquipe: "Equipe 1", paraEquipe: null, situacao: "cancelado", pedidoEm: "2026-12-01T10:00:00+00:00", encerradoEm: "2026-12-01T11:00:00+00:00" },
      { deEquipe: "Equipe 1", paraEquipe: "Equipe 2", situacao: "pendente", pedidoEm: "2026-12-02T10:00:00+00:00", encerradoEm: null },
    ]);
  });

  it("a situação de cada pedido de troca sai em português (#607)", async () => {
    const statuses = ["pending", "approved", "moved", "refused", "cancelled", "expired", "closed"];
    const team_swap_requests = statuses.map((status) => ({ from_team: "Equipe 1", to_team: null, status, created_at: "2026-12-01T10:00:00+00:00", closed_at: null }));
    const out = await build({ rows: ownDataRowsSchema.parse({ ...rows, team_swap_requests }) });
    expect(out.pedidosDeTrocaDeEquipe.map((r) => r.situacao)).toEqual(["pendente", "aprovado", "movido", "recusado", "cancelado", "expirado", "encerrado"]);
  });

  it("export antigo, sem as novidades lidas, ainda é aceito (#307)", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => key !== "news_reads"));
    expect((await build({ rows: ownDataRowsSchema.parse(old) })).novidadesLidas).toEqual([]);
  });

  it("export antigo, sem os links das redes, ainda é aceito (#742)", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => key !== "activity_links"));
    expect((await build({ rows: ownDataRowsSchema.parse(old) })).linksDasRedes).toEqual([]);
  });

  it("export antigo, sem os pedidos de troca de equipe, ainda é aceito (#607)", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => key !== "team_swap_requests"));
    expect((await build({ rows: ownDataRowsSchema.parse(old) })).pedidosDeTrocaDeEquipe).toEqual([]);
  });

  it("export antigo, sem a lista de anos, ainda é aceito", async () => {
    const old = Object.fromEntries(Object.entries(rows).filter(([key]) => key !== "academy_years"));
    expect((await build({ rows: old as typeof rows })).participacaoAnterior).toBeNull();
  });

  it("formação e atividade que não decifram viram null, sem derrubar o resto", async () => {
    const seen: string[] = [];
    const out = await build({
      rows: { ...rows, background: { ...rows.background!, education_detail_enc: "enc:estragado" } },
      onDecryptError: (column) => seen.push(column),
    });
    expect(out.formacaoEAtividade).toMatchObject({ nivelDeFormacao: "college_complete", qual: null, atividadeProfissional: "Professora de matemática" });
    expect(seen).toContain("education_detail_enc");
    expect(out.perfil?.nome).toBe("Maria Aparecida");
  });

  it("foto que não decifra vira null, sem derrubar o resto, e o servidor registra só a coluna (#308)", async () => {
    const seen: string[] = [];
    const out = await build({ rows: { ...rows, profile_photo: { photo_enc: "enc:estragado", updated_at: "2026-11-19T12:40:00+00:00" } }, onDecryptError: (column) => seen.push(column) });
    expect(out.foto).toEqual({ formato: "image/webp", dadosBase64: null, atualizadoEm: "2026-11-19T12:40:00+00:00" });
    expect(seen).toContain("photo_enc");
    expect(out.perfil?.nome).toBe("Maria Aparecida");
  });

  it("quem ainda não tem perfil recebe perfil e contato nulos e listas vazias", async () => {
    const out = await build({
      rows: {
        badge_prefs: [],
        item_visibility: [],
        problem_reports: [],
        portfolio_items: [],
        activities: [],
        activities_created: [],
        activity_events: [],
        activity_links: [],
        profile: null,
        contact: null,
        profile_photo: null,
        background: null,
        academy_years: [],
        badges: [],
        badges_granted: [],
        team_tasks: [],
        team_missions: [],
        team_events: [],
        team_swap_requests: [],
        news_reads: [],
        messages: [],
        blocked_members: [],
        message_reports: [],
        memberships: [],
        house_memberships: [],
        questionnaire_consents: [],
        skills: [],
        skill_suggestions: [],
        questionnaire_result: null,
        house_analysis_requests: [],
        questionnaire_access_grants: [],
        consent_acceptances: [],
        roles: [],
        audit_events: [],
        relocations: [],
        points: [],
        relocation_requests: [],
        series: [],
        series_trail: [],
        series_trail_links: [],
        series_trail_videos: [],
        contact_views: [],
        contact_requests: [],
      },
      loginEmail: null,
    });
    expect(out).toMatchObject({
      conta: { emailDeLogin: null },
      perfil: null,
      contato: null,
      foto: null,
      formacaoEAtividade: null,
      participacaoAnterior: null,
      vinculos: [],
      casas: [],
      termosDeConsentimento: [],
      termosDoQuestionario: [],
      medalhasDoPerfil: [],
      quemVeMeuPerfil: [],
      habilidades: [],
      sugestoesDeHabilidade: [],
      resultadoDoQuestionario: null,
      acessosDelegados: [],
      pedidosDeAnalise: [],
      papeis: [],
      registrosSobreVoce: [],
      remanejamentos: [],
      pontos: [],
      pedidosDeRemanejamento: [],
      series: [],
      trilha: [],
      trilhaLinks: [],
      trilhaVideos: [],
      quemViuSeuContato: [],
    });
  });
});

describe("totem e respostas cifrados", () => {
  it("decifra o totem e as respostas com o AAD tabela.coluna.id-da-pessoa", async () => {
    const { decrypt, seen } = fakeDecrypt();
    await build({ decrypt });
    expect(seen).toContainEqual({ table: "questionnaire_results", column: "totem_enc", rowId: USER });
    expect(seen).toContainEqual({ table: "questionnaire_results", column: "answers_enc", rowId: USER });
    expect(seen).toContainEqual({ table: "house_analysis_requests", column: "answers_enc", rowId: USER });
  });

  it("resultado sem respostas guardadas (anterior à mudança ou decidido pela coordenação): respostasGuardadas nulo", async () => {
    const out = await build({ rows: { ...rows, questionnaire_result: { ...rows.questionnaire_result!, answers_enc: null } } });
    expect(out.resultadoDoQuestionario).toMatchObject({ respostasGuardadas: null });
  });

  it("totem ou respostas que não decifram viram null, registrando só o nome da coluna", async () => {
    const onDecryptError = vi.fn();
    const broken = {
      ...rows,
      questionnaire_result: { ...rows.questionnaire_result!, totem_enc: "enc:estragado" },
      house_analysis_requests: [{ ...rows.house_analysis_requests[0]!, answers_enc: "enc:estragado" }],
    };
    const out = await build({ rows: broken, onDecryptError });
    expect(out.resultadoDoQuestionario?.totem).toBeNull();
    expect(out.pedidosDeAnalise[0]?.respostas).toBeNull();
    expect(onDecryptError.mock.calls.map((c) => c[0])).toEqual(["totem_enc", "answers_enc"]);
  });

  it.each(["pending", "undecided"] as const)("totem %s (nulo no banco, #197): sai nulo com a situação explícita, sem decifrar nem registrar erro", async (totemState) => {
    const { decrypt, seen } = fakeDecrypt();
    const onDecryptError = vi.fn();
    const pending = { ...rows, questionnaire_result: { ...rows.questionnaire_result!, totem_enc: null, totem_state: totemState } };
    const out = await build({ rows: pending, decrypt, onDecryptError });
    expect(out.resultadoDoQuestionario?.totem).toBeNull();
    expect(out.resultadoDoQuestionario?.situacaoDoTotem).toBe(totemState);
    expect(seen).not.toContainEqual({ table: "questionnaire_results", column: "totem_enc", rowId: USER });
    expect(onDecryptError).not.toHaveBeenCalledWith("totem_enc", expect.anything());
  });

  it("pedido resolvido (sem respostas) fica com respostas nulas, sem tentar decifrar", async () => {
    const { decrypt } = fakeDecrypt();
    const out = await build({ decrypt, rows: { ...rows, house_analysis_requests: [{ ...rows.house_analysis_requests[0]!, status: "resolved", answers_enc: null }] } });
    expect(out.pedidosDeAnalise[0]?.respostas).toBeNull();
  });
});

describe("notas dos eixos", () => {
  it("resultado antigo, sem notas: notasPorEixo nulo, sem tentar decifrar", async () => {
    const { decrypt, seen } = fakeDecrypt();
    const out = await build({ decrypt, rows: { ...rows, questionnaire_result: { ...rows.questionnaire_result!, scores_enc: null } } });
    expect(out.resultadoDoQuestionario?.notasPorEixo).toBeNull();
    expect(seen.map((c) => c.column)).not.toContain("scores_enc");
  });

  it("notas que não decifram ou com formato errado viram null, registrando só o nome da coluna", async () => {
    for (const broken of ["enc:estragado", "enc:notas-ruins"]) {
      const onDecryptError = vi.fn();
      const decrypt = async (value: string) => {
        if (value === "enc:notas-ruins") return JSON.stringify({ house1: "x" });
        const out = plain[value];
        if (out === undefined) throw new Error("decrypt_failed");
        return out;
      };
      const out = await build({ rows: { ...rows, questionnaire_result: { ...rows.questionnaire_result!, scores_enc: broken } }, decrypt, onDecryptError });
      expect(out.resultadoDoQuestionario?.notasPorEixo).toBeNull();
      expect(onDecryptError.mock.calls.map((c) => c[0])).toEqual(["scores_enc"]);
    }
  });
});

describe("ownDataRowsSchema", () => {
  it("perfil incompleto (ADR 0017): exporta com nome e município nulos e perfilCompletoEm nulo, sem quebrar", async () => {
    const incomplete: OwnDataRows = {
      ...rows,
      profile: { ...rows.profile!, display_name_enc: null, municipality_code: null, municipality_name: null, state_code: null, district_code: null, district_name: null, neighborhood_enc: null, consent_version: null, consent_at: null, profile_completed_at: null },
      contact: null,
      profile_photo: null,
      background: null,
    };
    const out = await build({ rows: incomplete });
    expect(out.perfil).toMatchObject({ nome: null, municipio: null, perfilCompletoEm: null, termoDeConsentimento: { versao: null, aceitoEm: null } });
  });

  it("cada mensagem decifra com o AAD da própria linha, e o nome com o do outro", async () => {
    const contexts: CipherContext[] = [];
    const fake = fakeDecrypt();
    await build({ decrypt: async (value, context) => (contexts.push(context), fake.decrypt(value, context)) });
    expect(contexts).toContainEqual({ table: "messages", column: "body_enc", rowId: "msg-1" });
    expect(contexts).toContainEqual({ table: "profiles", column: "display_name_enc", rowId: VIEWER });
  });

  it("recusa um formato inesperado do banco", () => {
    expect(ownDataRowsSchema.safeParse({ profile: null }).success).toBe(false);
  });
});

describe("serializeExport", () => {
  it("JSON indentado, em UTF-8 sem escapar acentos, terminando em quebra de linha", async () => {
    const text = serializeExport(await build());
    expect(text).toContain('\n  "perfil": {');
    expect(text).toContain("São Paulo");
    expect(text.endsWith("}\n")).toBe(true);
    expect(JSON.parse(text).perfil.nome).toBe("Maria Aparecida");
  });
});

describe("exportFilename", () => {
  it("usa a data de Brasília", () => {
    expect(exportFilename(AT)).toBe("meus-dados-2026-11-19.json");
    expect(exportFilename(new Date("2026-11-20T03:00:00Z"))).toBe("meus-dados-2026-11-20.json");
  });
});

describe("isSameOrigin", () => {
  it("aceita só a origem do site", () => {
    expect(isSameOrigin("https://app.exemplo.org", "https://app.exemplo.org")).toBe(true);
    expect(isSameOrigin("https://mal.exemplo", "https://app.exemplo.org")).toBe(false);
    expect(isSameOrigin("http://app.exemplo.org", "https://app.exemplo.org")).toBe(false);
    expect(isSameOrigin(null, "https://app.exemplo.org")).toBe(false);
    expect(isSameOrigin("null", "https://app.exemplo.org")).toBe(false);
  });

  // #130: sob uma política `no-referrer` (inclusive herdada sem recarregar), o navegador envia `Origin: null` num POST do
  // próprio site. O `Sec-Fetch-Site` é posto pelo navegador e a página não o altera.
  it("`Origin: null` (ou sem Origin) só passa quando o navegador diz que o pedido é do mesmo site", () => {
    expect(isSameOrigin("null", "https://app.exemplo.org", "same-origin")).toBe(true);
    expect(isSameOrigin(null, "https://app.exemplo.org", "same-origin")).toBe(true);
    for (const site of ["cross-site", "same-site", "none", null, undefined]) {
      expect(isSameOrigin("null", "https://app.exemplo.org", site)).toBe(false);
      expect(isSameOrigin(null, "https://app.exemplo.org", site)).toBe(false);
    }
  });

  it("uma origem de outro site nunca passa, nem com `Sec-Fetch-Site: same-origin`", () => {
    expect(isSameOrigin("https://mal.exemplo", "https://app.exemplo.org", "same-origin")).toBe(false);
  });
});

describe("parseMyDataStatus", () => {
  it("só os códigos conhecidos", () => {
    expect(parseMyDataStatus("limite")).toBe("limite");
    expect(parseMyDataStatus("erro")).toBe("erro");
    expect(parseMyDataStatus("<script>")).toBeNull();
    expect(parseMyDataStatus(["erro"])).toBeNull();
  });
});

describe("googleProfileFrom (#378)", () => {
  const dados = { name: "Maria F", full_name: "Maria Ficticia", picture: "https://exemplo.invalid/f.png", sub: "123", email: "m@exemplo.invalid" };

  it("lê só nome, nome completo, foto e e-mail da identidade do Google", () => {
    const user = { identities: [{ provider: "email", identity_data: { name: "outro" } }, { provider: "google", identity_data: dados }] };
    expect(googleProfileFrom(user)).toEqual({ nome: "Maria F", nomeCompleto: "Maria Ficticia", foto: "https://exemplo.invalid/f.png", email: "m@exemplo.invalid" });
  });

  it("identidade do Google só com o e-mail ainda é um perfil; e-mail solto no user_metadata, não", () => {
    const identities = [{ provider: "google", identity_data: { email: "g@exemplo.invalid" } }];
    expect(googleProfileFrom({ identities })).toEqual({ nome: null, nomeCompleto: null, foto: null, email: "g@exemplo.invalid" });
    expect(googleProfileFrom({ identities: [], user_metadata: { email: "l@exemplo.invalid" } })).toBeNull();
  });

  it("sem identidade, usa o user_metadata (e avatar_url como foto)", () => {
    expect(googleProfileFrom({ identities: [], user_metadata: { full_name: "Maria Ficticia", avatar_url: "https://exemplo.invalid/a.png" } })).toEqual({
      nome: null,
      nomeCompleto: "Maria Ficticia",
      foto: "https://exemplo.invalid/a.png",
      email: null,
    });
  });

  it.each([null, undefined, {}, { identities: null, user_metadata: null }, { user_metadata: { email_verified: true, name: 42, full_name: "" } }])(
    "quem não entrou com o Google (%j) não tem perfil",
    (user) => {
      expect(googleProfileFrom(user)).toBeNull();
    },
  );
});
