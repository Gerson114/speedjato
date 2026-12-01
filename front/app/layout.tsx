import type { Metadata, Viewport } from "next";
import "./globals.css";

// Painel interno: não deve aparecer no Google.
export const metadata: Metadata = {
  title: { default: "SpeedJato | Administração", template: "%s | SpeedJato Admin" },
  description: "Painel do SpeedJato: agenda, serviços, estoque e funcionamento do lava-jato.",
  applicationName: "SpeedJato Admin",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false, noimageindex: true },
  },
  icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
  formatDetection: { telephone: false, email: false, address: false },
  referrer: "strict-origin-when-cross-origin",
};

export const viewport: Viewport = {
  themeColor: "#0a1222",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
