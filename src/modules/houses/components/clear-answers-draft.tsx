"use client";
// Na tela de entrar: quem saiu da conta não deixa respostas na aba (#797).
import { useEffect } from "react";
import { clearDraft } from "./answers-draft";

export function ClearAnswersDraft() {
  useEffect(() => clearDraft(), []);
  return null;
}
