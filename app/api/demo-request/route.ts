// POST /api/demo-request — the website's "Book a demo" form.
// Emails the request to the OpenDesk team through Resend (from
// REPORT_FROM_EMAIL) and kept in demo_requests for the internal console.
// Spam guard: honeypot field, minimum fill time, and
// at most 5 requests an hour per address.

import { NextResponse } from "next/server";
import { Resend } from "resend";
import { checkDemoRequest, demoRequestEmail, DEMO_REQUEST_TO, RateLimiter } from "@/lib/site/demoRequest";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const limiter = new RateLimiter(5, 60 * 60 * 1000);

export async function POST(request: Request) {
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (!limiter.allow(ip)) {
    return NextResponse.json({ error: "Too many requests. Please try again later, or email us." }, { status: 429 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Please fill in the form." }, { status: 400 });

  const checked = checkDemoRequest(body);
  if (!checked.ok && "spam" in checked) return NextResponse.json({ ok: true }); // say thanks, send nothing
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.REPORT_FROM_EMAIL?.trim();
  if (!apiKey || !from) {
    console.error("demo-request: email isn't set up (RESEND_API_KEY / REPORT_FROM_EMAIL)");
    return NextResponse.json({ error: "Sorry, the form isn't working right now. Please email us instead." }, { status: 500 });
  }

  // Kept for the internal console (Demo requests), as well as emailed.
  // Service role: the website visitor isn't signed in.
  const r = checked.request;
  const { error: storeError } = await createAdminClient()
    .from("demo_requests")
    .insert({ name: r.name, lab_name: r.lab, city: r.city, phone: r.phone, email: r.email, cases_per_month: r.cases });
  if (storeError) console.error("demo-request: storing failed", { code: storeError.code });

  const email = demoRequestEmail(checked.request);
  const { error } = await new Resend(apiKey).emails.send({
    from,
    to: DEMO_REQUEST_TO,
    replyTo: checked.request.email,
    subject: email.subject,
    text: email.text,
    html: email.html,
  });
  if (error) {
    console.error("demo-request: Resend failed", { name: error.name });
    return NextResponse.json({ error: "Sorry, your request couldn't be sent. Please try again, or email us." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
