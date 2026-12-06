import Link from "next/link";
import FontLinks from "../FontLinks";
import { paper, ink, stone, sage, fraunces, publicSans } from "../theme";

export const metadata = { title: "Privacy — OpenDesk" };

/** Shown as the contact for data requests. Leave empty to show the fallback wording. */
const CONTACT_EMAIL = "advaithsudhir@gmail.com";

const UPDATED = "6 December 2026";

const h2 = { ...fraunces, fontSize: 22, fontWeight: 400, margin: "32px 0 8px" } as const;
const p = { fontSize: 16, lineHeight: 1.6, margin: "0 0 12px" } as const;
const li = { fontSize: 16, lineHeight: 1.6, marginBottom: 6 } as const;

export default function PrivacyPage() {
  return (
    <>
      <FontLinks />
      <div style={{ minHeight: "100vh", background: paper, color: ink, fontFamily: publicSans }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "24px 32px" }}>
          <Link href="/" style={{ fontSize: 17, letterSpacing: "0.01em", color: ink, textDecoration: "none" }}>
            open<span style={{ color: sage }}>•</span>desk
          </Link>
          <Link href="/login" style={{ fontSize: 14, fontWeight: 600, color: ink }}>
            Log in
          </Link>
        </header>

        <main style={{ maxWidth: 680, margin: "0 auto", padding: "8px 24px 64px" }}>
          <h1 style={{ ...fraunces, fontSize: 36, fontWeight: 400, margin: "16px 0 8px" }}>Privacy</h1>
          <p style={{ ...p, color: stone }}>Last updated {UPDATED}.</p>
          <p style={p}>
            OpenDesk helps histopathology labs turn a pathologist&apos;s dictation into a written report. This page explains, in
            plain English, what we keep, what we never keep, and who helps us run the service.
          </p>

          <h2 style={h2}>What we collect</h2>
          <ul style={{ paddingLeft: 20 }}>
            <li style={li}>
              <strong>Report text</strong>: the sections of each report, earlier versions of them, and suggestions the doctor
              accepted or rejected.
            </li>
            <li style={li}>
              <strong>Biopsy numbers</strong>, which identify each case within the lab.
            </li>
            <li style={li}>
              <strong>User accounts</strong>: email addresses and names of the lab&apos;s staff, and their role.
            </li>
            <li style={li}>
              <strong>A record of each emailed report</strong>: when, by whom, to which address, and the text that was sent.
            </li>
            <li style={li}>
              <strong>Usage counts</strong> (how much speech and AI processing each case used), without any report text.
            </li>
          </ul>

          <h2 style={h2}>What we never collect or store</h2>
          <ul style={{ paddingLeft: 20 }}>
            <li style={li}>
              <strong>Audio.</strong> A recording is held in memory only while it is turned into text, then discarded. It is never
              saved to disk, a database or storage.
            </li>
            <li style={li}>
              <strong>Patient names or other patient details.</strong> OpenDesk has no place for them. Doctors are asked to say only
              the biopsy number.
            </li>
          </ul>

          <h2 style={h2}>Who processes data for us</h2>
          <ul style={{ paddingLeft: 20 }}>
            <li style={li}>
              <strong>AssemblyAI</strong> (United States) turns the dictation into text. We delete each transcript from AssemblyAI
              straight after we receive it, and we have opted out of AssemblyAI using our data to train its models.
            </li>
            <li style={li}>
              <strong>Deepgram</strong> (United States) is a backup used only if AssemblyAI is unavailable. We ask Deepgram not to
              keep the audio for improving its models.
            </li>
            <li style={li}>
              <strong>Anthropic</strong> (United States) provides the AI that sorts the dictation into report sections and suggests
              corrections. It receives the report text and the biopsy number only. Anthropic does not use this data to train its
              models.
            </li>
            <li style={li}>
              <strong>Supabase</strong> stores the lab&apos;s data in Mumbai, India.
            </li>
            <li style={li}>
              <strong>Vercel</strong> hosts the app; the servers that handle recordings run in Mumbai.
            </li>
            <li style={li}>
              <strong>Resend</strong> delivers approved reports by email to the address the lab chooses.
            </li>
          </ul>

          <h2 style={h2}>How we use a lab&apos;s data</h2>
          <p style={p}>
            Only to provide OpenDesk to that lab. A lab&apos;s approved reports, with the biopsy number removed, help the AI follow
            that lab&apos;s own wording. One lab&apos;s data is never shown to another lab or used for another lab. No report is sent
            anywhere until a doctor approves it.
          </p>

          <h2 style={h2}>Deleting data</h2>
          <p style={p}>
            A lab can ask us to delete its data, or a particular case, at any time. The request should come from the lab&apos;s
            admin.{" "}
            {CONTACT_EMAIL ? (
              <>
                Email <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: ink }}>{CONTACT_EMAIL}</a>
              </>
            ) : (
              "Contact the OpenDesk team member you work with"
            )}{" "}
            and we will confirm when it is done. Emails already delivered to the lab&apos;s own inbox are in the lab&apos;s control.
          </p>
        </main>
      </div>
    </>
  );
}
