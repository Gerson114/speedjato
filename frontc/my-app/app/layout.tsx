import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

const display = Archivo({ subsets: ["latin"], weight: ["800"], style: ["italic", "normal"], variable: "--font-display" });

export const metadata: Metadata = {
  title: "SpeedJato | Agende sua lavagem",
  description: "Cadastre seu veículo e escolha o melhor horário para sua lavagem.",
};

export const viewport: Viewport = { themeColor: "#0a1222", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={display.variable}>
      <body>{children}</body>
    </html>
  );
}
