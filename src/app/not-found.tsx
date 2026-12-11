import type { Metadata } from "next";
import { instance } from "@config/instance";
import { AppLogo } from "@/modules/houses/components/house-shield";
import { NotFoundScreen } from "@/modules/ui/components/not-found-screen";
import { HOME_PATH } from "@/server/auth/routes";

export const metadata: Metadata = { title: instance.notFoundPage.title };

// Endereço que não existe, em qualquer parte do site (#540): em português e no tema, com o caminho de volta ao início.
export default function NotFound() {
  const text = instance.notFoundPage;
  // Fora da moldura logada não há cabeçalho: o logo e o nome dizem em que site a pessoa está.
  const brand = (
    <div className="flex items-center gap-3">
      <AppLogo name={instance.name} size={48} />
      <span aria-hidden="true" className="font-display text-lg">
        {instance.shortName}
      </span>
    </div>
  );
  return <NotFoundScreen title={text.title} text={text.text} link={{ href: HOME_PATH, label: instance.errorPage.homeLink }} brand={brand} />;
}
