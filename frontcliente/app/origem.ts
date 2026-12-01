import { headers } from "next/headers";

// Endereço público do site, usado nas tags de SEO, no robots.txt e no sitemap.
// Vem de APP_ORIGIN; sem ele, usa o host da própria requisição.
export async function origemDoSite() {
  const configurada = process.env.APP_ORIGIN?.trim();
  if (configurada) return configurada.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const protocolo = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${protocolo}://${host}`;
}
