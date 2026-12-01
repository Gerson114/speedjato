import type { MetadataRoute } from "next";
import { origemDoSite } from "./origem";

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const origem = await origemDoSite();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/"] },
    sitemap: `${origem}/sitemap.xml`,
    host: origem,
  };
}
