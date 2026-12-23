import { describe, expect, it } from "vitest";
import { courseCanMark, courseLinkOk, coursesToDo, courseLinkState, courseWhen, openCourseInvites, parseCourseForm, splitCourses, type Course } from "./courses";

const hosts = { video: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"], online: ["meet.google.com"] } as const;
const options = { audiences: ["house", "unit"] as const, hosts, points: [0, 10, 20] };
const UNIT = "11111111-1111-4111-8111-111111111111";
const COURSE = "22222222-2222-4222-8222-222222222222";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const course = (over: Partial<Course> = {}): Course => ({
  id: COURSE, unitId: UNIT, unitName: "reg", house: "casa-a", title: "Gestão de crise", description: null, dueOn: "2027-01-20",
  status: "open", format: "video", audience: "house", url: "https://youtu.be/abc", place: null, startsAt: null, endsAt: null,
  required: true, response: null, canEdit: false, points: 10, badgeName: null, pointsEditable: false, ...over,
});

describe("courseLinkOk: a mesma regra do banco", () => {
  it("aceita só https e host da lista do tipo", () => {
    expect(courseLinkOk("video", "https://youtu.be/abc", hosts)).toBe(true);
    expect(courseLinkOk("video", "https://www.youtube.com/watch?v=abc", hosts)).toBe(true);
    expect(courseLinkOk("online", "https://meet.google.com/abc-defg-hij", hosts)).toBe(true);
    expect(courseLinkOk("video", "http://youtu.be/abc", hosts)).toBe(false);
    expect(courseLinkOk("video", "https://meet.google.com/abc", hosts)).toBe(false);
    expect(courseLinkOk("online", "https://youtu.be/abc", hosts)).toBe(false);
  });

  it("barra host parecido, usuário no endereço, espaço e link longo", () => {
    expect(courseLinkOk("video", "https://youtube.com.golpe.example/v", hosts)).toBe(false);
    expect(courseLinkOk("video", "https://youtube.com@golpe.example/v", hosts)).toBe(false);
    expect(courseLinkOk("video", "https://youtu.be/a b", hosts)).toBe(false);
    expect(courseLinkOk("video", `https://youtu.be/${"a".repeat(300)}`, hosts)).toBe(false);
    expect(courseLinkOk("in_person", "https://youtu.be/abc", hosts)).toBe(false);
  });
});

describe("parseCourseForm", () => {
  const base = { acao: "course_create", alvo: `${UNIT}|casa-a`, titulo: "Gestão de crise", descricao: "", prazo: "2027-01-20", abertura: "unit" };

  it("vídeo: link, sem local nem horário", () => {
    expect(parseCourseForm(form({ ...base, tipo: "video", link: " https://youtu.be/abc ", local: "ignorado", dia: "2027-01-10", inicio: "19:00", fim: "21:00" }), options)).toEqual({
      action: "course_create",
      rpc: "create_course",
      args: {
        p_unit: UNIT, p_house: "casa-a", p_title: "Gestão de crise", p_description: "", p_due: "2027-01-20", p_format: "video",
        p_audience: "unit", p_url: "https://youtu.be/abc", p_place: null, p_starts: null, p_ends: null,
      },
    });
  });

  it("aula online: link do Meet e horário no fuso de Brasília", () => {
    const call = parseCourseForm(form({ ...base, tipo: "online", link: "https://meet.google.com/abc", dia: "2027-01-10", inicio: "19:00", fim: "21:30" }), options);
    expect(call?.args).toMatchObject({ p_format: "online", p_url: "https://meet.google.com/abc", p_place: null, p_starts: "2027-01-10T19:00:00-03:00", p_ends: "2027-01-10T21:30:00-03:00" });
  });

  it("presencial: local e horário, sem link", () => {
    const call = parseCourseForm(form({ ...base, tipo: "in_person", link: "https://youtu.be/x", local: " Auditório da sede ", dia: "2027-01-10", inicio: "09:00", fim: "12:00" }), options);
    expect(call?.args).toMatchObject({ p_format: "in_person", p_url: null, p_place: "Auditório da sede", p_starts: "2027-01-10T09:00:00-03:00" });
  });

  it("editar leva o curso, sem alvo", () => {
    const call = parseCourseForm(form({ ...base, acao: "course_update", alvo: "", curso: COURSE, tipo: "video", link: "https://youtu.be/abc" }), options);
    expect(call?.rpc).toBe("update_course");
    expect(call?.args).toMatchObject({ p_activity: COURSE, p_format: "video" });
    expect(call?.args).not.toHaveProperty("p_unit");
  });

  it("pontos (#32) e medalha (#71): só o que veio no formulário; a medalha se escolhe ao criar", () => {
    const video = { ...base, tipo: "video", link: "https://youtu.be/abc" };
    expect(parseCourseForm(form({ ...video, pontos: "20", medalha: COURSE }), options)?.args).toMatchObject({ p_points: 20, p_badge: COURSE });
    const without = parseCourseForm(form({ ...video, medalha: "" }), options)?.args;
    expect(without).not.toHaveProperty("p_points");
    expect(without).not.toHaveProperty("p_badge");
    const edit = parseCourseForm(form({ ...video, acao: "course_update", curso: COURSE, pontos: "0", medalha: COURSE }), options)?.args;
    expect(edit).toMatchObject({ p_points: 0 });
    expect(edit).not.toHaveProperty("p_badge");
  });

  it("recusa o que o banco recusaria", () => {
    const bad = [
      { ...base, tipo: "video", link: "https://golpe.example/v" },
      { ...base, tipo: "video", link: "" },
      { ...base, tipo: "online", link: "https://meet.google.com/abc", dia: "2027-01-10", inicio: "21:00", fim: "19:00" },
      { ...base, tipo: "online", link: "https://meet.google.com/abc", dia: "", inicio: "19:00", fim: "21:00" },
      { ...base, tipo: "in_person", local: "ab", dia: "2027-01-10", inicio: "09:00", fim: "10:00" },
      { ...base, tipo: "video", link: "https://youtu.be/abc", abertura: "state" },
      { ...base, tipo: "webinar", link: "https://youtu.be/abc" },
      { ...base, tipo: "video", link: "https://youtu.be/abc", pontos: "7" },
      { ...base, tipo: "video", link: "https://youtu.be/abc", medalha: "x" },
      { ...base, tipo: "video", link: "https://youtu.be/abc", alvo: `${UNIT}|` },
      { ...base, tipo: "video", link: "https://youtu.be/abc", titulo: "ab" },
      { ...base, acao: "course_update", curso: "x", tipo: "video", link: "https://youtu.be/abc" },
    ];
    for (const fields of bad) expect(parseCourseForm(form(fields), options), JSON.stringify(fields)).toBeNull();
  });
});

describe("splitCourses", () => {
  it("separa os obrigatórios (da casa) dos optativos (de outras casas)", () => {
    const own = course({ id: "a" });
    const other = course({ id: "b", required: false, house: "casa-b" });
    expect(splitCourses([other, own])).toEqual({ required: [own], optional: [other] });
  });
});

describe("openCourseInvites: o que vai para Novidades (#746)", () => {
  const now = new Date("2027-01-10T20:00:00-03:00");
  const open = (over: Partial<Course> = {}) => course({ required: false, house: "casa-b", audience: "unit", ...over });

  it("leva o curso aberto de outra casa, sem o link", () => {
    const place = "Auditório da sede";
    const times = { startsAt: "2027-01-20T22:00:00+00:00", endsAt: "2027-01-21T00:00:00+00:00" };
    expect(openCourseInvites([open({ format: "in_person", url: null, place, ...times })], now)).toEqual([
      { id: COURSE, title: "Gestão de crise", house: "casa-b", format: "in_person", dueOn: "2027-01-20", place, points: 10, badgeName: null, ...times },
    ]);
    expect(openCourseInvites([open({ format: "online", url: "https://meet.google.com/abc", ...times })], now)[0]).not.toHaveProperty("url");
  });

  it.each<[string, Partial<Course>]>([
    ["da própria casa", { required: true }],
    ["de quem edita", { canEdit: true }],
    ["já começado ou feito", { response: "delivered" }],
    ["encerrado", { status: "closed" }],
    ["cancelado", { status: "cancelled" }],
    ["em vídeo com o prazo vencido", { dueOn: "2027-01-09" }],
    ["que já terminou", { format: "online", startsAt: "2027-01-10T20:00:00+00:00", endsAt: "2027-01-10T22:00:00+00:00" }],
  ])("não leva o curso %s", (_, over) => expect(openCourseInvites([open(over)], now)).toEqual([]));

  it("o prazo vale até o fim do dia em Brasília", () =>
    expect(openCourseInvites([open({ dueOn: "2027-01-10" })], new Date("2027-01-10T23:30:00-03:00"))).toHaveLength(1));

  it("o que acontece antes vem primeiro; no vídeo vale o prazo", () => {
    const later = open({ id: "b", dueOn: "2027-01-15" });
    const soon = open({ id: "a", dueOn: "2027-01-30", format: "online", startsAt: "2027-01-12T22:00:00+00:00", endsAt: "2027-01-12T23:00:00+00:00" });
    expect(openCourseInvites([later, soon], now).map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("no mesmo dia, desempata pelo horário; o vídeo, sem horário, fica por último", () => {
    const at = (id: string, startsAt: string) => open({ id, format: "online", startsAt, endsAt: "2027-01-13T01:00:00+00:00" });
    const video = open({ id: "video", dueOn: "2027-01-12" });
    const list = [video, at("noite", "2027-01-12T22:00:00+00:00"), at("manha", "2027-01-12T12:00:00+00:00")];
    expect(openCourseInvites(list, now).map((c) => c.id)).toEqual(["manha", "noite", "video"]);
  });
});

describe("courseLinkState e courseWhen", () => {
  const now = new Date("2027-01-10T20:00:00-03:00");

  it("com link, abre; sem link na aula online, diz quando aparece ou que acabou", () => {
    expect(courseLinkState(course(), now)).toBe("open");
    const online = course({ format: "online", url: null, startsAt: "2027-01-11T22:00:00Z", endsAt: "2027-01-12T00:00:00Z" });
    expect(courseLinkState(online, now)).toBe("soon");
    expect(courseLinkState({ ...online, startsAt: "2027-01-09T22:00:00Z", endsAt: "2027-01-10T00:00:00Z" }, now)).toBe("ended");
    expect(courseLinkState(course({ format: "in_person", url: null, place: "Sala" }), now)).toBe("none");
  });

  it("mostra dia e horário em Brasília", () => {
    expect(courseWhen("2027-01-10T22:00:00Z", "2027-01-11T00:30:00Z")).toEqual({ date: "10/01/2027", start: "19:00", end: "21:30" });
  });
});

describe("courseCanMark", () => {
  const now = new Date("2027-01-10T20:00:00-03:00");

  it("vídeo: a qualquer hora, enquanto está aberto e a pessoa não entregou", () => {
    expect(courseCanMark(course(), now)).toBe(true);
    expect(courseCanMark(course({ response: "doing" }), now)).toBe(true);
    expect(courseCanMark(course({ response: "delivered" }), now)).toBe(false);
    expect(courseCanMark(course({ status: "closed" }), now)).toBe(false);
  });

  it("aula online e presencial: só depois do início", () => {
    const later = course({ format: "online", url: null, startsAt: "2027-01-11T22:00:00Z", endsAt: "2027-01-12T00:00:00Z" });
    expect(courseCanMark(later, now)).toBe(false);
    expect(courseCanMark({ ...later, startsAt: "2027-01-10T22:30:00Z" }, now)).toBe(true);
  });
});

describe("coursesToDo", () => {
  it("conta só os obrigatórios abertos que a pessoa ainda não entregou", () => {
    expect(
      coursesToDo([
        course({ id: "a" }),
        course({ id: "b", response: "doing" }),
        course({ id: "c", response: "delivered" }),
        course({ id: "d", required: false }),
        course({ id: "e", status: "closed" }),
      ]),
    ).toBe(2);
  });
});
