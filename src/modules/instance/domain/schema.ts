import { z } from "zod";

/**
 * Chaves genéricas de papel (ADR 0002/0005, docs/MODELO_DADOS.md). `member` é quem só participa
 * de unidades; as demais são os valores de `role_assignments.role`. O código usa sempre a chave;
 * o texto exibido vem de `config/instance.ts` (R17).
 */
export const roleKeys = ["member", "monitor", "manager", "spokesperson", "tech_admin"] as const;

const text = z.string().trim().min(1);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "cor no formato #RRGGBB");
const httpsUrl = z.url({ protocol: /^https$/ });
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "id em minúsculas, números e hífens");

const roleLabelsShape = Object.fromEntries(roleKeys.map((key) => [key, text])) as Record<
  (typeof roleKeys)[number],
  typeof text
>;

const houseSchema = z.strictObject({
  /**
   * Identificador estável da casa. Liga a casa à unidade do eixo `house` (#76): o `slug` da
   * unidade é este id com `_` no lugar de `-`, e por isso tem no máximo 63 caracteres.
   */
  id: slug.max(63),
  name: text,
  /**
   * Papel que a casa cumpre na equipe (#526): coordenador (`lead`), porta-voz (`spokesperson`), pesquisador
   * (`researcher`) ou mediador (`mediator`). Sem o campo, quem é da casa é militante. Coordenador e porta-voz: uma casa só.
   */
  teamRole: z.enum(["lead", "spokesperson", "researcher", "mediator"]).optional(),
  /** Cor da casa no gráfico de aranha (#201), legível sobre o fundo escuro do tema (#540). */
  color: hexColor,
  /** Descrição curta exibida na escolha da casa. */
  description: text,
  /**
   * Atividades que levam a esta casa, na lista de quem já sabe o que quer fazer (#76). Cada
   * atividade aponta para uma casa só.
   */
  activities: z.array(text).min(1),
  /** "Primeiros passos": história e objetivos da casa, com vídeos opcionais (ADR 0008 §2). */
  firstSteps: z.strictObject({
    text,
    videoUrls: z.array(httpsUrl).default([]),
  }),
});


export const instanceConfigSchema = z.strictObject({
  /** Nome completo da instância (título do site). */
  name: text,
  /** Nome curto (menus, ícone do app). */
  shortName: text.max(24),
  colors: z.strictObject({
    primary: hexColor,
    secondary: hexColor,
  }),
  roleLabels: z.strictObject(roleLabelsShape),
  /** Textos da página inicial enquanto o produto não abre. */
  home: z.strictObject({
    title: text,
    message: text,
  }),
  /** Faixa do ambiente de testes (#82): só aparece com AMBIENTE_DE_TESTES=1. */
  testEnvironment: z.strictObject({
    label: text,
    banner: text,
  }),
  /** Tela de quem está na lista de espera (ADR 0008 §1): ainda não liberado pela coordenação. */
  waitlist: z.strictObject({
    title: text,
    message: text,
    /** Botão "Sair" da espera (#195): encerra a sessão para trocar de conta. */
    signOutButton: text,
  }),
  /** Textos do login (#9). Botões grandes e nada escondido (pedido do stakeholder). */
  auth: z.strictObject({
    title: text,
    intro: text,
    googleButton: text,
    emailLabel: text,
    emailButton: text,
    /** Senha opcional (ADR 0018): campo e botões de /entrar e o aviso da recuperação. */
    passwordLabel: text,
    passwordButton: text,
    recoverButton: text,
    recoverySent: text,
    emailNeedsScript: text,
    emailSent: text,
    signupClosed: text,
    signedOut: text,
    signOutButton: text,
    /** Título do /inicio quando o nome da pessoa não pôde ser lido (#324). */
    signedInTitle: text,
    /** Saudação do /inicio com o primeiro nome (#324); `{name}` é trocado na tela. */
    greeting: text.refine((v) => v.includes("{name}"), "use {name}"),
    /** Rótulo antes do e-mail mascarado de quem está logado (ex.: "Conectado como"). */
    connectedAs: text,
    /** Nome da lista de abas do cabeçalho, para o leitor de tela (#540). */
    navLabel: text,
    navTabs: z.strictObject({ home: text, tasks: text, house: text, coordination: text, account: text }),
    /** Nome da trilha da página ("Você está em"), para o leitor de tela. */
    navTrail: text,
    /** Página intermediária do link mágico: o login só acontece no clique (POST). */
    confirmTitle: text,
    confirmMessage: text,
    confirmButton: text,
    emailChangePending: text,
    /** Mensagens por código de erro. A tela só mostra códigos conhecidos, nunca texto da URL. */
    errors: z.strictObject({
      invalid_email: text,
      rate_limited: text,
      unavailable: text,
      failed: text,
      blocked: text,
      legacy_link: text,
      /** Senha errada, e-mail sem conta ou sem senha: a MESMA frase (ADR 0018 §3). */
      bad_credentials: text,
      session_expired: text,
    }),
  }),
  /** Senha opcional (ADR 0018): página /senha e a seção do perfil. */
  password: z.strictObject({
    title: text,
    homeLink: text,
    intro: text,
    rules: text,
    googleMessage: text,
    currentLabel: text,
    currentHint: text,
    newLabel: text,
    confirmLabel: text,
    saveButton: text,
    removeButton: text,
    removeHint: text,
    sectionTitle: text,
    meterLabel: text,
    strength: z.strictObject({ weak: text, ok: text, strong: text }),
    status: z.strictObject({ saved: text, removed: text }),
    /** Um texto por problema; a tela só mostra códigos conhecidos. */
    errors: z.strictObject({
      too_short: text,
      too_long: text,
      common: text,
      pwned: text,
      mismatch: text,
      current_required: text,
      current_wrong: text,
      reauth_needed: text,
      same: text,
      rate_limited: text,
      unavailable: text,
      failed: text,
    }),
  }),
  /** Formulário do perfil (#12): nome, WhatsApp e localização. Linguagem simples. */
  emails: z.strictObject({
    expires: text,
    fallback: text,
    footer: text,
    templates: z.strictObject(
      Object.fromEntries(
        ["magic-link", "confirmation", "recovery", "invite", "email-change"].map((kind) => [
          kind,
          z.strictObject({ subject: text, heading: text, intro: text, button: text }),
        ]),
      ) as Record<"magic-link" | "confirmation" | "recovery" | "invite" | "email-change", z.ZodObject<{ subject: typeof text; heading: typeof text; intro: typeof text; button: typeof text }, z.core.$strict>>,
    ),
  }),
  profile: z.strictObject({
    title: text,
    intro: text,
    nameLabel: text,
    nameHint: text,
    completeNameNotice: text,
    whatsappLabel: text,
    whatsappHint: text,
    /** Localização em três passos (#175): estado, cidade (com busca) e distrito. */
    stateLabel: text,
    statePlaceholder: text,
    municipalitySearchLabel: text,
    municipalitySearchHint: text,
    /** A busca não achou cidade nenhuma no estado. */
    municipalityNoMatch: text,
    municipalityLabel: text,
    municipalityPlaceholder: text,
    /** Aviso enquanto a lista carrega, e se a carga falhar. */
    localitiesLoading: text,
    localitiesFailed: text,
    districtLabel: text,
    districtHint: text,
    /** Opção vazia do distrito (ele é opcional). */
    districtNone: text,
    /** Bairro (#179): texto livre, opcional. */
    neighborhoodLabel: text,
    neighborhoodHint: text,
    photoEnabled: z.boolean(),
    photoTitle: text,
    photoRules: text,
    photoNotice: text,
    photoChoose: text,
    photoSend: text,
    photoReplaceHint: text,
    photoRemove: text,
    photoAlt: text,
    photoStatus: z.strictObject({ ok: text, removida: text, tipo: text, grande: text, ilegivel: text, limite: text, erro: text }),
    backgroundTitle: text,
    backgroundHint: text,
    educationLevelLabel: text,
    educationLevelNone: text,
    educationLevels: z.strictObject({
      elementary: text,
      high_school: text,
      college_incomplete: text,
      college_complete: text,
      postgraduate: text,
    }),
    educationDetailLabel: text,
    educationDetailHint: text,
    occupationLabel: text,
    occupationHint: text,
    /** Bairro guardado que não abriu: aviso de que continua guardado e o botão para trocá-lo. */
    neighborhoodUnreadable: text,
    replaceNeighborhood: text,
    /** Redes sociais (#17): grupo do formulário, cada caixa ("Link 1"...) e os botões. */
    socialLinksLabel: text,
    socialLinksHint: text,
    socialLinkLabel: text,
    addSocialLink: text,
    removeSocialLink: text,
    /** Links guardados que não abriram: aviso de que continuam guardados e o botão para trocar. */
    socialLinksUnreadable: text,
    replaceSocialLinks: text,
    /** Título da lista dos links salvos na página inicial. */
    socialLinksTitle: text,
    saveButton: text,
    saving: text,
    /** Aviso na página inicial depois de salvar. */
    saved: text,
    /** Botão da página inicial para voltar ao formulário. */
    editLink: text,
    /** Título da lista de erros no topo do formulário. */
    errorSummary: text,
    /** Mensagem de cada campo inválido. */
    fieldErrors: z.strictObject({
      displayName: text,
      whatsapp: text,
      municipalityCode: text,
      district: text,
      neighborhood: text,
      educationLevel: text,
      educationDetail: text,
      occupation: text,
      socialLinks: text,
    }),
    /** WhatsApp já usado em outro cadastro (não diz de quem). */
    duplicateWhatsapp: text,
    /** Muitas tentativas com WhatsApp repetido (#127): neutro, sem dizer nada do número. */
    tooManyAttempts: text,
    failed: text,
  }),
  /** "Baixar meus dados" (#20, LGPD art. 18). */
  myData: z.strictObject({
    downloadButton: text,
    downloadHint: text,
    /** Mais de 5 exportações na mesma hora. */
    rateLimited: text,
    failed: text,
    /** Campo `sobre.descricao` do arquivo baixado. */
    fileDescription: text,
    /** Como a outra ponta de um pedido de contato aparece no arquivo (#534): nunca o nome. */
    contactRequestOtherSide: text,
  }),
  /** "Excluir minha conta" (#18, LGPD art. 18, VI). */
  deleteAccount: z.strictObject({
    homeLink: text,
    title: text,
    /** Avisos antes da confirmação, um por parágrafo. */
    warnings: z.array(text).min(1),
    /** O último login tem mais de 10 minutos: pede para entrar de novo. */
    reauthMessage: text,
    reauthButton: text,
    confirmLabel: text,
    confirmButton: text,
    cancelLink: text,
    invalidConfirmation: text,
    reauthRequired: text,
    failed: text,
    goodbyeTitle: text,
    goodbyeMessage: text,
    goodbyeLink: text,
  }),
  /** A área da conta (#540): a lista do que é configuração da própria pessoa, agrupada pelo assunto. */
  account: z.strictObject({
    title: text,
    groups: z.strictObject({ data: text, privacy: text, security: text, term: text, exit: text }),
    termLink: text,
    termTitle: text,
    termIntro: text,
  }),
  /** "Quem vê meu contato" (#119, ADR 0010). */
  contactVisibility: z.strictObject({
    title: text,
    homeLink: text,
    intro: text,
    /** Nome de cada contato na tela da escolha. */
    kinds: z.strictObject({ whatsapp: text, social: text, email: text }),
    /** Texto do botão de cada escolha. */
    scopes: z.strictObject({ none: text, team: text, team_house: text }),
    /** Quem vê, em uma frase, para a escolha atual. */
    explain: z.strictObject({ none: text, team: text, team_house: text }),
    leaveNote: text,
    saved: text,
    failed: text,
    viewsTitle: text,
    viewsEmpty: text,
    /** Linha da lista: `{name}`, `{kind}` e `{date}`. */
    viewsLine: text,
    /** O contato visto, dentro da frase da lista. */
    viewsKinds: z.strictObject({ whatsapp: text, social: text, email: text }),
    /** Quem viu e depois excluiu a conta. */
    viewsUnknownPerson: text,
    viewsNote: text,
  }),
  /**
   * Textos da escolha da casa (#76, ADR 0008 §2 e §2.1). O texto do termo do questionário vem
   * do arquivo do questionário, não daqui.
   */
  houseSelection: z.strictObject({
    title: text,
    /** Pergunta inicial: "Você sabe o que quer fazer?". */
    activitiesTitle: text,
    consentTitle: text,
    consentAccept: text,
    /** Recusar o termo leva à escolha direta (join_method = self). */
    consentDecline: text,
    /** Progresso do questionário, com `{current}` e `{total}` (ex.: "{current} de {total}"). */
    progress: text.refine((v) => v.includes("{current}") && v.includes("{total}"), "use {current} e {total}"),
    /** Botão de quem marca as duas alternativas (indecisão). */
    /**
     * Pergunta da escala de intensidade (leitor de tela) e a intensidade de cada um dos seis círculos,
     * da ponta "a" à ponta "b". A frase da posição é "intensidade: texto da alternativa".
     */
    scaleLegend: text,
    scaleIntensities: z.tuple([text, text, text, text, text, text]),
    nextButton: text,
    finishButton: text,
    /** Título do gráfico de aranha do perfil (eixos da casa). */
    chartTitle: text,
    /** Destaque da casa na legenda do gráfico (#201). */
    chartCurrentHouse: text,
    backButton: text,
    /** Título do resultado do questionário (a casa sugerida). */
    suggestedTitle: text,
    /** Título da apresentação de uma casa escolhida na lista. */
    chosenTitle: text,
    firstStepsTitle: text,
    videosTitle: text,
    acceptButton: text,
    chooseOtherButton: text,
    /** Comparação ao escolher outra casa (#240): mínimo de membros para o perfil médio e prazo do cache em memória. */
    // Piso de privacidade: o perfil médio só aparece com 10 membros ou mais, e o servidor guarda o agregado por 10 minutos ou mais.
    minAverageMembers: z.number().int().min(10),
    averageCacheSeconds: z.number().int().min(600),
    compare: z.strictObject({
      title: text,
      intro: text,
      suggestedBadge: text,
      /** Troca de casa depois da trava (#268): a casa em que a pessoa está hoje. */
      currentBadge: text,
      currentLabel: text,
      suggestedLabel: text,
      /** O token da comparação venceu (30 minutos): pede para recarregar a página. */
      expiredReload: text,
      selectedBadge: text,
      yourProfileLabel: text,
      chartTitle: text,
      averageLabel: text,
      averageNote: text,
      fewMembers: text,
      averageUnavailable: text,
      expectTitle: text,
      expectIntro: text,
      expectNone: text,
      expectUnavailable: text,
      loading: text,
      confirmButton: text,
      backButton: text,
    }),
    /** Enquanto o resultado é enviado ao servidor, logo depois da última pergunta. */
    submitting: text,
    /** Tela de quem já aceitou a casa. */
    acceptedTitle: text,
    /** Na página da pessoa, sem casa nem resultado (#203): convite para fazer o questionário. */
    inviteMessage: text,
    /** Limite de renovação com o tempo restante conhecido (#199); `{minutes}` é trocado na tela. */
    rateLimitedWait: text.refine((v) => v.includes("{minutes}"), "use {minutes}"),
    /** Aviso de tela (fora do termo): as respostas ficam guardadas cifradas, para a troca de casa. */
    consentStoredNotice: text,
    transferClosedNotice: text,
    changeHouseLink: text,
    /** Depois da casa aceita: o próximo passo é o perfil (via /inicio), ADR 0017. */
    continueLink: text,
    errors: z.strictObject({
      /** A casa não existe no banco ou está inativa. */
      unavailable: text,
      /** A pessoa já aceitou outra casa. */
      already_accepted: text,
      /** Cadastro incompleto ou acesso ainda não liberado. */
      not_active: text,
      /** O termo mudou enquanto a pessoa respondia: recarregar. */
      stale_consent: text,
      /** A coordenação encerrou a casa da pessoa: a volta é com ela. */
      removed_by_coordination: text,
      window_closed: text,
      house_conflict: text,
      /** Pedido de análise renovado há pouco (no máximo um por hora). */
      rate_limited: text,
      /** A Server Action rejeitou: o app foi atualizado ou a conexão caiu (#315). */
      app_updated: text,
      failed: text,
    }),
  }),
  /** "Ver contato" no perfil público (#48). */
  memberMap: z.strictObject({ menuLink: text, title: text, intro: text, rmspTitle: text, spTitle: text, legendTitle: text, fewNote: text, listSummary: text, placeColumn: text, bandColumn: text, noBand: text, source: text, failed: text }),
  personHistory: z.strictObject({ title: text, intro: text, linkLabel: text, otherTeam: text, current: text, period: text, reasonLabel: text, spokespersonsLabel: text, noSpokesperson: text, unnamed: text, empty: text, failed: text, reasons: z.strictObject({ moved: text, removed: text, unknown: text }) }),
  /** Pedido de contato entre colegas (#534). `{kinds}` e `{name}` são trocados na tela. */
  contactRequest: z.strictObject({
    title: text,
    intro: text,
    requestButton: text,
    requestAgainButton: text,
    pending: text,
    /** Com `{kinds}`. */
    granted: text,
    notGranted: text,
    notGrantedRetry: text,
    sent: text,
    sendFailed: text,
    /** Nome de cada contato dentro das frases. */
    kinds: z.strictObject({ whatsapp: text, social: text, email: text }),
    /** A conjunção da lista de tipos ("WhatsApp e e-mail"). */
    and: text,
    receivedTitle: text,
    receivedIntro: text,
    receivedEmpty: text,
    grantedGroup: text,
    /** Com `{name}`. */
    pendingLine: text,
    /** Com `{name}` e `{kinds}`. */
    grantedLine: text,
    /** Quem pediu e não tem nome legível. */
    unknownPerson: text,
    /** Com `{name}`. */
    kindsLegend: text,
    grantButton: text,
    refuseButton: text,
    revokeButton: text,
    outcomes: z.strictObject({ liberado: text, recusado: text, revogado: text, "sem-tipo": text, erro: text }),
  }),
  contactView: z.strictObject({
    title: text,
    note: text,
    buttons: z.strictObject({ whatsapp: text, social: text, email: text }),
    openWhatsapp: text,
    socialLabel: text,
    empty: text,
    forbidden: text,
    rateLimited: text,
    failed: text,
  }),
  /** Perfil público (#305). */
  publicProfile: z.strictObject({
    title: text,
    badgesTitle: text,
    noBadges: text,
    photoAlt: text,
    unreadableName: text,
    backLink: text,
    badgeKinds: z.strictObject({ house: text, totem: text }),
    prefs: z.strictObject({
      homeLink: text,
      title: text,
      intro: text,
      showLabel: text,
      orderLabel: text,
      saveButton: text,
      saved: text,
      errors: z.strictObject({ invalid: text, forbidden: text, failed: text }),
      backLink: text,
      /** Medalhas recebidas (#37): a escolha do que mostrar. */
      medals: z.strictObject({ title: text, empty: text, saveButton: text, orderLabel: text }),
    }),
    /** Cartão de medalha recebida (#37). `{seq}`, `{unit}` e `{date}` são trocados na tela. */
    medals: z.strictObject({ details: text, failed: text }),
  }),
  /** Novidades da página inicial (#307): o cartão da janela de troca de casa e o rótulo do link das publicadas. */
  teamSwap: z.strictObject({ menuLink: text, title: text, intro: text, currentTeam: text, noTeam: text, windowOpenUntil: text, windowOpen: text, windowClosed: text, formLegend: text, anyTeam: text, noOptions: text, formHint: text, submit: text, sending: text, pendingTitle: text, pendingLine: text, anyTeamShort: text, nextSteps: text, cancelButton: text, canceling: text, loading: text, loadFailed: text, homeOpen: text, homePending: text, last: z.strictObject({ approved: text, moved: text, refused: text, cancelled: text, expired: text, closed: text }), done: z.strictObject({ sent: text, cancelled: text }), errors: z.strictObject({ window_closed: text, unavailable: text, exists: text, closed: text, invalid: text, failed: text }), coordination: z.strictObject({ title: text, intro: text, empty: text, loadFailed: text, unnamed: text, line: text, anyTeam: text, approve: text, approveTo: text, refuse: text, moveLabel: text, moveChoose: text, move: text, saving: text, done: z.strictObject({ approved: text, moved: text, refused: text }), errors: z.strictObject({ window_closed: text, unavailable: text, exists: text, closed: text, invalid: text, failed: text }) }) }),
  cycles: z.strictObject({ menuLink: text, title: text, intro: text, cycleName: text, runningTitle: text, runningNone: text, startedOn: text, plannedTitle: text, plannedNone: text, lastClosedTitle: text, closedOn: text, datesLegend: text, startLabel: text, endLabel: text, noDates: text, datesBoth: text, datesStart: text, datesEnd: text, saveDates: text, createButton: text, startButton: text, startBlocked: text, closeButton: text, reopenButton: text, reopenHint: text, reopenBlocked: text, saving: text, loading: text, summaryTitle: text, summaryRunning: text, summaryNoRunning: text, summaryPlanned: text, summaryNoPlanned: text, summaryLastClosed: text, summaryManual: text, startExplain: text, closeExplain: text, closeConfirm: text, reopenConfirm: text, cancel: text, untilDate: text, opensOn: text, forcedNote: text, noDatesNote: text, windowsTitle: text, windowsIntro: text, registration: z.strictObject({ title: text, rule: text, datesRange: text, stateOpen: text, stateClosed: text, modes: z.strictObject({ auto: text, open: text, closed: text }) }), swap: z.strictObject({ title: text, rule: text, datesRange: text, stateOpen: text, stateClosed: text, modes: z.strictObject({ auto: text, open: text, closed: text }) }), modeLegend: text, saveMode: text, done: z.strictObject({ created: text, started: text, closed: text, reopened: text, dates: text, window: text }), errors: z.strictObject({ invalid: text, forbidden: text, planned_exists: text, running_exists: text, wrong_state: text, failed: text }) }),
  /** Mensagens diretas (ADR 0023). */
  messages: z.strictObject({ retentionDays: z.number().int().positive() }),
  news: z.strictObject({
    title: text,
    windowOpenTitle: text,
    windowOpenBody: text,
    windowOpenLink: text,
    linkLabel: text,
    publishedOn: text,
    markRead: text,
    markReadSaving: text,
    markedRead: text,
    markReadFailed: text,
    admin: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      unitLabel: text,
      unitGroup: text,
      houseGroup: text,
      houseOption: text,
      titleLabel: text,
      bodyLabel: text,
      linkLabel: text,
      expiresLabel: text,
      expiryNotice: text,
      expiryLegacy: text,
      publishButton: text,
      published: text,
      listTitle: text,
      houseLabel: text,
      expiresOn: text,
      empty: text,
      unitsEmpty: text,
      archiveButton: text,
      archived: text,
      errors: z.strictObject({ invalid: text, forbidden: text, failed: text }),
      backLink: text,
    }),
  }),
  /** Participação anterior no programa (#397): a pergunta do perfil e a fila da coordenação nacional. */
  academy: z.strictObject({
    /** As coortes (#519): ano e nome; a lista do que se pode marcar e buscar. */
    cohorts: z
      .array(z.strictObject({ year: z.number().int().min(2000).max(2100), name: text.optional() }))
      .min(1)
      .max(40)
      .refine((list) => new Set(list.map((c) => c.year)).size === list.length, "coorte repetida"),
    homeLink: text,
    title: text,
    intro: text,
    question: text,
    yes: text,
    no: text,
    yearsLegend: text,
    yearsHint: text,
    saveButton: text,
    saved: text,
    yearsStatusTitle: text,
    states: z.strictObject({ pending: text, approved: text, refused: text }),
    unreadable: text,
    approvedCountLabel: text,
    approvedCountHint: text,
    errors: z.strictObject({ invalid: text, forbidden: text, failed: text }),
    backLink: text,
    queue: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      empty: text,
      yearsLabel: text,
      unknownName: text,
      approveButton: text,
      refuseButton: text,
      approved: text,
      refused: text,
      errors: z.strictObject({ invalid: text, forbidden: text, not_pending: text, failed: text }),
      backLink: text,
    }),
  }),
  /** Habilidades da pessoa (#15). `{max}` e `{count}` são trocados na tela. */
  skills: z.strictObject({
    homeLink: text,
    title: text,
    intro: text,
    searchLabel: text,
    counter: text,
    limitReached: text,
    empty: text,
    /** Seleção e visualização (#406). `{count}` e `{term}` são trocados na tela. */
    removeSkill: text,
    showMore: text,
    showLess: text,
    groupCount: text,
    groupCountOne: text,
    foundBy: text,
    suggestFromSearch: text,
    unsaved: text,
    viewTitle: text,
    viewEmpty: text,
    editLink: text,
    saveButton: text,
    saved: text,
    suggestTitle: text,
    suggestHint: text,
    suggestLabel: text,
    suggestButton: text,
    suggested: text,
    mySuggestionsTitle: text,
    statusOpen: text,
    statusApproved: text,
    statusRejected: text,
    backLink: text,
    errors: z.strictObject({ forbidden: text, invalid: text, limit: text, not_found: text, too_many_open: text, daily_limit: text, exists: text, merge_invalid: text, merge_unknown: text, failed: text }),
    queue: z.strictObject({ menuLink: text, title: text, intro: text, empty: text, categoryLabel: text, approveButton: text, rejectButton: text, decided: text, backLink: text }),
    /** Gestão do catálogo pela coordenação nacional (#25). */
    catalog: z.strictObject({ menuLink: text, title: text, intro: text, done: text, createTitle: text, nameLabel: text, groupLabel: text, groupHint: text, createButton: text, renameGroupLabel: text, renameGroupButton: text, renameButton: text, moveButton: text, mergeLabel: text, mergeChoose: text, mergeButton: text, deactivateButton: text, reactivateButton: text, inactive: text, filterLabel: text, queueLink: text }),
    /** Busca de pessoas por habilidade (#23). `{count}` é trocado na tela. */
    search: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      introHouse: text,
      skillLabel: text,
      removeSkill: text,
      modeLabel: text,
      modeAll: text,
      modeAny: text,
      stateLabel: text,
      municipalityLabel: text,
      municipalityAny: text,
      municipalityHint: text,
      teamFilterLabel: text,
      teamAny: text,
      noTeamLabel: text,
      cohortLegend: text,
      cohortHint: text,
      cohortAny: text,
      submitButton: text,
      queryLabel: text,
      queryHelp: text,
      found: text,
      choose: text,
      chooseHouse: text,
      noResults: text,
      more: text,
      unreadableName: text,
      inCommon: text,
      teamLabel: text,
      noTeam: text,
      errors: z.strictObject({ forbidden: text, invalid: text, rate_limited: text, timeout: text, failed: text }),
      backLink: text,
    }),
  }),
  /**
   * Telas da coordenação do questionário (#174, ADR 0014): resultados, casos para analisar e
   * delegações. `{name}`, `{count}`, `{first}`, `{second}` e `{code}` são trocados na tela.
   */
  /** "Reportar problema" (#604): o botão de toda tela logada e a fila do tech_admin. */
  problemReport: z.strictObject({
    button: text,
    label: text,
    hint: text,
    send: text,
    sending: text,
    done: text,
    again: text,
    rateLimitedIn: text,
    errors: z.strictObject({ invalid: text, rate_limited: text, failed: text }),
    queue: z.strictObject({
      link: text,
      title: text,
      intro: text,
      empty: text,
      screenLabel: text,
      statusNew: text,
      statusHandled: text,
      markHandled: text,
      markNew: text,
      handledNotice: text,
      reopenedNotice: text,
      updateFailed: text,
      noName: text,
      statusLabel: text,
      periodLabel: text,
      all: text,
      lastDays: text,
      filterButton: text,
      clearFilter: text,
      emptyFiltered: text,
      nextPage: text,
      firstPage: text,
      continuedFrom: text,
    }),
  }),
  /** Portfólio por links (#70). */
  portfolio: z.strictObject({
    title: text,
    viewTitle: text,
    link: text,
    intro: text,
    empty: text,
    newTitle: text,
    titleLabel: text,
    linkLabel: text,
    linkHint: text,
    kindLabel: text,
    add: text,
    adding: text,
    added: text,
    remove: text,
    removed: text,
    removeFailed: text,
    readFailed: text,
    full: text,
    previewTitle: text,
    loadPreview: text,
    previewNotice: text,
    newTab: text,
    unreadable: text,
    kinds: z.strictObject({ video: text, image: text, text: text, other: text }),
    errors: z.strictObject({ title: text, link: text, kind: text, limit: text, failed: text }),
  }),
  questionnaireCoordination: z.strictObject({
    /** Cabeçalho da coluna dos botões nas tabelas de casas, só para leitor de tela. */
    columnActions: text,
    linkResults: text,
    linkQueue: text,
    linkDelegations: text,
    backLink: text,
    noName: text,
    results: z.strictObject({
      title: text,
      intro: text,
      houseFilterLabel: text,
      houseFilterAll: text,
      filterButton: text,
      empty: text,
      columnPerson: text,
      columnHouse: text,
      columnDate: text,
      openLink: text,
      truncated: text.refine((v) => v.includes("{count}"), "use {count}"),
      detailTitle: text.refine((v) => v.includes("{name}"), "use {name}"),
      houseLabel: text,
      totemLabel: text,
      totemPending: text,
      totemUndecided: text,
      dateLabel: text,
      chartTitle: text,
      /** Destaque da casa na legenda do gráfico (#201). */
      chartCurrentHouse: text,
      noScores: text,
      columnChosen: text,
      chosenNone: text,
      differsMark: text,
      changedByCoordination: text.refine((v) => v.includes("{date}"), "use {date}"),
      otherHouseFilter: text,
      chosenLabel: text,
      chosenDateLabel: text,
      changeHouseTitle: text,
      changeHouseLabel: text,
      changeHouseButton: text,
      changedNotice: text,
      unreadableOne: text,
      backLink: text,
    }),
    queue: z.strictObject({
      title: text,
      intro: text,
      empty: text,
      columnPerson: text,
      columnDate: text,
      columnAxes: text,
      kindTotem: text,
      legacyKey: text,
      legacyKeyNotice: text,
      openLink: text,
      truncated: text.refine((v) => v.includes("{count}"), "use {count}"),
      unreadableList: text.refine((v) => v.includes("{count}"), "use {count}"),
      caseTitle: text.refine((v) => v.includes("{name}"), "use {name}"),
      tiedAxesLabel: text,
      answersTitle: text,
      chartTitle: text,
      /** Destaque da casa na legenda do gráfico (#201). */
      chartCurrentHouse: text,
      resolveTitle: text,
      totemOnlyNotice: text.refine((v) => v.includes("{house}"), "use {house}"),
      houseLabel: text,
      totemLabel: text,
      totemOption: text.refine((v) => v.includes("{label}") && v.includes("{description}"), "use {label} e {description}"),
      resolveButton: text,
      resolvedNotice: text,
      unreadableOne: text,
      backLink: text,
    }),
    delegations: z.strictObject({
      title: text,
      intro: text,
      activeTitle: text,
      empty: text,
      columnManager: text,
      columnUnit: text,
      columnDate: text,
      revokeButton: text,
      grantTitle: text,
      managerLabel: text,
      grantButton: text,
      noCandidates: text,
      grantedNotice: text,
      revokedNotice: text,
    }),
    errors: z.strictObject({
      forbidden: text,
      invalid: text,
      not_found: text,
      exists: text,
      changed: text,
      failed: text,
    }),
  }),
  /** Equipes da coordenação (#28, #29). `{count}` e `{unit}` são trocados na tela. */
  errorPage: z.strictObject({ title: text, generic: text, timeout: text, retry: text, homeLink: text, reference: text }),
  notFoundPage: z.strictObject({ title: text, text: text, coordinationText: text }),
  activities: z.strictObject({
    title: text,
    menuLink: text,
    intro: text,
    origins: z.strictObject({ national: text, state: text, house: text }),
    nationalCardTitle: text,
    nationalCardLink: text,
    responses: z.strictObject({ todo: text, doing: text, delivered: text, approved: text, refused: text }),
    statuses: z.strictObject({ open: text, closed: text, cancelled: text }),
    closedHint: text,
    publishTitle: text,
    targetLabel: text,
    targetNational: text,
    targetState: text.refine((v) => v.includes("{unit}"), "use {unit}"),
    targetHouse: text.refine((v) => v.includes("{house}"), "use {house}").refine((v) => v.includes("{unit}"), "use {unit}"),
    personLabel: text,
    personAll: text,
    personHint: text,
    titleLabel: text,
    descriptionLabel: text,
    noPersonalData: text,
    dueLabel: text,
    publish: text,
    listTitle: text,
    listEmpty: text,
    open: text,
    waiting: text.refine((v) => v.includes("{count}"), "use {count}"),
    approvedCount: text.refine((v) => v.includes("{count}"), "use {count}"),
    refuse: text,
    onlyYou: text,
    queueTitle: text,
    queueEmpty: text,
    approve: text,
    giveBack: text,
    manageTitle: text,
    changeDue: text,
    close: text,
    closeHint: text,
    cancel: text,
    cancelHint: text,
    back: text,
    saving: text,
    unnamed: text,
    errors: z.strictObject({ invalid: text, forbidden: text, failed: text, load: text }),
    done: z.strictObject({ publish: text, start: text, deliver: text, refuse: text, approve: text, return: text, due: text, close: text, cancel: text }),
  }),
  teamWork: z.strictObject({
    title: text,
    mineEmpty: text,
    teamsTitle: text,
    teamsEmpty: text,
    /** Resumo do Início (#540): `{count}` é trocado na tela. */
    homeTeamTitle: text,
    homeOpen: text.refine((v) => v.includes("{count}"), "use {count}"),
    homeOpenOne: text,
    homeNoneOpen: text,
    homeMore: text.refine((v) => v.includes("{count}"), "use {count}"),
    teamLink: text,
    missionsTitle: text,
    missionsEmpty: text,
    tasksEmpty: text,
    unassignedTitle: text,
    unassignedHint: text,
    newMission: text,
    createMission: text,
    editMission: text,
    saveMission: text,
    completeMission: text,
    cancelMission: text,
    newTask: text,
    createTask: text,
    adjustTitle: text,
    titleLabel: text,
    descriptionLabel: text,
    noPersonalData: text,
    dueLabel: text,
    ownerLabel: text,
    keepOwner: text,
    assigneeLabel: text,
    choose: text,
    reassign: text,
    changeDue: text,
    cancelTask: text,
    approve: text,
    giveBack: text,
    start: text,
    deliver: text,
    refuseTitle: text,
    reasonLabel: text,
    refuse: text,
    dueOn: text,
    owner: text,
    noOne: text,
    unnamed: text,
    lateForMission: text,
    boardLink: text,
    boardTitle: text,
    onlyMine: text,
    showAll: text,
    columnEmpty: text,
    backToTeam: text,
    colleaguesTitle: text,
    colleaguesEmpty: text,
    colleaguesNote: text,
    colleaguesSettings: text,
    colleagueLead: text,
    colleagueLink: text,
    timelineLink: text,
    timelineTitle: text,
    timelineEmpty: text,
    timelineOlder: text,
    timelineNewest: text,
    timelineAll: text,
    timelineBy: text,
    timelineAbout: text,
    timelineDueChange: text,
    timelineReason: text,
    timelineMission: text,
    timelineTask: text,
    events: z.strictObject({ mission_created: text, mission_owner_changed: text, mission_due_changed: text, mission_completed: text, mission_cancelled: text, task_created: text, task_assigned: text, task_reassigned: text, task_unassigned: text, task_refused: text, task_released: text, task_due_changed: text, task_started: text, task_delivered: text, task_returned: text, task_approved: text, task_cancelled: text }),
    reasons: z.strictObject({ no_time: text, not_my_skill: text, conflict: text, other: text }),
    status: z.strictObject({ todo: text, doing: text, delivered: text, approved: text, cancelled: text }),
    missionStatus: z.strictObject({ open: text, completed: text, cancelled: text }),
    done: z.strictObject({ create_mission: text, update_mission: text, complete_mission: text, cancel_mission: text, create_task: text, reassign: text, due: text, refuse: text, start: text, deliver: text, approve: text, return: text, cancel: text }),
    errors: z.strictObject({ invalid: text, forbidden: text, failed: text }),
  }),
  /** Medalhas na coordenação (#35). `{unit}`, `{seq}`, `{date}` e `{max}` são trocados na tela. */
  badgesAdmin: z.strictObject({
    menuLink: text,
    title: text,
    intro: text,
    /** Aviso ao lado de todo campo que grava texto público (nome, descrição, justificativa e motivo). */
    publicWarning: text,
    listTitle: text,
    empty: text,
    openLink: text,
    ofUnit: text,
    create: z.strictObject({ title: text, unitLabel: text, nameLabel: text, descriptionLabel: text, button: text }),
    image: z.strictObject({
      chooseLabel: text,
      warning: text,
      previewLabel: text,
      previewHint: text,
      zoomLabel: text,
      xLabel: text,
      yLabel: text,
      rotateLabel: text,
      rotations: z.strictObject({ "0": text, "90": text, "180": text, "270": text }),
      shapeLabel: text,
      shapes: z.strictObject({ quadrada: text, redonda: text }),
      replaceTitle: text,
      replaceHint: text,
      replaceButton: text,
    }),
    detail: z.strictObject({
      grantHint: text,
      findPeople: text,
      automaticHint: text,
      awardsTitle: text,
      awardsEmpty: text,
      awarded: text,
      unnamed: text,
      revokeSummary: text,
      revokeLabel: text,
      revokeButton: text,
      revokedOn: text,
      truncated: text,
      backLink: text,
    }),
    grant: z.strictObject({
      title: text,
      badgeLabel: text,
      choose: text,
      reasonLabel: text,
      button: text,
      listLink: text,
      outcomes: z.strictObject({ ok: text, reason: text, invalid: text, forbidden: text, duplicate: text, failed: text }),
    }),
    done: z.strictObject({ created: text, revoked: text, image: text }),
    errors: z.strictObject({ invalid: text, reason: text, forbidden: text, duplicate: text, failed: text, type: text, large: text, unreadable: text, limit: text }),
  }),
  teams: z.strictObject({
    menuLink: text,
    title: text,
    intro: text,
    createTitle: text,
    parentLabel: text,
    nameLabel: text,
    createButton: text,
    listTitle: text,
    empty: text,
    parentsEmpty: text,
    openLink: text,
    inUnit: text,
    detail: z.strictObject({
      membersTitle: text,
      membersEmpty: text,
      leadLabel: text,
      makeLead: text,
      removeLead: text,
      rolesTitle: text,
      roleLabels: z.strictObject({ lead: text, spokesperson: text, researcher: text, mediator: text, militant: text }),
      makeSpokesperson: text,
      replaceLead: text,
      replaceSpokesperson: text,
      rulesHint: text,
      spokespersonByAbove: text,
      removeSpokesperson: text,
      leadNone: text,
      leadNoCandidate: text,
      spokespersonNone: text,
      spokespersonNoCandidate: text,
      offRuleLead: text,
      offRuleSpokesperson: text,
      offRuleBadge: text,
      removeButton: text,
      unnamed: text,
      archiveTitle: text,
      archiveHint: text,
      archiveButton: text,
      vacancies: text,
      full: text,
      addHint: text,
      addLink: text,
      backLink: text,
    }),
    select: z.strictObject({ legend: text, teamLabel: text, chooseTeam: text, addButton: text, pickLabel: text, noTeams: text, createLink: text }),
    done: z.strictObject({ created: text, leadSet: text, leadRemoved: text, spokespersonSet: text, spokespersonRemoved: text, removed: text, notInTeam: text, archived: text, added: text, refused: text }),
    errors: z.strictObject({ invalid: text, forbidden: text, not_member: text, wrong_house: text, failed: text }),
  }),
  /**
   * Telas da coordenação (#26, ADR 0008 §1): envio da lista de autorizados e fila de espera.
   * `{count}`, `{lines}`, `{date}`, `{city}`, `{state}` e `{name}` são trocados na tela.
   */
  coordination: z.strictObject({
    title: text,
    intro: text,
    backLink: text,
    homeBackLink: text,
    pickerIntro: text,
    switchLink: text,
    scopes: z.strictObject({
      national: text,
      state: text,
      region: text,
      monitoring: text,
      house: text,
      houseInUnit: text,
    }),
    /** Membros da casa (#540, PR 7b). `{count}` é trocado na tela. */
    houseMembers: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      count: text,
      countOne: text,
      empty: text,
      unitLabel: text,
      sinceLabel: text,
      unreadableName: text,
      you: text,
      failed: text,
      backLink: text,
    }),
    allowlist: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      privacyNote: text,
      fileLabel: text,
      fileHint: text,
      sourceLabel: text,
      /** Rótulo de cada origem da lista (`access_allowlist.source`). */
      sources: z.strictObject({ academy: text, form: text, manual: text }),
      submitButton: text,
      sending: text,
      doneTitle: text,
      received: text,
      promoted: text,
      invalidLines: text,
      invalidLinesMore: text,
      /** Total de linhas ruins, com `{count}` (a tela lista só as primeiras). */
      invalidLinesTotal: text,
      errors: z.strictObject({
        no_file: text,
        wrong_type: text,
        too_large: text,
        too_many: text,
        empty: text,
        invalid_source: text,
        /** O banco recusou: só o gestor da raiz importa. */
        forbidden: text,
        failed: text,
      }),
      /** Autorizar um e-mail à mão (campo + botão). */
      addEmail: z.strictObject({
        title: text,
        label: text,
        hint: text,
        button: text,
        adding: text,
        added: text,
        already: text,
        errors: z.strictObject({ invalid_email: text, forbidden: text, rate_limited: text, failed: text }),
      }),
    }),
    waitlist: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      empty: text,
      since: text,
      place: text,
      approveButton: text,
      blockButton: text,
      confirmApprove: text,
      confirmBlock: text,
      confirmApproveButton: text,
      confirmBlockButton: text,
      cancelButton: text,
      /** No lugar do nome que não pôde ser lido. */
      unknownName: text,
      incompleteProfile: text,
      /** Aviso na linha de nome ilegível: "Liberar" fica desabilitado. */
      unknownNameNote: text,
      nextPage: text,
      firstPage: text,
      /** Resultado da decisão, mostrado no topo da fila. */
      done: z.strictObject({ liberado: text, bloqueado: text, indisponivel: text, erro: text }),
    }),
    /** Bloquear ou desbloquear quem já entrou (#26). Por ação: `block` e `unblock`. */
    memberBlock: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      emailLabel: text,
      actionLabel: text,
      actions: z.strictObject({ block: text, unblock: text }),
      reasonLabel: text,
      reasonNone: text,
      reasons: z.strictObject({ impersonation: text, conduct: text, other: text }),
      continueButton: text,
      confirm: z.strictObject({ block: text, unblock: text }),
      confirmReason: text,
      confirmButton: z.strictObject({ block: text, unblock: text }),
      cancelButton: text,
      done: z.strictObject({ block: text, unblock: text }),
      errors: z.strictObject({
        invalid_email: text,
        invalid_action: text,
        invalid_reason: text,
        forbidden: text,
        rate_limited: text,
        failed: text,
      }),
    }),
    /** Papéis por escopo (#22): dar por e-mail (resposta neutra), listar e retirar. */
    roles: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      grantTitle: text,
      emailLabel: text,
      roleLabel: text,
      unitLabel: text,
      grantButton: text,
      noUnits: text,
      /** Resposta neutra: igual exista ou não a conta. */
      done: text,
      activeTitle: text,
      empty: text,
      columnPerson: text,
      columnRole: text,
      columnUnit: text,
      columnDate: text,
      /** Cabeçalho da coluna do botão, só para leitor de tela. */
      columnActions: text,
      noName: text,
      revokeButton: text,
      revokedNotice: text,
      /** Líder de casa da região (#526). */
      houseLeaders: z.strictObject({
        title: text,
        intro: text,
        regionLabel: text,
        chooseRegion: text,
        houseLabel: text,
        chooseHouse: text,
        button: text,
        done: text,
        activeTitle: text,
        empty: text,
        columnHouse: text,
        invalid: text,
        /** Para o estadual e o nacional (#540): nomeiam em regiões, estados ou na raiz, não só na própria região. */
        territory: z.strictObject({ title: text, intro: text, unitLabel: text, chooseRegion: text, wholeState: text, done: text, invalid: text }),
      }),
      errors: z.strictObject({
        invalid_email: text,
        invalid_role: text,
        invalid_unit: text,
        forbidden: text,
        rate_limited: text,
        failed: text,
      }),
    }),
    /** Coordenação estadual pelo mapa do Brasil (#541): só a nacional nomeia e retira (resposta neutra ao nomear). */
    states: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      mapLabel: text,
      legendWith: text,
      legendWithout: text,
      mapHint: text,
      mapHintTouch: text,
      pickTitle: text,
      pickHint: text,
      statusWith: text,
      statusWithout: text,
      since: text,
      remove: text,
      removeLabel: text,
      confirmRemove: text,
      confirmButton: text,
      cancel: text,
      livesOutside: text,
      chosen: text,
      noName: text,
      emailLabel: text,
      button: text,
      note: text,
      done: text,
      removed: text,
      listTitle: text,
      errors: z.strictObject({ invalid_email: text, self: text, forbidden: text, rate_limited: text, failed: text }),
    }),
    /** Regiões do estado (#528): criar região e nomear o coordenador (resposta neutra para o e-mail de outra pessoa). */
    regions: z.strictObject({
      menuLink: text,
      title: text,
      intro: text,
      noStates: text,
      statesTitle: text,
      regionsTitle: text,
      noRegions: text,
      createTitle: text,
      nameLabel: text,
      createButton: text,
      createdNotice: text,
      backToRegions: text,
      coordinatorTitle: text,
      coordinator: z.strictObject({
        emailLabel: text,
        button: text,
        done: text,
        errors: z.strictObject({ invalid_email: text, self: text, forbidden: text, rate_limited: text, failed: text }),
      }),
      coordinatorsList: text,
      noCoordinators: text,
      noName: text,
      coverageTitle: text,
      coverage: z.strictObject({
        intro: text,
        marked: text,
        none: text,
        whole: text,
        remove: text,
        searchLabel: text,
        noMatch: text,
        districts: text,
        noDistricts: text,
        preview: text,
        save: text,
        saved: text,
        previewTitle: text,
        livesInArea: text,
        otherRegions: text,
        membersMoved: text,
        membersToState: text,
        teamsMoved: text,
        mixedTitle: text,
        decisionRequired: text,
        errors: z.strictObject({ forbidden: text, decision_required: text, invalid_area: text, invalid_decision: text, failed: text }),
        stale: text,
      }),
      map: z.strictObject({
        title: text,
        intro: text,
        brushLabel: text,
        brushMobileLabel: text,
        coordinates: text,
        noCoordinator: text,
        moreCoordinators: text,
        unnamedCoordinators: text,
        erase: text,
        zoomIn: text,
        zoomOut: text,
        zoomReset: text,
        stateView: text,
        capitalView: text,
        backToState: text,
        paintCapital: text,
        stateHint: text,
        capitalHint: text,
        people: text,
        unassigned: text,
        split: text,
        noRegion: text,
        outdated: text,
        listTitle: text,
        listIntro: text,
        searchLabel: text,
        searchHint: text,
        found: text,
        municipalities: text,
        districts: text,
        selectMany: text,
        selectDone: text,
        selected: text,
        apply: text,
        viewLabel: text,
        listTab: text,
        mapTab: text,
        noMatch: text,
        previewTitle: text,
        previewing: text,
        noChanges: text,
        mixedTitle: text,
        mixedIntro: text,
        save: text,
        undo: text,
        saved: text,
      }),
      createErrors: z.strictObject({ invalid_name: text, name_taken: text, forbidden: text, failed: text }),
    }),
  }),
  houses: z
    .array(houseSchema)
    .min(1)
    .superRefine((houses, ctx) => {
      const seen = new Set<string>();
      const activities = new Set<string>();
      const singleRoles = new Set<string>();
      houses.forEach((house, index) => {
        if (house.teamRole === "lead" || house.teamRole === "spokesperson") {
          if (singleRoles.has(house.teamRole)) {
            ctx.addIssue({ code: "custom", message: "coordenador e porta-voz são de uma casa só", path: [index, "teamRole"] });
          }
          singleRoles.add(house.teamRole);
        }
        if (seen.has(house.id)) {
          ctx.addIssue({ code: "custom", message: "id de casa repetido", path: [index, "id"] });
        }
        seen.add(house.id);
        house.activities.forEach((activity, i) => {
          if (activities.has(activity)) {
            ctx.addIssue({ code: "custom", message: "atividade em mais de uma casa", path: [index, "activities", i] });
          }
          activities.add(activity);
        });
      });
    }),
});

/** Erro de configuração: a mensagem cita só os campos, nunca os valores. */
export class InstanceConfigError extends Error {
  constructor(readonly fields: string[]) {
    super(`Configuração da instância inválida (config/instance.ts): ${fields.join(", ")}`);
    this.name = "InstanceConfigError";
  }
}

/**
 * Valida a configuração na carga do app e falha cedo (o build quebra). A mensagem de erro traz
 * só o caminho de cada campo inválido, nunca o valor.
 */
export function parseInstanceConfig(raw: unknown): Readonly<z.infer<typeof instanceConfigSchema>> {
  const result = instanceConfigSchema.safeParse(raw);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".") || "(raiz)"))];
    throw new InstanceConfigError(fields);
  }
  return Object.freeze(result.data);
}
