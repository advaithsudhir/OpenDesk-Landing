import { headers } from "next/headers";

/**
 * The address this request came in on, e.g. https://opendesk-git-histo-v1-team.vercel.app
 * or http://localhost:3000. Never hardcoded, so email links (magic links)
 * bring the user back to the same site: production, a preview or local.
 */
export async function currentSiteUrl(): Promise<string> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim();
  if (!host) throw new Error("Can't tell which site address this request came in on.");
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0].trim() || (local ? "http" : "https");
  return `${proto}://${host}`;
}

/** Only same-site paths ("/app/…"), never another site ("//evil.com", "https://…"). */
export function safeNextPath(next: string | null | undefined, fallback = "/app"): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;
}
