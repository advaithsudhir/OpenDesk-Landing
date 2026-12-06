import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/privacy", "/login"], disallow: ["/app", "/auth", "/api", "/reset-password"] }],
    sitemap: "https://getopendesk.com/sitemap.xml",
    host: "https://getopendesk.com",
  };
}
