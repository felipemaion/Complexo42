// O nome no menu da coordenação é o título da tela que ele abre (levantamento de UX de 2026-12-16).
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

const { coordination: c, questionnaireCoordination: q, skills } = instance;

/** [nome no menu, título da tela], na ordem dos comandos de `scope-screen.tsx`. */
const screens: [string, string, string][] = [
  ["waitlist", c.waitlist.menuLink, c.waitlist.title],
  ["memberBlock", c.memberBlock.menuLink, c.memberBlock.title],
  ["messageReports", instance.messages.review.menuLink, instance.messages.review.title],
  ["roles", c.roles.menuLink, c.roles.title],
  ["states", c.states.menuLink, c.states.title],
  ["regions", c.regions.menuLink, c.regions.title],
  ["regions (nacional)", c.regions.menuLinkNational, c.regions.title],
  ["allowlist", c.allowlist.menuLink, c.allowlist.title],
  ["news", instance.news.admin.menuLink, instance.news.admin.title],
  ["peopleSearch", skills.search.menuLink, skills.search.title],
  ["houseMembers", c.houseMembers.menuLink, c.houseMembers.title],
  ["memberMap", instance.memberMap.menuLink, instance.memberMap.title],
  ["teams", instance.teams.menuLink, instance.teams.title],
  ["badges", instance.badgesAdmin.menuLink, instance.badgesAdmin.title],
  ["missions", c.missions.menuLink, c.missions.title],
  ["activities", instance.activities.menuLink, instance.activities.title],
  ["results", q.linkResults, q.results.title],
  ["queue", q.linkQueue, q.queue.title],
  ["delegations", q.linkDelegations, q.delegations.title],
  ["window", instance.cycles.menuLink, instance.cycles.title],
  ["academy", instance.academy.queue.menuLink, instance.academy.queue.title],
  ["skillsQueue", skills.queue.menuLink, skills.queue.title],
  ["skillsCatalog", skills.catalog.menuLink, skills.catalog.title],
  ["nationalSeries", instance.series.national.menuLink, instance.series.national.title],
];

describe("menu da coordenação", () => {
  it.each(screens)("%s: o menu usa o título da tela", (_, menu, title) => {
    expect(menu).toBe(title);
  });
});
