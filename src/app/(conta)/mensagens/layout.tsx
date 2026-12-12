import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { requireUserClient } from "@/server/auth/session";

// Mensagens desligadas em `config/` não têm tela. Quem pode ler e enviar é o banco que decide (R15).
export default async function MessagesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireUserClient();
  if (!instance.messages.enabled) notFound();
  return children;
}
