import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SpeedJato",
    short_name: "SpeedJato",
    description: "Agende sua lavagem e acompanhe cada etapa.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a1222",
    theme_color: "#0a1222",
    icons: [
      { src: "/icone-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icone-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
