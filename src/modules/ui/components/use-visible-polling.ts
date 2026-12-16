"use client";
import { useEffect, useRef } from "react";
import { pollWhileVisible } from "../domain/visible-polling";

/** `run` pode mudar a cada renderização: o intervalo não recomeça por isso. Sem `run`, não consulta. */
export function useVisiblePolling(run: (() => Promise<void>) | undefined): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  const isOn = run !== undefined;
  useEffect(() => (isOn ? pollWhileVisible(async () => latest.current?.(), document) : undefined), [isOn]);
}
