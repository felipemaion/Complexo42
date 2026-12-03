import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { emailLinkType, emailTemplateKinds, isEmailTemplateKind, renderEmailTemplate, type EmailTemplateKind } from "./email-templates";
import { magicLinkParamsSchema } from "./flows";

const linkOf = (kind: EmailTemplateKind) => `{{ .SiteURL }}/auth/confirmar?token_hash={{ .TokenHash }}&amp;type=${emailLinkType[kind]}`;

describe("templates de e-mail do login (GoTrue)", () => {
  it("são os cinco do GoTrue: link de entrada, confirmação, recuperação, convite e troca de e-mail", () => {
    expect([...emailTemplateKinds]).toEqual(["magic-link", "confirmation", "recovery", "invite", "email-change"]);
    expect(isEmailTemplateKind("magic-link")).toBe(true);
    expect(isEmailTemplateKind("../segredo")).toBe(false);
    expect(isEmailTemplateKind(undefined)).toBe(false);
  });

  it("mantêm as variáveis do GoTrue intactas (o endereço do link aparece no botão e em texto) e levam o nome do app", () => {
    for (const kind of emailTemplateKinds) {
      const html = renderEmailTemplate(kind, instance);
      expect(html, kind).toMatch(/^<!doctype html>/i);
      expect(html, kind).toContain('lang="pt-BR"');
      expect(html, kind).toContain(instance.name);
      expect(html, kind).toContain(instance.emails.templates[kind].heading);
    }
    expect(renderEmailTemplate("email-change", instance)).toContain("{{ .NewEmail }}");
  });

  it("o link vai para /auth/confirmar com o token_hash e o tipo certo, no botão e no texto (#450)", () => {
    for (const kind of emailTemplateKinds) {
      const html = renderEmailTemplate(kind, instance);
      expect(html.split(linkOf(kind)).length - 1, `${kind}: botão e texto`).toBe(3);
      expect(magicLinkParamsSchema.shape.type.options, kind).toContain(emailLinkType[kind]);
    }
  });

  it("nenhum modelo, do app ou do Supabase local, usa o link pronto do GoTrue (#450)", () => {
    const local = readdirSync("supabase/templates").map((file) => readFileSync(`supabase/templates/${file}`, "utf8"));
    expect(local.length).toBeGreaterThanOrEqual(4);
    for (const html of [...emailTemplateKinds.map((kind) => renderEmailTemplate(kind, instance)), ...local]) {
      expect(html).not.toMatch(/ConfirmationURL|auth\/v1\/verify|\{\{\s*\.Token\s*\}\}/);
    }
  });

  it("o Supabase local manda, em cada fluxo, o mesmo link que o servidor (#450)", () => {
    const files = { "magic-link": "magic_link", recovery: "recovery", invite: "invite", "email-change": "email_change" } as const;
    for (const [kind, file] of Object.entries(files) as [keyof typeof files, string][]) {
      expect(readFileSync(`supabase/templates/${file}.html`, "utf8"), kind).toContain(`href="${linkOf(kind)}"`);
    }
    expect(linkOf("confirmation")).toBe(linkOf("magic-link"));
  });

  it("são HTML de e-mail simples: sem JavaScript, sem recurso externo, sem marca de terceiros", () => {
    for (const kind of emailTemplateKinds) {
      const html = renderEmailTemplate(kind, instance);
      expect(html, kind).not.toMatch(/<script|javascript:|\\son[a-z]+=|<iframe|<link|<img|@import|url\(/i);
      expect(html, kind).not.toMatch(/https?:\/\//i);
      expect(html, kind).not.toMatch(/supabase|gotrue|google|cloudflare/i);
    }
  });

  it("escapam o nome do app (a config não injeta HTML)", () => {
    const html = renderEmailTemplate("magic-link", { ...instance, name: '<b onclick="x">Nome & Cia</b>' });
    expect(html).toContain("&lt;b onclick=&quot;x&quot;&gt;Nome &amp; Cia&lt;/b&gt;");
    expect(html).not.toContain("<b onclick");
  });

  it("não levam dado pessoal nem segredo: só variáveis do GoTrue e texto fixo da config", () => {
    for (const kind of emailTemplateKinds) {
      const vars = [...renderEmailTemplate(kind, instance).matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((m) => m[1]);
      for (const v of vars) expect([".SiteURL", ".TokenHash", ".NewEmail"], `${kind}: ${v}`).toContain(v);
    }
  });
});
