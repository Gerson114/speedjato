import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const texto = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-texto" });

export const metadata: Metadata = {
  title: "SpeedJato | Agende sua lavagem",
  description: "Cadastre seu veículo e escolha o melhor horário para sua lavagem.",
  appleWebApp: { capable: true, title: "SpeedJato", statusBarStyle: "black-translucent" },
  icons: { apple: "/icone-192.png" },
};

export const viewport: Viewport = { themeColor: "#121314", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={texto.variable}>
      <body>{children}</body>
    </html>
  );
}
