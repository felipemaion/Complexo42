import type { Metadata } from "next";
import { instance } from "@config/instance";
import { NotFoundScreen } from "@/modules/ui/components/not-found-screen";
import { HOME_PATH } from "@/server/auth/routes";

export const metadata: Metadata = { title: instance.notFoundPage.title };

// Endereço que não existe, em qualquer parte do site (#540): em português e no tema, com o caminho de volta ao início.
export default function NotFound() {
  const text = instance.notFoundPage;
  return <NotFoundScreen title={text.title} text={text.text} link={{ href: HOME_PATH, label: instance.errorPage.homeLink }} />;
}
