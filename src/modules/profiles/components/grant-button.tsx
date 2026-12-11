"use client";
// "Liberar" de um pedido de contato (#534): desabilitado enquanto nenhum tipo estiver marcado no formulário, com a dica ao
// lado. Melhoria progressiva: sem JavaScript, ou antes de hidratar, o botão fica habilitado e o servidor responde
// "marque ao menos um contato" (a regra é do banco, `contact_kinds_required`).
import { useEffect, useId, useRef, useState } from "react";
import { buttonClass } from "@/modules/ui";

export function GrantButton({ label, hint }: { label: string; hint: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const [empty, setEmpty] = useState(false);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const update = () => setEmpty(!form.querySelector('input[name="tipo"]:checked'));
    update();
    form.addEventListener("change", update);
    return () => form.removeEventListener("change", update);
  }, []);
  return (
    <div className="flex flex-col gap-1">
      <button
        ref={ref}
        type="submit"
        name="decisao"
        value="liberar"
        disabled={empty}
        aria-describedby={empty ? hintId : undefined}
        className={`${buttonClass("primary", "lg")} disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {label}
      </button>
      {empty && (
        <p id={hintId} className="text-base text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
