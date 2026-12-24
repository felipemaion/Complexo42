// "Baixar meus dados" (issue #20; LGPD art. 18, II e V). Regras puras: o formato que o banco
// devolve (`public.export_own_data`, ainda cifrado) e o arquivo que a pessoa recebe. A
// decifragem é injetada (o servidor passa src/server/crypto; os testes, um falso).
//
// O arquivo é para a própria pessoa ler: chaves em português e só dado legível. Fica de fora o
// que é interno ou de terceiros (o banco já não devolve): HMACs, ids de quem concedeu papel ou
// fez a ação, colegas de unidade. Também o próprio id interno, que não diz nada à pessoa.
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";

/** Rota do download (POST do botão na página inicial). */
export const MY_DATA_PATH = "/meus-dados";
/** Parâmetro da página inicial que diz por que o download não saiu. */
export const MY_DATA_STATUS_PARAM = "dados";
export const myDataStatuses = ["limite", "erro"] as const;
export type MyDataStatus = (typeof myDataStatuses)[number];

/** Lê o parâmetro da página inicial; qualquer outro valor é ignorado. */
export function parseMyDataStatus(raw: unknown): MyDataStatus | null {
  return (myDataStatuses as readonly unknown[]).includes(raw) ? (raw as MyDataStatus) : null;
}

/** Códigos do banco das atividades (#527) em português; um código novo sai como veio. */
const activityWords: Readonly<Record<string, string>> = {
  todo: "a fazer", doing: "fazendo", delivered: "entregue", approved: "aprovada", refused: "não vai fazer",
  open: "aberta", closed: "encerrada", cancelled: "cancelada",
  no_time: "sem tempo", not_my_skill: "não é a minha habilidade", conflict: "conflito", other: "outro motivo",
};
const activityWord = (code: string): string => lookupOwn(activityWords, code) ?? code;

/** Versão do formato do arquivo. Mudou um campo? Suba a versão. */
export const exportFormatVersion = 28;

const timestamp = z.string().min(1);

/** A situação do pedido de troca de equipe (#607) em português, para quem lê o arquivo; o que não for conhecido sai como veio. */
const pointOrigins = { activity: "atividade", course: "curso", team_task: "tarefa_de_equipe", adjustment: "correcao" } as const;
const adjustmentReasons = { error: "erro", fraud: "fraude", duplicate: "duplicado" } as const;

const swapSituations: Readonly<Record<string, string>> = {
  pending: "pendente",
  approved: "aprovado",
  moved: "movido",
  refused: "recusado",
  cancelled: "cancelado",
  expired: "expirado",
  closed: "encerrado",
};

/** O motivo do pedido de remanejamento (#753), em português no arquivo. */
const relocationReasons: Readonly<Record<string, string>> = {
  house_balance: "equilibrar as casas",
  team_size: "completar equipe",
  proximity: "proximidade",
  person_asked: "a pessoa pediu",
  other: "outro",
};

/** O que `public.export_own_data()` devolve. */
export const ownDataRowsSchema = z.object({
  profile: z
    .object({
      display_name_enc: z.string().nullable(),
      municipality_code: z.number().int().nullable(),
      municipality_name: z.string().nullable(),
      state_code: z.string().nullable(),
      district_code: z.number().int().nullable(),
      district_name: z.string().nullable(),
      neighborhood_enc: z.string().nullable(),
      status: z.string(),
      access_status: z.string(),
      consent_version: z.string().nullable(),
      consent_at: timestamp.nullable(),
      /** Nulo = perfil incompleto (ADR 0017). */
      profile_completed_at: timestamp.nullable(),
      created_at: timestamp,
      updated_at: timestamp,
    })
    .nullable(),
  contact: z
    .object({
      whatsapp_enc: z.string(),
      social_links_enc: z.string().nullable(),
      updated_at: timestamp,
    })
    .nullable(),
  /** Miniatura da foto (#308), cifrada (base64 do WebP); nulo se nunca enviou. */
  profile_photo: z.object({ photo_enc: z.string(), updated_at: timestamp }).nullable(),
  /** Medalhas do perfil público (#305): tipo, posição e se aparece. Vazio se a pessoa nunca escolheu (vale o padrão). */
  badge_prefs: z.array(z.object({ badge_kind: z.string(), position: z.number().int(), shown: z.boolean() })).default([]),
  /** Quem vê as habilidades e o portfólio (#305). */
  item_visibility: z.array(z.object({ item: z.string(), scope: z.string() })).default([]),
  /** "Reportar problema" (#604): o que a própria pessoa escreveu e em que tela. Vazio em export antigo. */
  problem_reports: z.array(z.object({ route: z.string(), message: z.string(), status: z.string(), created_at: timestamp })).default([]),
  /** Portfólio (#70): o link vem cifrado, com o `id` da linha para o AAD. Vazio em export antigo. */
  portfolio_items: z.array(z.object({ id: z.string(), url_enc: z.string(), kind: z.enum(["video", "image", "text", "other"]), title: z.string(), created_at: timestamp })).default([]),
  /** Medalhas recebidas (#34), inclusive as revogadas. Vazio em export antigo. */
  badges: z
    .array(
      z.object({
        name: z.string(),
        unit: z.string(),
        seq: z.number().int(),
        reason: z.string(),
        awarded_at: timestamp,
        revoked_at: timestamp.nullable(),
        revoked_reason: z.string().nullable(),
        /** A escolha do dono no perfil (#37). Ausente em export antigo: nascia visível e sem posição. */
        shown: z.boolean().default(true),
        position: z.number().int().nullable().default(null),
      }),
    )
    .default([]),
  /** Medalhas que a pessoa concedeu (#34): só nome e data. Vazio em export antigo. */
  badges_granted: z.array(z.object({ name: z.string(), awarded_at: timestamp })).default([]),
  /** Formação e atividade profissional (#304), cifradas; nulo se nunca informou. */
  background: z
    .object({
      education_level_enc: z.string().nullable(),
      education_detail_enc: z.string().nullable(),
      occupation_enc: z.string().nullable(),
      updated_at: timestamp,
    })
    .nullable(),
  /** Participação anterior no programa (#397): um ano por linha, cifrado, com a situação; vazio se nunca declarou (ou export antigo). */
  academy_years: z
    .array(z.object({ year_enc: z.string(), state: z.enum(["pending", "approved", "refused"]), decided_at: timestamp.nullable().default(null) }))
    .default([]),
  /** Missões de equipe (#430): as tarefas em que a pessoa é responsável. Vazio em export antigo. */
  team_tasks: z
    .array(
      z.object({
        team: z.string(),
        mission: z.string(),
        title: z.string(),
        description: z.string().nullable(),
        due_on: z.string(),
        status: z.string(),
        /** O valor da tarefa (#834). Ausente em export antigo. */
        points: z.number().int().default(0),
        created_at: timestamp,
        delivered_at: timestamp.nullable(),
        approved_at: timestamp.nullable(),
      }),
    )
    .default([]),
  /** Missões sob responsabilidade da pessoa (#430). */
  team_missions: z
    .array(
      z.object({
        team: z.string(),
        title: z.string(),
        description: z.string().nullable(),
        due_on: z.string(),
        status: z.string(),
        created_at: timestamp,
        closed_at: timestamp.nullable(),
      }),
    )
    .default([]),
  /** Trilha das missões (#430): o que a pessoa fez ou foi sobre ela, sem ids; o motivo da recusa só na recusa dela. */
  team_events: z
    .array(
      z.object({
        team: z.string().nullable(),
        event: z.string(),
        by_you: z.boolean(),
        about_you: z.boolean(),
        old_due_on: z.string().nullable(),
        new_due_on: z.string().nullable(),
        refusal_reason: z.string().nullable(),
        created_at: timestamp,
      }),
    )
    .default([]),
  /** Atividades (#527): as que respondeu ou recebeu sozinha, as que publicou e a própria trilha, sem ids de terceiros. */
  activities: z
    .array(
      z.object({
        title: z.string(),
        origin: z.enum(["national", "state", "house"]),
        due_on: z.string(),
        status: z.string(),
        refusal_reason: z.string().nullable(),
        delivered_at: timestamp.nullable(),
        approved_at: timestamp.nullable(),
      }),
    )
    .default([]),
  activities_created: z.array(z.object({ title: z.string(), due_on: z.string(), status: z.string(), created_at: timestamp })).default([]),
  activity_events: z
    .array(
      z.object({
        event: z.string(),
        actor: z.boolean(),
        subject: z.boolean(),
        old_due_on: z.string().nullable(),
        new_due_on: z.string().nullable(),
        created_at: timestamp,
      }),
    )
    .default([]),
  /** Links das redes (#742, ADR 0027): os que a pessoa mandou e ainda não foram apagados, cifrados na linha. */
  activity_links: z.array(z.object({ activity_id: z.string(), network: z.string(), url_enc: z.string(), updated_at: timestamp })).default([]),
  /** Novidades que a pessoa marcou como lidas (#307, ADR 0022): o título e quando. */
  news_reads: z.array(z.object({ title: z.string(), read_at: timestamp })).default([]),
  /** Mensagens diretas (ADR 0023): as visíveis na caixa. O texto e o nome do outro vêm cifrados. */
  messages: z
    .array(
      z.object({
        id: z.string(),
        from_me: z.boolean(),
        other_id: z.string().nullable(),
        other_name_enc: z.string().nullable(),
        body_enc: z.string().nullable(),
        created_at: timestamp,
        read_at: timestamp.nullable(),
        erased: z.boolean(),
      }),
    )
    .default([]),
  /** Quem a pessoa bloqueou nas mensagens. Quem a bloqueou nunca vem. */
  blocked_members: z.array(z.object({ id: z.string(), name_enc: z.string(), created_at: timestamp })).default([]),
  /** Denúncias de mensagem que a pessoa fez. */
  message_reports: z
    .array(z.object({ about: z.enum(["message", "conversation"]), reason: z.string().nullable(), status: z.string(), created_at: timestamp }))
    .default([]),
  /** Pedidos de troca de equipe (#607): de onde, para onde (nulo = qualquer outra), situação e datas. */
  team_swap_requests: z
    .array(
      z.object({
        from_team: z.string(),
        to_team: z.string().nullable(),
        status: z.string(),
        created_at: timestamp,
        closed_at: timestamp.nullable(),
      }),
    )
    .default([]),
  memberships: z.array(
    z.object({
      unit_name: z.string(),
      unit_type: z.string(),
      member_role: z.string(),
      joined_at: timestamp,
      left_at: timestamp.nullable(),
    }),
  ),
  /** Vínculos de casa (ADR 0011, #132): a casa é a chave da config. */
  house_memberships: z.array(
    z.object({
      house_key: z.string(),
      join_method: z.string(),
      consent_version: z.string().nullable(),
      joined_at: timestamp,
      accepted_at: timestamp.nullable(),
      left_at: timestamp.nullable(),
    }),
  ),
  /** Aceites do termo do questionário (versão e data; nunca as respostas). */
  questionnaire_consents: z.array(z.object({ term_version: z.string(), consented_at: timestamp })),
  /** Habilidades que a pessoa marcou (#15): nome e grupo do catálogo. */
  skills: z.array(z.object({ name: z.string(), category: z.string() })),
  /** Sugestões de habilidade nova da pessoa (#15): nome (texto dela), estado e datas. */
  skill_suggestions: z.array(z.object({ name: z.string(), status: z.string(), created_at: timestamp, decided_at: timestamp.nullable() })),
  /**
   * Resultado do questionário (ADR 0014, #172): a casa sugerida e o totem (cifrado no banco, ADR
   * 0003; o servidor decifra aqui). O totem é interno e só aparece aqui (LGPD art. 18), nunca na
   * tela da casa. Nulo sem resultado (ou com análise aberta).
   */
  questionnaire_result: z
    .object({
      house_key: z.string(),
      /** Nulo enquanto o totem está pendente (empate só no totem, #197). */
      totem_enc: z.string().nullable(),
      /** `decided`, `pending` ou `undecided` (o pedido de totem venceu ou foi encerrado sem decisão). */
      totem_state: z.enum(["decided", "pending", "undecided"]),
      /** Notas dos 4 eixos (JSON cifrado, ADR 0003); nulo em resultado antigo, de antes da escala. */
      scores_enc: z.string().nullable(),
      /** Últimas respostas do questionário (JSON cifrado, #256); nulo em resultado anterior ou decidido pela coordenação. */
      answers_enc: z.string().nullable().optional(),
      term_version: z.string(),
      source: z.string(),
      created_at: timestamp,
    })
    .nullable(),
  /** Pedidos de análise do resultado inconclusivo; as respostas só existem com o pedido aberto. */
  house_analysis_requests: z.array(
    z.object({
      status: z.string(),
      resolution: z.string().nullable(),
      term_version: z.string(),
      tied_axes: z.array(z.string()),
      /** JSON das respostas, cifrado (ADR 0003); nulo depois de resolvido. */
      answers_enc: z.string().nullable(),
      created_at: timestamp,
      resolved_at: timestamp.nullable(),
    }),
  ),
  /** Concessões que a pessoa (gestor) recebeu da coordenação nacional para ver totem e pedidos do escopo dela. */
  questionnaire_access_grants: z.array(
    z.object({ unit_name: z.string(), unit_type: z.string(), granted_at: timestamp, revoked_at: timestamp.nullable() }),
  ),
  /** Aceites do termo de consentimento (#11): versão e data. */
  consent_acceptances: z.array(z.object({ version: z.string(), accepted_at: timestamp })),
  roles: z.array(
    z.object({
      role: z.string(),
      unit_name: z.string(),
      unit_type: z.string(),
      /** Só no papel de coordenador de casa. */
      house_key: z.string().nullable(),
      granted_at: timestamp,
      revoked_at: timestamp.nullable(),
    }),
  ),
  audit_events: z.array(
    z.object({
      event: z.string(),
      reason: z.string().nullable(),
      term_version: z.string().nullable(),
      house_key: z.string().nullable(),
      created_at: timestamp,
    }),
  ),
  /** Remanejamentos da pessoa (#743, ADR 0028): origem, destino e data, sem quem autorizou. */
  relocations: z
    .array(z.object({ from_unit: z.string().nullable(), to_unit: z.string().nullable(), relocated_at: timestamp }))
    .default([]),
  /** Pontos da pessoa (#32): a casa é a que recebe o crédito. Sem quem aprovou nem quem corrigiu. */
  points: z
    .array(
      z.object({
        points: z.number().int(),
        reason: z.enum(["activity", "course", "team_task", "adjustment"]),
        elective: z.boolean(),
        house_key: z.string().nullable(),
        title: z.string().nullable(),
        adjustment_reason: z.enum(["error", "fraud", "duplicate"]).nullable(),
        created_at: timestamp,
      }),
    )
    .default([]),
  /** Pedidos de remanejamento já encerrados (#753): sem quem pediu nem quem decidiu; o pendente não vem. */
  relocation_requests: z
    .array(z.object({ from_unit: z.string(), to_unit: z.string(), reason: z.string(), reason_note: z.string().nullable(), status: z.string(), created_at: timestamp, closed_at: timestamp.nullable() }))
    .default([]),
  /** Mudanças de série da pessoa (#605, ADR 0029): sem quem decidiu. */
  series: z
    .array(z.object({ house_key: z.string(), from_level: z.string(), to_level: z.string(), reason: z.string(), created_at: timestamp }))
    .default([]),
  /** Trilha da série inicial (#762, ADR 0029 §5): o que ainda não foi apagado. */
  series_trail: z
    .array(z.object({
      item: z.string(), status: z.string(), columns: z.array(z.string()).nullable(), analysis_enc: z.string().nullable(),
      profile_reason: z.string().nullable(), return_reason: z.string().nullable(), delivered_at: timestamp.nullable(), confirmed_at: timestamp.nullable(),
    }))
    .default([]),
  series_trail_links: z.array(z.object({ network: z.string(), url_enc: z.string(), updated_at: timestamp })).default([]),
  series_trail_videos: z.array(z.object({ url: z.string(), updated_at: timestamp })).default([]),
  /** Quem acessou o contato (#119, ADR 0010). O id serve só para decifrar o nome. */
  contact_views: z.array(
    z.object({
      viewer_id: z.string().nullable(),
      viewer_name_enc: z.string().nullable(),
      kind: z.string(),
      viewed_at: timestamp,
    }),
  ),
  /** Pedidos de contato (#534), do lado de quem baixa; a outra ponta não vem do banco. */
  contact_requests: z.array(
    z.object({
      side: z.enum(["owner", "requester"]),
      status: z.string(),
      kinds: z.array(z.string()),
      created_at: timestamp,
      decided_at: timestamp.nullable(),
    }),
  ),
});

export type OwnDataRows = z.output<typeof ownDataRowsSchema>;

/** Onde o valor cifrado mora (vira o AAD da decifragem, ADR 0003 §3). */
export type CipherContext = { table: string; column: string; rowId: string };
export type DecryptFn = (value: string, context: CipherContext) => Promise<string>;

/** O que o GoTrue guarda, em texto puro, de quem entrou com o Google (ADR 0003, #378). */
export type GoogleProfile = {
  nome: string | null;
  nomeCompleto: string | null;
  foto: string | null;
  /** O e-mail da conta Google, que pode não ser o de login. */
  email: string | null;
};

/**
 * Lê o perfil do Google do usuário do Auth: a identidade `google` e, na falta dela, o `user_metadata` (para onde o
 * GoTrue copia os mesmos campos). Só texto; nulo para quem nunca entrou com o Google.
 */
export function googleProfileFrom(
  user: { identities?: readonly { provider: string; identity_data?: unknown }[] | null; user_metadata?: unknown } | null | undefined,
): GoogleProfile | null {
  const texto = (dados: unknown, chave: string): string | null => {
    const valor = typeof dados === "object" && dados !== null ? (dados as Record<string, unknown>)[chave] : undefined;
    return typeof valor === "string" && valor !== "" ? valor : null;
  };
  const google = user?.identities?.find((i) => i.provider === "google")?.identity_data;
  for (const dados of [google, user?.user_metadata]) {
    const perfil = {
      nome: texto(dados, "name"),
      nomeCompleto: texto(dados, "full_name"),
      foto: texto(dados, "picture") ?? texto(dados, "avatar_url"),
      email: texto(dados, "email"),
    };
    // Só o e-mail não marca um perfil do Google: a conta por link também o tem no `user_metadata`.
    if (perfil.nome || perfil.nomeCompleto || perfil.foto || (perfil.email && dados === google)) return perfil;
  }
  return null;
}

/** O arquivo entregue à pessoa. */
export type OwnDataExport = {
  sobre: { formato: number; geradoEm: string; descricao: string };
  conta: { emailDeLogin: string | null; perfilDoGoogle: GoogleProfile | null };
  perfil: {
    /** Nulo se o perfil ainda está incompleto (ADR 0017). */
    nome: string | null;
    municipio: { codigoIbge: number; nome: string | null; uf: string } | null;
    perfilCompletoEm: string | null;
    distrito: { codigoIbge: number; nome: string | null } | null;
    bairro: string | null;
    situacaoDaConta: string;
    liberacaoDeAcesso: string;
    termoDeConsentimento: { versao: string | null; aceitoEm: string | null };
    criadoEm: string;
    atualizadoEm: string;
  } | null;
  contato: { whatsapp: string | null; redesSociais: string[] | null; atualizadoEm: string } | null;
  /** A miniatura da foto (#308) em base64 (WebP), para a pessoa ter a imagem; nulo se nunca enviou. */
  foto: { formato: "image/webp"; dadosBase64: string | null; atualizadoEm: string } | null;
  /** Formação e atividade (#304); nulo se nunca informou. O nível é a chave da lista (ex.: `college_complete`). */
  formacaoEAtividade: {
    nivelDeFormacao: string | null;
    qual: string | null;
    atividadeProfissional: string | null;
    atualizadoEm: string;
  } | null;
  /**
   * Participação anterior no programa (#397): cada ano declarado com a situação dele (pendente, aprovado ou recusado) e quando foi
   * decidido, e "quantas vezes" (só os aprovados); nulo sem declaração. `anos` é nulo se a lista não pôde ser aberta.
   */
  participacaoAnterior: {
    anos: { ano: number; situacao: "pendente" | "aprovado" | "recusado"; decididoEm: string | null }[] | null;
    vezesAprovadas: number | null;
  } | null;
  vinculos: { unidade: string; tipo: string; papelNoGrupo: string; entrouEm: string; saiuEm: string | null }[];
  /** Casas (ADR 0011): o nome vem da config; casa que saiu da config aparece pela chave. */
  casas: {
    casa: string;
    formaDeEntrada: string;
    versaoDoTermo: string | null;
    entrouEm: string;
    aceitaEm: string | null;
    saiuEm: string | null;
  }[];
  /** Aceites do termo do questionário das casas. */
  termosDeConsentimento: { versao: string; aceitoEm: string }[];
  termosDoQuestionario: { versao: string; aceitoEm: string }[];
  /** "Reportar problema" (#604). */
  relatosDeProblema: { tela: string; mensagem: string; situacao: "novo" | "tratado"; em: string }[];
  /** Portfólio por links (#70). Link nulo: não foi possível decifrar. */
  portfolio: { titulo: string; tipo: "video" | "arte" | "texto" | "outro"; link: string | null; em: string }[];
  /** Quem vê as habilidades e o portfólio (#305). */
  quemVeMeuPerfil: { item: string; publico: string }[];
  medalhasDoPerfil: { tipo: string; posicao: number; aparece: boolean }[];
  medalhasRecebidas: {
    medalha: string;
    unidade: string;
    numero: number;
    justificativa: string;
    concedidaEm: string;
    revogadaEm: string | null;
    motivoDaRevogacao: string | null;
  }[];
  medalhasConcedidas: { medalha: string; concedidaEm: string }[];
  habilidades: { nome: string; grupo: string }[];
  sugestoesDeHabilidade: { nome: string; estado: string; sugeridaEm: string; decididaEm: string | null }[];
  /** Casa sugerida e totem (ADR 0014). O totem é interno: só aparece neste arquivo. */
  resultadoDoQuestionario: {
    casaSugerida: string;
    /** Nulo se o valor cifrado não decifra (o resto do arquivo sai). */
    totem: string | null;
    /** Situação do totem: decided, pending (a coordenação vai decidir) ou undecided (pedido encerrado sem decisão). */
    situacaoDoTotem: "decided" | "pending" | "undecided";
    /** As últimas respostas do questionário (item → intensidade), decifradas; nulas se não há guardadas ou não decifram. */
    respostasGuardadas: Record<string, number> | null;
    /** Nota de cada eixo, de -100 (muito polo "a") a 100 (muito polo "b"); nula sem notas. */
    notasPorEixo: { eixo1: number; eixo2: number; eixo3: number; eixo4: number } | null;
    versaoDoTermo: string;
    origem: string;
    em: string;
  } | null;
  /** Concessões recebidas da coordenação nacional (delegação do acesso ao totem e aos pedidos do escopo). */
  acessosDelegados: { unidade: string; tipo: string; concedidoEm: string; revogadoEm: string | null }[];
  /** Pedidos de análise do resultado inconclusivo; `respostas` só com o pedido aberto. */
  pedidosDeAnalise: {
    situacao: string;
    resolucao: string | null;
    versaoDoTermo: string;
    eixosEmpatados: string[];
    respostas: Record<string, number> | null;
    criadoEm: string;
    resolvidoEm: string | null;
  }[];
  tarefasDeEquipe: {
    equipe: string;
    missao: string;
    titulo: string;
    descricao: string | null;
    prazo: string;
    situacao: string;
    valorEmPontos: number;
    criadaEm: string;
    entregueEm: string | null;
    aprovadaEm: string | null;
  }[];
  missoesSobSuaResponsabilidade: {
    equipe: string;
    titulo: string;
    descricao: string | null;
    prazo: string;
    situacao: string;
    criadaEm: string;
    encerradaEm: string | null;
  }[];
  registrosDeMissoes: {
    equipe: string | null;
    evento: string;
    feitoPorVoce: boolean;
    sobreVoce: boolean;
    prazoAnterior: string | null;
    prazoNovo: string | null;
    motivoDaRecusa: string | null;
    em: string;
  }[];
  atividades: {
    titulo: string;
    origem: "nacional" | "estadual" | "casa";
    prazo: string;
    situacao: string;
    motivoDaRecusa: string | null;
    entregueEm: string | null;
    aprovadaEm: string | null;
  }[];
  atividadesCriadas: { titulo: string; prazo: string; situacao: string; criadaEm: string }[];
  registrosDeAtividades: { evento: string; feitoPorVoce: boolean; sobreVoce: boolean; prazoAnterior: string | null; prazoNovo: string | null; em: string }[];
  /** Links das redes mandados numa atividade (#742): somem na aprovação, no encerramento e no cancelamento. */
  linksDasRedes: { rede: string; link: string | null; em: string }[];
  /**
   * Pedidos de troca de equipe (#607); `paraEquipe` nulo é "qualquer outra". `situacao`: pendente, aprovado, movido
   * (para outra equipe que a pedida), recusado, cancelado, expirado (a janela fechou) ou encerrado (saiu da equipe por
   * outro caminho).
   */
  /** Novidades marcadas como lidas (#307). */
  novidadesLidas: { titulo: string; lidaEm: string }[];
  pedidosDeTrocaDeEquipe: {
    deEquipe: string;
    paraEquipe: string | null;
    situacao: string;
    pedidoEm: string;
    encerradoEm: string | null;
  }[];
  papeis: {
    papel: string;
    unidade: string;
    tipo: string;
    casa: string | null;
    concedidoEm: string;
    revogadoEm: string | null;
  }[];
  /** Registros da auditoria sobre a pessoa e os eventos de casa e do termo feitos por ela (#132). */
  registrosSobreVoce: { evento: string; motivo: string | null; versaoDoTermo: string | null; casa: string | null; em: string }[];
  /** Remanejamentos (ADR 0028): origem, destino e data, sem quem autorizou. */
  remanejamentos: { de: string | null; para: string | null; em: string }[];
  pontos: {
    pontos: number;
    origem: (typeof pointOrigins)[keyof typeof pointOrigins];
    optativo: boolean;
    casa: string | null;
    titulo: string | null;
    motivoDaCorrecao: (typeof adjustmentReasons)[keyof typeof adjustmentReasons] | null;
    em: string;
  }[];
  pedidosDeRemanejamento: { de: string; para: string; motivo: string; situacao: string; pedidoEm: string; encerradoEm: string | null }[];
  /** Séries da casa (#605, ADR 0029): de, para, motivo e data, sem quem decidiu. */
  series: { casa: string | null; de: string; para: string; motivo: string; em: string }[];
  /** Trilha da série inicial (#762): itens e links que ainda existem. */
  trilha: {
    item: string; situacao: string; colunas: string[] | null; analise: string | null; motivoDoPerfilAntigo: string | null;
    motivoDaDevolucao: string | null; entregueEm: string | null; confirmadoEm: string | null;
  }[];
  trilhaLinks: { rede: string; link: string | null; em: string }[];
  /** O vídeo que o líder indicou para a análise. */
  trilhaVideos: { link: string; em: string }[];
  /**
   * Quem acessou o contato (#119, ADR 0010): o nome de quem viu (nulo se a conta foi excluída
   * ou o nome não decifra), qual contato e quando. Nunca o id de quem viu.
   */
  quemViuSeuContato: { quem: string | null; contato: string; em: string }[];
  /** Mensagens diretas visíveis na caixa (ADR 0023). `outraPessoa` é nulo se a conta foi excluída. */
  mensagens: { de: "voce" | "outra_pessoa"; outraPessoa: string | null; texto: string | null; enviadaEm: string; lidaEm: string | null; apagada: boolean }[];
  pessoasQueVoceBloqueou: { nome: string | null; em: string }[];
  denunciasDeMensagem: { sobre: "mensagem" | "conversa"; motivo: string | null; situacao: string; em: string }[];
  /**
   * Pedidos de contato (#534): os que a pessoa fez e os que recebeu. A outra ponta aparece só como "membro da equipe",
   * sem id nem nome. Quem pediu vê a situação da tela (pendente, liberado ou não liberado) e nunca a data da decisão.
   */
  pedidosDeContato: {
    lado: "voce_pediu" | "pediram_a_voce";
    outraPessoa: string;
    situacao: string;
    tipos: string[];
    pedidoEm: string;
    decididoEm: string | null;
  }[];
};

export type BuildExportInput = {
  rows: OwnDataRows;
  /** Id de quem pediu: só para o AAD da decifragem, não vai para o arquivo. */
  userId: string;
  /** E-mail de login, da sessão (não fica em tabela nossa). */
  loginEmail: string | null;
  /** Perfil do Google, do usuário do Auth; ausente para quem não entrou com o Google. */
  googleProfile?: GoogleProfile | null;
  generatedAt: Date;
  /** Texto do campo `sobre.descricao` (vem de config/, R17). */
  description: string;
  /** Nome de cada casa pela chave (vem de config/, R17). */
  houseNames: Readonly<Record<string, string>>;
  /** Como a outra ponta de um pedido de contato aparece (vem de config/, R17). */
  contactRequestOtherSide: string;
  decrypt: DecryptFn;
  /** Chamado com o nome da coluna (nunca o valor) quando um campo não decifra. */
  onDecryptError?: (column: string, error: unknown) => void;
};

const socialLinks = z.array(z.string());
const answersJson = z.record(z.string(), z.number().int());
const axisScoresJson = z.strictObject({
  house1: z.number().int(),
  house2: z.number().int(),
  totem1: z.number().int(),
  totem2: z.number().int(),
});

/**
 * Monta o arquivo a partir do que o banco devolveu. Um valor que não decifra vira `null` (o
 * resto do arquivo sai), e quem chama registra só o nome da coluna.
 */
export async function buildOwnDataExport(input: BuildExportInput): Promise<OwnDataExport> {
  const { rows, userId: rowId, decrypt } = input;
  const open = async (value: string | null | undefined, table: string, column: string, row = rowId) => {
    if (value === null || value === undefined) return null;
    try {
      return await decrypt(value, { table, column, rowId: row });
    } catch (error) {
      input.onDecryptError?.(column, error);
      return null;
    }
  };

  // O nome de quem viu o contato é de outra linha de `profiles`: o AAD usa o id dela.
  const openAs = async (value: string, viewerId: string) => {
    try {
      return await decrypt(value, { table: "profiles", column: "display_name_enc", rowId: viewerId });
    } catch (error) {
      input.onDecryptError?.("viewer_name_enc", error);
      return null;
    }
  };

  // Respostas (JSON cifrado): as do pedido de análise (só com o pedido aberto) e as últimas do resultado (#256).
  const openAnswersOf = async (value: string | null, table: string) => {
    const raw = await open(value, table, "answers_enc");
    if (raw === null) return null;
    try {
      return answersJson.parse(JSON.parse(raw));
    } catch (error) {
      input.onDecryptError?.("answers_enc", error);
      return null;
    }
  };

  const openAnswers = (value: string | null) => openAnswersOf(value, "house_analysis_requests");
  const openSavedAnswers = (value: string | null) => openAnswersOf(value, "questionnaire_results");

  // Notas dos eixos: JSON cifrado, nulo em resultado antigo (de antes da escala de intensidade).
  const openScores = async (value: string | null) => {
    const raw = await open(value, "questionnaire_results", "scores_enc");
    if (raw === null) return null;
    try {
      const scores = axisScoresJson.parse(JSON.parse(raw));
      return { eixo1: scores.house1, eixo2: scores.house2, eixo3: scores.totem1, eixo4: scores.totem2 };
    } catch (error) {
      input.onDecryptError?.("scores_enc", error);
      return null;
    }
  };

  const p = rows.profile;
  const c = rows.contact;
  const b = rows.background;
  const ph = rows.profile_photo;
  // Cada ano vem cifrado, com a situação que o banco guarda; o que não decifra faz a lista inteira virar nula (não se mostra uma
  // contagem de "vezes" errada), mas o aviso de que há declaração fica.
  const situations = { pending: "pendente", approved: "aprovado", refused: "recusado" } as const;
  const academyDeclaration = async () => {
    const years: { ano: number; situacao: (typeof situations)[keyof typeof situations]; decididoEm: string | null }[] = [];
    let readable = true;
    for (const row of rows.academy_years) {
      const raw = await open(row.year_enc, "profile_academy_years", "year_enc");
      const ano = raw === null ? Number.NaN : Number(raw);
      if (!Number.isInteger(ano)) readable = false;
      else years.push({ ano, situacao: situations[row.state], decididoEm: row.decided_at });
    }
    const anos = readable ? years.sort((a, b) => a.ano - b.ano) : null;
    return { anos, vezesAprovadas: anos === null ? null : anos.filter((entry) => entry.situacao === "aprovado").length };
  };
  const houseName = (key: string | null) => (key === null ? null : (lookupOwn(input.houseNames, key) ?? key));
  let links: string[] | null = null;
  if (c?.social_links_enc) {
    const raw = await open(c.social_links_enc, "profile_contacts", "social_links_enc");
    if (raw !== null) {
      try {
        links = socialLinks.parse(JSON.parse(raw));
      } catch (error) {
        input.onDecryptError?.("social_links_enc", error);
      }
    }
  } else if (c) {
    links = [];
  }

  const kinds = { video: "video", image: "arte", text: "texto", other: "outro" } as const;
  const portfolio: OwnDataExport["portfolio"] = [];
  for (const row of rows.portfolio_items) {
    const link = await open(row.url_enc, "portfolio_items", "url_enc", row.id);
    portfolio.push({ titulo: row.title, tipo: kinds[row.kind], link, em: row.created_at });
  }

  return {
    sobre: { formato: exportFormatVersion, geradoEm: input.generatedAt.toISOString(), descricao: input.description },
    conta: { emailDeLogin: input.loginEmail, perfilDoGoogle: input.googleProfile ?? null },
    perfil: p && {
      nome: p.display_name_enc === null ? null : await open(p.display_name_enc, "profiles", "display_name_enc"),
      municipio: p.municipality_code === null || p.state_code === null ? null : { codigoIbge: p.municipality_code, nome: p.municipality_name, uf: p.state_code },
      perfilCompletoEm: p.profile_completed_at,
      distrito: p.district_code === null ? null : { codigoIbge: p.district_code, nome: p.district_name },
      bairro: await open(p.neighborhood_enc, "profiles", "neighborhood_enc"),
      situacaoDaConta: p.status,
      liberacaoDeAcesso: p.access_status,
      // `none` = ainda sem aceite (o perfil nasce assim; só o aceite, #11, avança).
      termoDeConsentimento: {
        versao: p.consent_version === "none" || p.consent_version === null ? null : p.consent_version,
        aceitoEm: p.consent_version === "none" || p.consent_version === null ? null : p.consent_at,
      },
      criadoEm: p.created_at,
      atualizadoEm: p.updated_at,
    },
    contato: c && {
      whatsapp: await open(c.whatsapp_enc, "profile_contacts", "whatsapp_enc"),
      redesSociais: links,
      atualizadoEm: c.updated_at,
    },
    foto: ph && {
      formato: "image/webp",
      dadosBase64: await open(ph.photo_enc, "profile_photos", "photo_enc"),
      atualizadoEm: ph.updated_at,
    },
    formacaoEAtividade: b && {
      nivelDeFormacao: await open(b.education_level_enc, "profile_background", "education_level_enc"),
      qual: await open(b.education_detail_enc, "profile_background", "education_detail_enc"),
      atividadeProfissional: await open(b.occupation_enc, "profile_background", "occupation_enc"),
      atualizadoEm: b.updated_at,
    },
    participacaoAnterior: rows.academy_years && rows.academy_years.length > 0 ? await academyDeclaration() : null,
    vinculos: rows.memberships.map((m) => ({
      unidade: m.unit_name,
      tipo: m.unit_type,
      papelNoGrupo: m.member_role,
      entrouEm: m.joined_at,
      saiuEm: m.left_at,
    })),
    casas: rows.house_memberships.map((h) => ({
      casa: houseName(h.house_key) ?? h.house_key,
      formaDeEntrada: h.join_method,
      versaoDoTermo: h.consent_version,
      entrouEm: h.joined_at,
      aceitaEm: h.accepted_at,
      saiuEm: h.left_at,
    })),
    resultadoDoQuestionario: rows.questionnaire_result && {
      casaSugerida: houseName(rows.questionnaire_result.house_key) ?? rows.questionnaire_result.house_key,
      totem: await open(rows.questionnaire_result.totem_enc, "questionnaire_results", "totem_enc"),
      situacaoDoTotem: rows.questionnaire_result.totem_state,
      respostasGuardadas: await openSavedAnswers(rows.questionnaire_result.answers_enc ?? null),
      notasPorEixo: await openScores(rows.questionnaire_result.scores_enc),
      versaoDoTermo: rows.questionnaire_result.term_version,
      origem: rows.questionnaire_result.source,
      em: rows.questionnaire_result.created_at,
    },
    acessosDelegados: rows.questionnaire_access_grants.map((g) => ({
      unidade: g.unit_name,
      tipo: g.unit_type,
      concedidoEm: g.granted_at,
      revogadoEm: g.revoked_at,
    })),
    pedidosDeAnalise: await Promise.all(
      rows.house_analysis_requests.map(async (q) => ({
        situacao: q.status,
        resolucao: q.resolution,
        versaoDoTermo: q.term_version,
        eixosEmpatados: q.tied_axes,
        respostas: await openAnswers(q.answers_enc),
        criadoEm: q.created_at,
        resolvidoEm: q.resolved_at,
      })),
    ),
    termosDeConsentimento: rows.consent_acceptances.map((c) => ({ versao: c.version, aceitoEm: c.accepted_at })),
    termosDoQuestionario: rows.questionnaire_consents.map((q) => ({ versao: q.term_version, aceitoEm: q.consented_at })),
    relatosDeProblema: rows.problem_reports.map((r) => ({
      tela: r.route,
      mensagem: r.message,
      situacao: r.status === "handled" ? "tratado" : "novo",
      em: r.created_at,
    })),
    portfolio,
    quemVeMeuPerfil: rows.item_visibility.map((v) => ({
      item: v.item === "skills" ? "habilidades" : "portfólio",
      publico: v.scope === "members" ? "todos os membros" : v.scope === "team_house" ? "equipe e casa" : "só a coordenação",
    })),
    medalhasDoPerfil: rows.badge_prefs.map((b) => ({ tipo: b.badge_kind, posicao: b.position, aparece: b.shown })),
    medalhasRecebidas: rows.badges.map((b) => ({
      medalha: b.name,
      unidade: b.unit,
      numero: b.seq,
      justificativa: b.reason,
      concedidaEm: b.awarded_at,
      revogadaEm: b.revoked_at,
      motivoDaRevogacao: b.revoked_reason,
      apareceNoPerfil: b.shown,
      posicaoNoPerfil: b.position,
    })),
    medalhasConcedidas: rows.badges_granted.map((b) => ({ medalha: b.name, concedidaEm: b.awarded_at })),
    habilidades: rows.skills.map((s) => ({ nome: s.name, grupo: s.category })),
    sugestoesDeHabilidade: rows.skill_suggestions.map((q) => ({ nome: q.name, estado: q.status, sugeridaEm: q.created_at, decididaEm: q.decided_at })),
    tarefasDeEquipe: rows.team_tasks.map((k) => ({
      equipe: k.team,
      missao: k.mission,
      titulo: k.title,
      descricao: k.description,
      prazo: k.due_on,
      situacao: k.status,
      valorEmPontos: k.points,
      criadaEm: k.created_at,
      entregueEm: k.delivered_at,
      aprovadaEm: k.approved_at,
    })),
    missoesSobSuaResponsabilidade: rows.team_missions.map((t) => ({
      equipe: t.team,
      titulo: t.title,
      descricao: t.description,
      prazo: t.due_on,
      situacao: t.status,
      criadaEm: t.created_at,
      encerradaEm: t.closed_at,
    })),
    registrosDeMissoes: rows.team_events.map((e) => ({
      equipe: e.team,
      evento: e.event,
      feitoPorVoce: e.by_you,
      sobreVoce: e.about_you,
      prazoAnterior: e.old_due_on,
      prazoNovo: e.new_due_on,
      motivoDaRecusa: e.refusal_reason,
      em: e.created_at,
    })),
    atividades: rows.activities.map((a) => ({
      titulo: a.title,
      origem: ({ national: "nacional", state: "estadual", house: "casa" } as const)[a.origin],
      prazo: a.due_on,
      situacao: activityWord(a.status),
      motivoDaRecusa: a.refusal_reason === null ? null : activityWord(a.refusal_reason),
      entregueEm: a.delivered_at,
      aprovadaEm: a.approved_at,
    })),
    atividadesCriadas: rows.activities_created.map((a) => ({ titulo: a.title, prazo: a.due_on, situacao: activityWord(a.status), criadaEm: a.created_at })),
    registrosDeAtividades: rows.activity_events.map((e) => ({
      evento: e.event,
      feitoPorVoce: e.actor,
      sobreVoce: e.subject,
      prazoAnterior: e.old_due_on,
      prazoNovo: e.new_due_on,
      em: e.created_at,
    })),
    linksDasRedes: await Promise.all(
      rows.activity_links.map(async (l) => ({
        rede: l.network,
        link: await open(l.url_enc, "activity_response_links", "url_enc", `${l.activity_id}_${rowId}_${l.network}`),
        em: l.updated_at,
      })),
    ),
    novidadesLidas: rows.news_reads.map((r) => ({ titulo: r.title, lidaEm: r.read_at })),
    mensagens: await Promise.all(
      rows.messages.map(async (m) => ({
        de: m.from_me ? "voce" : "outra_pessoa",
        outraPessoa: m.other_id && m.other_name_enc ? await openAs(m.other_name_enc, m.other_id) : null,
        texto: await open(m.body_enc, "messages", "body_enc", m.id),
        enviadaEm: m.created_at,
        lidaEm: m.read_at,
        apagada: m.erased,
      })),
    ),
    pessoasQueVoceBloqueou: await Promise.all(
      rows.blocked_members.map(async (b) => ({ nome: await openAs(b.name_enc, b.id), em: b.created_at })),
    ),
    denunciasDeMensagem: rows.message_reports.map((r) => ({
      sobre: r.about === "message" ? "mensagem" : "conversa",
      motivo: r.reason,
      situacao: ({ open: "aberta", resolved: "resolvida", expired: "encerrada" } as Record<string, string>)[r.status] ?? r.status,
      em: r.created_at,
    })),
    pedidosDeTrocaDeEquipe: rows.team_swap_requests.map((r) => ({
      deEquipe: r.from_team,
      paraEquipe: r.to_team,
      situacao: lookupOwn(swapSituations, r.status) ?? r.status,
      pedidoEm: r.created_at,
      encerradoEm: r.closed_at,
    })),
    papeis: rows.roles.map((r) => ({
      papel: r.role,
      unidade: r.unit_name,
      tipo: r.unit_type,
      casa: houseName(r.house_key),
      concedidoEm: r.granted_at,
      revogadoEm: r.revoked_at,
    })),
    registrosSobreVoce: rows.audit_events.map((e) => ({
      evento: e.event,
      motivo: e.reason,
      versaoDoTermo: e.term_version,
      casa: houseName(e.house_key),
      em: e.created_at,
    })),
    remanejamentos: rows.relocations.map((r) => ({ de: r.from_unit, para: r.to_unit, em: r.relocated_at })),
    pontos: rows.points.map((p) => ({
      pontos: p.points,
      origem: pointOrigins[p.reason],
      optativo: p.elective,
      casa: houseName(p.house_key),
      titulo: p.title,
      motivoDaCorrecao: p.adjustment_reason === null ? null : adjustmentReasons[p.adjustment_reason],
      em: p.created_at,
    })),
    pedidosDeRemanejamento: rows.relocation_requests.map((r) => ({
      de: r.from_unit,
      para: r.to_unit,
      motivo: r.reason_note ?? lookupOwn(relocationReasons, r.reason) ?? r.reason,
      situacao: lookupOwn(swapSituations, r.status) ?? r.status,
      pedidoEm: r.created_at,
      encerradoEm: r.closed_at,
    })),
    series: rows.series.map((s) => ({ casa: houseName(s.house_key), de: s.from_level, para: s.to_level, motivo: s.reason, em: s.created_at })),
    trilha: await Promise.all(
      rows.series_trail.map(async (i) => ({
        item: i.item,
        situacao: i.status,
        colunas: i.columns,
        analise: i.analysis_enc ? await open(i.analysis_enc, "series_trail_items", "analysis_enc", rowId) : null,
        motivoDoPerfilAntigo: i.profile_reason,
        motivoDaDevolucao: i.return_reason,
        entregueEm: i.delivered_at,
        confirmadoEm: i.confirmed_at,
      })),
    ),
    trilhaLinks: await Promise.all(
      rows.series_trail_links.map(async (l) => ({
        rede: l.network,
        link: await open(l.url_enc, "series_trail_links", "url_enc", `${rowId}_${l.network}`),
        em: l.updated_at,
      })),
    ),
    trilhaVideos: rows.series_trail_videos.map((v) => ({ link: v.url, em: v.updated_at })),
    quemViuSeuContato: await Promise.all(
      rows.contact_views.map(async (v) => ({
        quem: v.viewer_id && v.viewer_name_enc ? await openAs(v.viewer_name_enc, v.viewer_id) : null,
        contato: v.kind,
        em: v.viewed_at,
      })),
    ),
    pedidosDeContato: rows.contact_requests.map((r) => ({
      lado: r.side === "requester" ? "voce_pediu" : "pediram_a_voce",
      outraPessoa: input.contactRequestOtherSide,
      situacao: r.status,
      tipos: r.kinds,
      pedidoEm: r.created_at,
      decididoEm: r.side === "requester" ? null : r.decided_at,
    })),
  };
}

/** JSON legível (indentado), terminando em quebra de linha. */
export function serializeExport(data: OwnDataExport): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** `meus-dados-AAAA-MM-DD.json`, com a data de Brasília (não a do servidor). */
export function exportFilename(at: Date): string {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
  return `meus-dados-${day}.json`;
}

/**
 * O pedido veio de uma página do próprio site? O botão é um POST de formulário; o cookie
 * `SameSite=Lax` já não vai em POST de outro site, e isto é a segunda barreira (como a checagem
 * de origem das server actions). Sem `Origin` útil, só passa com `Sec-Fetch-Site: same-origin`.
 */
export function isSameOrigin(origin: string | null, siteUrl: string, fetchSite?: string | null): boolean {
  // Sem origem útil (`Origin: null`, ou ausente): o navegador envia `null` num POST do próprio site quando a política de
  // referência em vigor é `no-referrer`, mesmo herdada de uma página anterior sem recarregar (#130). Aí vale o `Sec-Fetch-Site`,
  // que só o navegador escreve (a página e o JavaScript não o alteram): `same-origin` é o próprio site.
  if (!origin || origin === "null") return fetchSite === "same-origin";
  try {
    return new URL(origin).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}
