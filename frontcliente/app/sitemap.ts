import type { MetadataRoute } from "next";
import { origemDoSite } from "./origem";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origem = await origemDoSite();
  return [{ url: `${origem}/`, changeFrequency: "weekly", priority: 1 }];
}
