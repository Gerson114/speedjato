import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { origemDoSite } from "./origem";
import "./globals.css";

const texto = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-texto" });

const titulo = "SpeedJato | Agende sua lavagem online";
const descricao =
  "Agende a lavagem do seu carro online no SpeedJato. Escolha o serviço e o horário, cadastre seu veículo e acompanhe cada etapa pelo celular.";

// Telas de abertura do app no iPhone. Sem elas o iOS mostra o ícone num
// fundo branco enquanto o app carrega. (largura, altura em pontos, escala)
const telasIphone: [number, number, number][] = [
  [440, 956, 3], [430, 932, 3], [428, 926, 3], [414, 896, 3], [414, 896, 2], [414, 736, 3],
  [402, 874, 3], [393, 852, 3], [390, 844, 3], [375, 812, 3], [375, 667, 2], [320, 568, 2],
];
const aberturas = telasIphone.map(([w, h, r]) => ({
  url: `/splash/abertura-${w * r}x${h * r}.png`,
  media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)`,
}));

export async function generateMetadata(): Promise<Metadata> {
  const origem = await origemDoSite();
  return {
    metadataBase: new URL(origem),
    title: { default: titulo, template: "%s | SpeedJato" },
    description: descricao,
    applicationName: "SpeedJato",
    keywords: ["lava-jato", "lavagem de carro", "agendar lavagem", "lavagem automotiva", "SpeedJato", "estética automotiva"],
    category: "automotive",
    alternates: { canonical: "/" },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
    },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: "SpeedJato",
      url: "/",
      title: titulo,
      description: descricao,
      images: [{ url: "/og-speedjato.png", width: 1200, height: 630, alt: "SpeedJato" }],
    },
    twitter: {
      card: "summary_large_image",
      title: titulo,
      description: descricao,
      images: ["/og-speedjato.png"],
    },
    icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
    appleWebApp: { capable: true, title: "SpeedJato", statusBarStyle: "black-translucent", startupImage: aberturas },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#0a1222",
  colorScheme: "light",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const origem = await origemDoSite();
  // Dados estruturados para o Google entender que é um lava-jato com agendamento online.
  const dados = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${origem}/#site`, url: `${origem}/`, name: "SpeedJato", inLanguage: "pt-BR" },
      {
        "@type": "AutoWash",
        "@id": `${origem}/#empresa`,
        name: "SpeedJato",
        url: `${origem}/`,
        logo: `${origem}/icone-512.png`,
        image: `${origem}/og-speedjato.png`,
        description: descricao,
      },
    ],
  };
  return (
    // Fundo escuro até o CSS carregar: o app não pisca branco ao abrir.
    <html lang="pt-BR" className={texto.variable} style={{ backgroundColor: "#0a1222" }}>
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dados).replace(/</g, "\\u003c") }} />
        {children}
      </body>
    </html>
  );
}
