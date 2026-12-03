import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { InstanceConfigError, parseInstanceConfig, roleKeys } from "./schema";

const valid = {
  name: "Nome",
  shortName: "Curto",
  colors: { primary: "#000000", secondary: "#FFFFFF" },
  roleLabels: Object.fromEntries(roleKeys.map((k) => [k, `rótulo ${k}`])),
  home: { title: "Título", message: "Mensagem" },
  waitlist: { title: "Espera", message: "Mensagem de espera", signOutButton: "Sair" },
  auth: {
    title: "t",
    intro: "t",
    googleButton: "t",
    emailLabel: "t",
    emailButton: "t",
    passwordLabel: "t",
    passwordButton: "t",
    recoverButton: "t",
    recoverySent: "t",
    emailNeedsScript: "t",
    emailSent: "t",
    signupClosed: "t",
    signedOut: "t",
    signOutButton: "t",
    signedInTitle: "t",
    greeting: "t {name}",
    connectedAs: "t",
    navLabel: "t",
    navHome: "t",
    navBack: "t",
    confirmTitle: "t",
    confirmMessage: "t",
    confirmButton: "t",
    errors: { invalid_email: "t", rate_limited: "t", unavailable: "t", failed: "t", blocked: "t", legacy_link: "t", bad_credentials: "t", session_expired: "t" },
  },
  password: {
    title: "t",
    homeLink: "t",
    intro: "t",
    rules: "t",
    googleMessage: "t",
    currentLabel: "t",
    currentHint: "t",
    newLabel: "t",
    confirmLabel: "t",
    saveButton: "t",
    removeButton: "t",
    removeHint: "t",
    sectionTitle: "t",
    meterLabel: "t",
    strength: { weak: "t", ok: "t", strong: "t" },
    status: { saved: "t", removed: "t" },
    errors: Object.fromEntries(
      ["too_short", "too_long", "common", "pwned", "mismatch", "current_required", "current_wrong", "reauth_needed", "same", "rate_limited", "unavailable", "failed"].map((k) => [k, "t"]),
    ),
  },
  emails: {
    expires: "t",
    fallback: "t",
    footer: "t",
    templates: Object.fromEntries(
      ["magic-link", "confirmation", "recovery", "invite", "email-change"].map((kind) => [kind, { subject: "t", heading: "t", intro: "t", button: "t" }]),
    ),
  },
  profile: {
    title: "t",
    intro: "t",
    nameLabel: "t",
    nameHint: "t",
    completeNameNotice: "t",
    whatsappLabel: "t",
    whatsappHint: "t",
    stateLabel: "t",
    statePlaceholder: "t",
    municipalitySearchLabel: "t",
    municipalitySearchHint: "t",
    municipalityNoMatch: "t",
    municipalityLabel: "t",
    municipalityPlaceholder: "t",
    localitiesLoading: "t",
    localitiesFailed: "t",
    districtLabel: "t",
    districtHint: "t",
    districtNone: "t",
    neighborhoodLabel: "t",
    neighborhoodHint: "t",
    photoEnabled: false,
    photoTitle: "t",
    photoRules: "t",
    photoNotice: "t",
    photoChoose: "t",
    photoSend: "t",
    photoReplaceHint: "t",
    photoRemove: "t",
    photoAlt: "t",
    photoStatus: { ok: "t", removida: "t", tipo: "t", grande: "t", ilegivel: "t", limite: "t", erro: "t" },
    backgroundTitle: "t",
    backgroundHint: "t",
    educationLevelLabel: "t",
    educationLevelNone: "t",
    educationLevels: { elementary: "t", high_school: "t", college_incomplete: "t", college_complete: "t", postgraduate: "t" },
    educationDetailLabel: "t",
    educationDetailHint: "t",
    occupationLabel: "t",
    occupationHint: "t",
    neighborhoodUnreadable: "t",
    replaceNeighborhood: "t",
    socialLinksLabel: "t",
    socialLinksHint: "t",
    socialLinkLabel: "t",
    addSocialLink: "t",
    removeSocialLink: "t",
    socialLinksUnreadable: "t",
    replaceSocialLinks: "t",
    socialLinksTitle: "t",
    saveButton: "t",
    saving: "t",
    saved: "t",
    editLink: "t",
    errorSummary: "t",
    fieldErrors: { displayName: "t", whatsapp: "t", municipalityCode: "t", district: "t", neighborhood: "t", socialLinks: "t", educationLevel: "t", educationDetail: "t", occupation: "t" },
    duplicateWhatsapp: "t",
    tooManyAttempts: "t",
    failed: "t",
  },
  myData: { downloadButton: "t", downloadHint: "t", rateLimited: "t", failed: "t", fileDescription: "t" },
  deleteAccount: {
    homeLink: "t",
    title: "t",
    warnings: ["t"],
    reauthMessage: "t",
    reauthButton: "t",
    confirmLabel: "t",
    confirmButton: "t",
    cancelLink: "t",
    invalidConfirmation: "t",
    reauthRequired: "t",
    failed: "t",
    goodbyeTitle: "t",
    goodbyeMessage: "t",
    goodbyeLink: "t",
  },
  contactVisibility: {
    title: "t",
    homeLink: "t",
    intro: "t",
    kinds: { whatsapp: "t", social: "t", email: "t" },
    scopes: { none: "t", team: "t", team_house: "t" },
    explain: { none: "t", team: "t", team_house: "t" },
    leaveNote: "t",
    saved: "t",
    failed: "t",
    viewsTitle: "t",
    viewsEmpty: "t",
    viewsLine: "{name} {kind} {date}",
    viewsKinds: { whatsapp: "t", social: "t", email: "t" },
    viewsUnknownPerson: "t",
    viewsNote: "t",
  },
  houseSelection: {
    title: "t",
    activitiesTitle: "t",
    consentTitle: "t",
    consentAccept: "t",
    consentDecline: "t",
    progress: "{current} de {total}",
    scaleLegend: "t",
    scaleIntensities: ["t", "t", "t", "t", "t", "t"],
    nextButton: "t",
    finishButton: "t",
    chartTitle: "t",
    chartCurrentHouse: "t",
    backButton: "t",
    suggestedTitle: "t",
    chosenTitle: "t",
    firstStepsTitle: "t",
    videosTitle: "t",
    acceptButton: "t",
    chooseOtherButton: "t",
    minAverageMembers: 10,
    averageCacheSeconds: 600,
    compare: {
      title: "t", intro: "t", suggestedBadge: "t", currentBadge: "t", currentLabel: "t", suggestedLabel: "t", expiredReload: "t", selectedBadge: "t", yourProfileLabel: "t", chartTitle: "t", averageLabel: "t",
      averageNote: "t", fewMembers: "t", averageUnavailable: "t", expectTitle: "t", expectIntro: "t", expectNone: "t",
      expectUnavailable: "t", loading: "t", confirmButton: "t", backButton: "t",
    },
    submitting: "t",
    ownHouseLink: "t",
    inviteMessage: "t",
    acceptedTitle: "t",
    homeLink: "t",
    rateLimitedWait: "{minutes}",
    consentStoredNotice: "t",
    transferClosedNotice: "t",
    changeHouseLink: "t",
    continueLink: "t",
    errors: {
      unavailable: "t",
      already_accepted: "t",
      not_active: "t",
      stale_consent: "t",
      removed_by_coordination: "t",
      window_closed: "t",
      house_conflict: "t",
      app_updated: "t",
      rate_limited: "t",
      failed: "t",
    },
  },
  contactView: {
    title: "t", note: "t", buttons: { whatsapp: "t", social: "t", email: "t" }, openWhatsapp: "t", socialLabel: "t",
    empty: "t", forbidden: "t", rateLimited: "t", failed: "t",
  },
  publicProfile: {
    title: "t", badgesTitle: "t", noBadges: "t", photoAlt: "t", unreadableName: "t", backLink: "t",
    badgeKinds: { house: "t", totem: "t" },
    prefs: {
      homeLink: "t", title: "t", intro: "t", showLabel: "t", orderLabel: "t", saveButton: "t", saved: "t",
      errors: { invalid: "t", forbidden: "t", failed: "t" },
      backLink: "t",
    },
  },
  academy: {
    homeLink: "t", title: "t", intro: "t", question: "t", yes: "t", no: "t", yearsLegend: "t", yearsHint: "t", saveButton: "t", saved: "t",
    yearsStatusTitle: "t", states: { pending: "t", approved: "t", refused: "t" }, unreadable: "t", approvedCountLabel: "t", approvedCountHint: "t", errors: { invalid: "t", forbidden: "t", failed: "t" }, backLink: "t",
    queue: {
      menuLink: "t", title: "t", intro: "t", empty: "t", yearsLabel: "t", unknownName: "t", approveButton: "t", refuseButton: "t",
      approved: "t", refused: "t", errors: { invalid: "t", forbidden: "t", not_pending: "t", failed: "t" }, backLink: "t",
    },
  },
  news: {
    title: "t", windowOpenTitle: "t", windowOpenBody: "t", windowOpenLink: "t", linkLabel: "t",
    admin: {
      menuLink: "t", title: "t", intro: "t", unitLabel: "t", titleLabel: "t", bodyLabel: "t", linkLabel: "t", expiresLabel: "t",
      publishButton: "t", published: "t", listTitle: "t", empty: "t", unitsEmpty: "t", archiveButton: "t", archived: "t",
      errors: { invalid: "t", forbidden: "t", failed: "t" }, backLink: "t",
    },
  },
  skills: {
    homeLink: "t", title: "t", intro: "t", searchLabel: "t", counter: "t", limitReached: "t", empty: "t", saveButton: "t", saved: "t",
    removeSkill: "t", showMore: "t", showLess: "t", groupCount: "t", groupCountOne: "t", foundBy: "t", suggestFromSearch: "t", unsaved: "t", viewTitle: "t", viewEmpty: "t", editLink: "t",
    suggestTitle: "t", suggestHint: "t", suggestLabel: "t", suggestButton: "t", suggested: "t", mySuggestionsTitle: "t",
    statusOpen: "t", statusApproved: "t", statusRejected: "t", backLink: "t",
    errors: { forbidden: "t", invalid: "t", limit: "t", not_found: "t", too_many_open: "t", daily_limit: "t", exists: "t", merge_invalid: "t", merge_unknown: "t", failed: "t" },
    queue: { menuLink: "t", title: "t", intro: "t", empty: "t", categoryLabel: "t", approveButton: "t", rejectButton: "t", decided: "t", backLink: "t" },
    catalog: { menuLink: "t", title: "t", intro: "t", done: "t", createTitle: "t", nameLabel: "t", groupLabel: "t", groupHint: "t", createButton: "t", renameGroupLabel: "t", renameGroupButton: "t", renameButton: "t", moveButton: "t", mergeLabel: "t", mergeChoose: "t", mergeButton: "t", deactivateButton: "t", reactivateButton: "t", inactive: "t", filterLabel: "t", queueLink: "t" },
    search: {
      menuLink: "t", title: "t", intro: "t", skillLabel: "t", removeSkill: "t", modeLabel: "t", modeAll: "t", modeAny: "t", stateLabel: "t", municipalityLabel: "t", municipalityAny: "t", municipalityHint: "t", teamFilterLabel: "t", teamAny: "t",
      noTeamLabel: "t", submitButton: "t", queryLabel: "t", queryHelp: "t", found: "t", choose: "t", noResults: "t", more: "t", unreadableName: "t", inCommon: "t", teamLabel: "t", noTeam: "t",
      errors: { forbidden: "t", invalid: "t", rate_limited: "t", timeout: "t", failed: "t" }, backLink: "t",
    },
  },
  questionnaireCoordination: {
    linkResults: "t", linkQueue: "t", linkDelegations: "t", linkWindow: "t", window: { title: "t", intro: "t", statusOpen: "t", statusClosed: "t", openButton: "t", closeButton: "t", failed: "t" }, backLink: "t", noName: "t",
    results: {
      title: "t", intro: "t", houseFilterLabel: "t", houseFilterAll: "t", filterButton: "t", empty: "t",
      columnPerson: "t", columnHouse: "t", columnDate: "t", openLink: "t",
      truncated: "{count}", detailTitle: "{name}", houseLabel: "t", totemLabel: "t", dateLabel: "t",
      chartTitle: "t", chartCurrentHouse: "t", totemPending: "t", totemUndecided: "t", noScores: "t", columnChosen: "t", chosenNone: "t", differsMark: "t", changedByCoordination: "{date}", otherHouseFilter: "t", chosenLabel: "t", chosenDateLabel: "t", changeHouseTitle: "t", changeHouseLabel: "t", changeHouseButton: "t", changedNotice: "t", unreadableOne: "t", backLink: "t",
    },
    queue: {
      title: "t", intro: "t", empty: "t", columnPerson: "t", columnDate: "t", columnAxes: "t", kindTotem: "t", legacyKey: "t", legacyKeyNotice: "t", openLink: "t",
      truncated: "{count}", unreadableList: "{count}", caseTitle: "{name}", tiedAxesLabel: "t", answersTitle: "t", chartTitle: "t", chartCurrentHouse: "t",
      resolveTitle: "t", totemOnlyNotice: "{house}", houseLabel: "t", totemLabel: "t", totemOption: "{label}{description}",
      resolveButton: "t", resolvedNotice: "t", unreadableOne: "t", backLink: "t",
    },
    delegations: {
      title: "t", intro: "t", activeTitle: "t", empty: "t", columnManager: "t", columnUnit: "t", columnDate: "t",
      revokeButton: "t", grantTitle: "t", managerLabel: "t", grantButton: "t", noCandidates: "t",
      grantedNotice: "t", revokedNotice: "t",
    },
    errors: { forbidden: "t", invalid: "t", not_found: "t", exists: "t", changed: "t", failed: "t" },
  },
  errorPage: {
    title: "Algo deu errado",
    generic: "Não deu para carregar agora. Tente de novo em instantes.",
    timeout: "A consulta demorou demais e foi interrompida. Tente de novo em instantes.",
    retry: "Tentar de novo",
    homeLink: "Ir para o início",
    reference: "Código do erro: {code}",
  },
  teamWork: {
    title: "Minhas tarefas",
    mineEmpty: "Você não tem tarefas agora.",
    teamsTitle: "Minhas equipes",
    teamsEmpty: "Você ainda não está em uma equipe.",
    teamLink: "Missões e tarefas",
    missionsTitle: "Missões",
    missionsEmpty: "Nenhuma missão ainda.",
    tasksEmpty: "Nenhuma tarefa nesta missão.",
    unassignedTitle: "Para redistribuir",
    unassignedHint: "Abra \"Ajustar tarefa\" na missão e escolha quem assume.",
    newMission: "Criar missão",
    createMission: "Salvar missão",
    editMission: "Editar ou encerrar a missão",
    saveMission: "Salvar alterações",
    completeMission: "Concluir missão",
    cancelMission: "Cancelar missão",
    newTask: "Nova tarefa",
    createTask: "Criar tarefa",
    adjustTitle: "Ajustar tarefa",
    titleLabel: "Título (3 a 120 letras)",
    descriptionLabel: "Descrição (opcional)",
    noPersonalData: "Não inclua dados pessoais no título nem na descrição.",
    dueLabel: "Prazo",
    ownerLabel: "Responsável pela missão",
    keepOwner: "Manter o responsável atual",
    assigneeLabel: "Quem fica responsável",
    choose: "Escolha",
    reassign: "Reatribuir",
    changeDue: "Mudar prazo",
    cancelTask: "Cancelar tarefa",
    approve: "Aprovar",
    giveBack: "Devolver",
    start: "Iniciar",
    deliver: "Entregar",
    refuseTitle: "Não vou poder fazer",
    reasonLabel: "Motivo",
    refuse: "Recusar tarefa",
    dueOn: "Prazo: {date}",
    owner: "Responsável: {name}",
    noOne: "Sem responsável",
    unnamed: "Nome indisponível",
    lateForMission: "O prazo desta tarefa passa o prazo da missão.",
    boardLink: "Ver o quadro",
    boardTitle: "Quadro da missão",
    onlyMine: "Só as minhas",
    showAll: "Todas as tarefas",
    columnEmpty: "Nada aqui.",
    backToTeam: "Voltar à equipe",
    reasons: {
      no_time: "Sem tempo no prazo",
      not_my_skill: "Não é minha habilidade",
      conflict: "Conflito com outra tarefa",
      other: "Outro (combino com quem distribuiu)",
    },
    status: {
      todo: "A fazer",
      doing: "Fazendo",
      delivered: "Entregue",
      approved: "Aprovada",
      cancelled: "Cancelada",
    },
    missionStatus: {
      open: "Em andamento",
      completed: "Concluída",
      cancelled: "Cancelada",
    },
    done: {
      create_mission: "Missão criada.",
      update_mission: "Missão atualizada.",
      complete_mission: "Missão concluída.",
      cancel_mission: "Missão cancelada.",
      create_task: "Tarefa criada.",
      reassign: "Tarefa reatribuída.",
      due: "Prazo atualizado.",
      refuse: "Tarefa devolvida para quem distribuiu.",
      start: "Tarefa iniciada.",
      deliver: "Tarefa entregue para aprovação.",
      approve: "Tarefa aprovada.",
      return: "Tarefa devolvida para ajustes.",
      cancel: "Tarefa cancelada.",
    },
    errors: {
      invalid: "Não deu para fazer: confira os dados e se a tarefa ou a missão ainda está nesse estado. Missão com tarefas em aberto não se conclui.",
      forbidden: "Você não pode fazer isso nesta equipe.",
      failed: "Não deu certo agora. Tente de novo.",
    },
  },
  teams: {
    menuLink: "t", title: "t", intro: "t", createTitle: "t", parentLabel: "t", nameLabel: "t", createButton: "t", listTitle: "t", empty: "t", parentsEmpty: "t", openLink: "t", inUnit: "t",
    detail: { membersTitle: "t", membersEmpty: "t", leadLabel: "t", makeLead: "t", removeLead: "t", removeButton: "t", unnamed: "t", archiveTitle: "t", archiveHint: "t", archiveButton: "t", vacancies: "t", full: "t", addHint: "t", addLink: "t", backLink: "t" },
    select: { legend: "t", teamLabel: "t", chooseTeam: "t", addButton: "t", pickLabel: "t", noTeams: "t", createLink: "t" },
    done: { created: "t", leadSet: "t", leadRemoved: "t", removed: "t", notInTeam: "t", archived: "t", added: "t", refused: "t" },
    errors: { invalid: "t", forbidden: "t", not_member: "t", failed: "t" },
  },
  coordination: {
    homeLink: "t",
    title: "t",
    intro: "t",
    backLink: "t",
    homeBackLink: "t",
    allowlist: {
      menuLink: "t",
      title: "t",
      intro: "t",
      privacyNote: "t",
      fileLabel: "t",
      fileHint: "t",
      sourceLabel: "t",
      sources: { academy: "t", form: "t", manual: "t" },
      submitButton: "t",
      sending: "t",
      doneTitle: "t",
      received: "t",
      promoted: "t",
      invalidLines: "t",
      invalidLinesMore: "t",
      invalidLinesTotal: "t",
      errors: {
        no_file: "t",
        wrong_type: "t",
        too_large: "t",
        too_many: "t",
        empty: "t",
        invalid_source: "t",
        forbidden: "t",
        failed: "t",
      },
      addEmail: {
        title: "t",
        label: "t",
        hint: "t",
        button: "t",
        adding: "t",
        added: "t",
        already: "t",
        errors: { invalid_email: "t", forbidden: "t", rate_limited: "t", failed: "t" },
      },
    },
    waitlist: {
      menuLink: "t",
      title: "t",
      intro: "t",
      empty: "t",
      since: "t",
      place: "t",
      approveButton: "t",
      blockButton: "t",
      confirmApprove: "t",
      confirmBlock: "t",
      confirmApproveButton: "t",
      confirmBlockButton: "t",
      cancelButton: "t",
      unknownName: "t", incompleteProfile: "t",
      unknownNameNote: "t",
      nextPage: "t",
      firstPage: "t",
      done: { liberado: "t", bloqueado: "t", indisponivel: "t", erro: "t" },
    },
    memberBlock: {
      menuLink: "t",
      title: "t",
      intro: "t",
      emailLabel: "t",
      actionLabel: "t",
      actions: { block: "t", unblock: "t" },
      reasonLabel: "t",
      reasonNone: "t",
      reasons: { impersonation: "t", conduct: "t", other: "t" },
      continueButton: "t",
      confirm: { block: "t", unblock: "t" },
      confirmReason: "t",
      confirmButton: { block: "t", unblock: "t" },
      cancelButton: "t",
      done: { block: "t", unblock: "t" },
      errors: { invalid_email: "t", invalid_action: "t", invalid_reason: "t", forbidden: "t", rate_limited: "t", failed: "t" },
    },
    roles: {
      menuLink: "t",
      title: "t",
      intro: "t",
      grantTitle: "t",
      emailLabel: "t",
      roleLabel: "t",
      unitLabel: "t",
      grantButton: "t",
      noUnits: "t",
      done: "t",
      activeTitle: "t",
      empty: "t",
      columnPerson: "t",
      columnRole: "t",
      columnUnit: "t",
      columnDate: "t",
      noName: "t",
      revokeButton: "t",
      revokedNotice: "t",
      errors: { invalid_email: "t", invalid_role: "t", invalid_unit: "t", forbidden: "t", rate_limited: "t", failed: "t" },
    },
  },
  houses: [
    { id: "a", name: "A", color: { light: "#c0392b", dark: "#f0786b" }, description: "d", activities: ["x"], firstSteps: { text: "t", videoUrls: ["https://v.example/1"] } },
    { id: "b", name: "B", color: { light: "#2563c9", dark: "#7aa8f5" }, description: "d", activities: ["y"], firstSteps: { text: "t" } },
  ],
};

function fieldsOf(raw: unknown): string[] {
  try {
    parseInstanceConfig(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(InstanceConfigError);
    return (error as InstanceConfigError).fields;
  }
  throw new Error("esperava InstanceConfigError");
}

describe("parseInstanceConfig", () => {
  it("piso de privacidade do perfil médio (#240): no mínimo 10 membros e cache de no mínimo 10 minutos; o exemplo valido tem o piso", () => {
    const hs = valid.houseSelection;
    expect(fieldsOf({ ...valid, houseSelection: { ...hs, minAverageMembers: 9 } })).toEqual(["houseSelection.minAverageMembers"]);
    expect(fieldsOf({ ...valid, houseSelection: { ...hs, minAverageMembers: 1 } })).toEqual(["houseSelection.minAverageMembers"]);
    expect(fieldsOf({ ...valid, houseSelection: { ...hs, averageCacheSeconds: 599 } })).toEqual(["houseSelection.averageCacheSeconds"]);
    expect(() => parseInstanceConfig({ ...valid, houseSelection: { ...hs, minAverageMembers: 10, averageCacheSeconds: 600 } })).not.toThrow();
  });

  it("aceita uma configuração válida e preenche os vídeos ausentes", () => {
    const config = parseInstanceConfig(valid);
    expect(config.houses[1]?.firstSteps.videoUrls).toEqual([]);
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("config/instance.ts é válida e tem rótulo para todo papel genérico", () => {
    for (const key of roleKeys) expect(instance.roleLabels[key]).toMatch(/\S/);
    expect(instance.houses.length).toBeGreaterThan(0);
  });

  it("falha citando os campos inválidos, sem expor os valores", () => {
    const raw = {
      ...valid,
      name: "  ",
      colors: { primary: "VALOR-SECRETO", secondary: "#fff" },
      roleLabels: { ...valid.roleLabels, manager: undefined },
    };
    let message = "";
    try {
      parseInstanceConfig(raw);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(fieldsOf(raw)).toEqual(["name", "colors.primary", "colors.secondary", "roleLabels.manager"]);
    expect(message).toContain("colors.primary");
    expect(message).not.toContain("VALOR-SECRETO");
  });

  it("recusa campo desconhecido, papel fora da lista e lista de casas vazia", () => {
    expect(fieldsOf({ ...valid, extra: 1 })).toEqual(["(raiz)"]);
    expect(fieldsOf({ ...valid, roleLabels: { ...valid.roleLabels, student: "x" } })).toEqual(["roleLabels"]);
    expect(fieldsOf({ ...valid, houses: [] })).toEqual(["houses"]);
    expect(fieldsOf({ ...valid, waitlist: { title: "Espera", message: " ", signOutButton: "Sair" } })).toEqual(["waitlist.message"]);
  });

  it("recusa id de casa repetido, id fora do padrão e vídeo sem https", () => {
    const [a, b] = valid.houses;
    expect(fieldsOf({ ...valid, houses: [a, { ...b, id: "a" }] })).toEqual(["houses.1.id"]);
    expect(fieldsOf({ ...valid, houses: [{ ...a, id: "Casa A" }] })).toEqual(["houses.0.id"]);
    expect(fieldsOf({ ...valid, houses: [{ ...a, id: "a".repeat(64) }] })).toEqual(["houses.0.id"]);
  });

  it("escolha da casa (#76): atividades obrigatórias e únicas; progresso com {current} e {total}", () => {
    const [a, b] = valid.houses;
    expect(fieldsOf({ ...valid, houses: [{ ...a, activities: [] }, b] })).toEqual(["houses.0.activities"]);
    expect(fieldsOf({ ...valid, houses: [a, { ...b, activities: ["x"] }] })).toEqual(["houses.1.activities.0"]);
    expect(fieldsOf({ ...valid, houseSelection: { ...valid.houseSelection, progress: "{current}" } })).toEqual([
      "houseSelection.progress",
    ]);
    expect(
      fieldsOf({ ...valid, houses: [{ ...a, firstSteps: { text: "t", videoUrls: ["http://v.example/1"] } }] }),
    ).toEqual(["houses.0.firstSteps.videoUrls.0"]);
  });
});
