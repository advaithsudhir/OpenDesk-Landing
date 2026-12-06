// "Book a demo" requests from the website: checking the form, a simple
// spam guard, and the email to the OpenDesk team. Pure apart from the
// in-memory rate limit (per server instance: a basic guard, not a wall).

export const DEMO_REQUEST_TO = "advaithsudhir@gmail.com";

export const CASE_VOLUMES = ["Under 300", "300–600", "600–1,500", "1,500–3,000", "Over 3,000"] as const;

export type DemoRequest = {
  name: string;
  lab: string;
  city: string;
  phone: string;
  email: string;
  cases: string;
};

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

export type Checked =
  | { ok: true; request: DemoRequest }
  | { ok: false; error: string }
  /** Looks like a bot: answer "thanks" but send nothing. */
  | { ok: false; spam: true };

/** Minimum seconds between showing the form and sending it (bots are instant). */
export const MIN_FILL_SECONDS = 3;

export function checkDemoRequest(body: Record<string, unknown>, now = Date.now()): Checked {
  // Honeypot: a field people never see.
  if (clean(body.website, 200)) return { ok: false, spam: true };
  const started = Number(body.started);
  if (Number.isFinite(started) && started > 0 && now - started < MIN_FILL_SECONDS * 1000) return { ok: false, spam: true };

  const request: DemoRequest = {
    name: clean(body.name, 100),
    lab: clean(body.lab, 150),
    city: clean(body.city, 80),
    phone: clean(body.phone, 30),
    email: clean(body.email, 200),
    cases: clean(body.cases, 40),
  };
  if (!request.name || !request.lab || !request.city || !request.phone || !request.email || !request.cases) {
    return { ok: false, error: "Please fill in every field." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(request.email)) return { ok: false, error: "Please check the email address." };
  if (!/^[+\d][\d\s()-]{6,}$/.test(request.phone)) return { ok: false, error: "Please check the phone number." };
  if (!(CASE_VOLUMES as readonly string[]).includes(request.cases)) return { ok: false, error: "Please choose cases per month." };
  return { ok: true, request };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function demoRequestEmail(r: DemoRequest): { subject: string; text: string; html: string } {
  const rows: [string, string][] = [
    ["Name", r.name],
    ["Lab", r.lab],
    ["City", r.city],
    ["Phone", r.phone],
    ["Email", r.email],
    ["Cases per month", r.cases],
  ];
  return {
    subject: `Demo request: ${r.lab}, ${r.city}`,
    text: ["New demo request from getopendesk.com", "", ...rows.map(([k, v]) => `${k}: ${v}`)].join("\n"),
    html:
      `<p style="font-family: Arial, sans-serif; font-size: 15px;">New demo request from getopendesk.com</p>` +
      `<table style="font-family: Arial, sans-serif; font-size: 15px; border-collapse: collapse;">` +
      rows.map(([k, v]) => `<tr><td style="padding: 4px 16px 4px 0; color: #555;">${esc(k)}</td><td style="padding: 4px 0;"><strong>${esc(v)}</strong></td></tr>`).join("") +
      `</table>`,
  };
}

/** At most `limit` requests per key per window. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit = 5, private windowMs = 60 * 60 * 1000) {}
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) this.hits.clear(); // keep memory bounded
    return true;
  }
}
