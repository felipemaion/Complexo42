"use client";
// Filtro do catálogo da coordenação (#406): esconde as habilidades que não batem com o termo (nome ou grupo, sem
// caixa e sem acento) e abre os grupos com resultado. Os grupos e os formulários vêm prontos do servidor; aqui só
// se mexe em `hidden` e `open`. O termo fica na aba (sessionStorage) para sobreviver ao recarregar depois de uma ação.
import { useEffect, useRef } from "react";
import { normalizeSkillText } from "../domain/skill-name";
import { fieldClass } from "@/modules/ui";

const STORAGE_KEY = "catalogo-habilidades-filtro";

export function CatalogFilter({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  function apply(query: string) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, query);
    } catch {
      // Sem armazenamento (aba privada): o filtro só não sobrevive ao recarregar.
    }
    const term = normalizeSkillText(query);
    for (const group of box.current?.querySelectorAll<HTMLDetailsElement>("details[data-catalog-group]") ?? []) {
      const groupHit = term !== "" && (group.dataset.search ?? "").includes(term);
      let any = false;
      for (const item of group.querySelectorAll<HTMLElement>("[data-catalog-search]")) {
        const hit = term === "" || groupHit || (item.dataset.catalogSearch ?? "").includes(term);
        item.hidden = !hit;
        any ||= hit;
      }
      group.hidden = !any && !groupHit;
      if (term !== "" && any) group.open = true;
    }
  }

  // Volta com o filtro de antes (depois de uma ação, a página recarrega).
  useEffect(() => {
    let saved = "";
    try {
      saved = window.sessionStorage.getItem(STORAGE_KEY) ?? "";
    } catch {
      // idem
    }
    if (saved !== "" && input.current) {
      input.current.value = saved;
      apply(saved);
    }
  }, []);

  return (
    <div ref={box} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-lg font-semibold">
        {label}
        <input ref={input} type="search" onInput={(event) => apply(event.currentTarget.value)} autoComplete="off" className={`${fieldClass()} font-normal`} />
      </label>
      {children}
    </div>
  );
}
