import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "SpeedJato | Agende sua lavagem",
    short_name: "SpeedJato",
    description: "Agende sua lavagem e acompanhe cada etapa.",
    lang: "pt-BR",
    dir: "ltr",
    // ?app=1 avisa a página que foi aberta pelo ícone instalado.
    start_url: "/?app=1",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a1222",
    theme_color: "#0a1222",
    categories: ["lifestyle", "utilities"],
    icons: [
      { src: "/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icone-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
