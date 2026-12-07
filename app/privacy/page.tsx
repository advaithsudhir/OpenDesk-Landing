import type { Metadata } from "next";
import { SitePage } from "../site/SiteChrome";
import styles from "../site/site.module.css";

export const metadata: Metadata = {
  title: "Privacy — OpenDesk",
  description: "What OpenDesk collects, what it never stores, who processes data, and how labs can ask for deletion.",
  alternates: { canonical: "/privacy" },
};

/** Shown as the contact for data requests. */
const CONTACT_EMAIL = "advaithsudhir@gmail.com";

const UPDATED = "7 December 2026";

export default function PrivacyPage() {
  return (
    <SitePage>
      <article className={styles.prose}>
        <p className={styles.eyebrow}>Privacy</p>
        <h1 className={styles.h1} style={{ fontSize: "clamp(34px, 5vw, 48px)" }}>
          How OpenDesk handles your lab&apos;s data
        </h1>
        <p className={styles.updated}>Last updated {UPDATED}.</p>
        <p>
          OpenDesk helps histopathology labs turn a pathologist&apos;s dictation into a written report. This page explains, in
          plain English, what we keep, what we never keep, and who helps us run the service.
        </p>

        <h2>What we collect</h2>
        <ul>
          <li>
            <strong>Report text</strong>: the sections of each report, earlier versions of them, and suggestions the doctor
            accepted or rejected.
          </li>
          <li>
            <strong>Biopsy numbers</strong>, which identify each case within the lab.
          </li>
          <li>
            <strong>User accounts</strong>: email addresses and names of the lab&apos;s staff, and their role.
          </li>
          <li>
            <strong>A record of each emailed report</strong>: when, by whom, to which address, and the text that was sent.
          </li>
          <li>
            <strong>Usage counts</strong> (how much speech and AI processing each case used), without any report text.
          </li>
          <li>
            <strong>Demo requests</strong> from this website: the name, lab, city, phone number, email and case volume you
            enter. They are emailed to our team and stored in our database, so we can contact your lab about the demo. We use them
            for nothing else, and delete them on request.
          </li>
        </ul>

        <h2>What we never collect or store</h2>
        <ul>
          <li>
            <strong>Audio.</strong> A recording is held in memory only while it is turned into text, then discarded. It is never
            saved to disk, a database or storage.
          </li>
          <li>
            <strong>Patient names or other patient details.</strong> OpenDesk has no place for them. Doctors are asked to say only
            the biopsy number.
          </li>
        </ul>

        <h2>Who processes data for us</h2>
        <ul>
          <li>
            <strong>AssemblyAI</strong> (United States) turns the dictation into text. We delete each transcript from AssemblyAI
            straight after we receive it, and we have opted out of AssemblyAI using our data to train its models.
          </li>
          <li>
            <strong>Deepgram</strong> (United States) is a backup used only if AssemblyAI is unavailable. We ask Deepgram not to
            keep the audio for improving its models.
          </li>
          <li>
            <strong>Anthropic</strong> (United States) provides the AI that sorts the dictation into report sections and suggests
            corrections. It receives the report text and the biopsy number only. Anthropic does not use this data to train its
            models.
          </li>
          <li>
            <strong>Supabase</strong> stores the lab&apos;s data in Mumbai, India.
          </li>
          <li>
            <strong>Vercel</strong> hosts the app; the servers that handle recordings run in Mumbai.
          </li>
          <li>
            <strong>Resend</strong> delivers approved reports by email to the address the lab chooses, and delivers demo requests
            to our team.
          </li>
        </ul>

        <h2>How we use a lab&apos;s data</h2>
        <p>
          Only to provide OpenDesk to that lab. A lab&apos;s approved reports, with the biopsy number removed, help the AI follow
          that lab&apos;s own wording. One lab&apos;s data is never shown to another lab or used for another lab. No report is sent
          anywhere until a doctor approves it.
        </p>

        <h2>Deleting data</h2>
        <p>
          A lab can ask us to delete its data, or a particular case, at any time. The request should come from the lab&apos;s
          admin. Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will confirm when it is done. Emails
          already delivered to the lab&apos;s own inbox are in the lab&apos;s control.
        </p>
      </article>
    </SitePage>
  );
}
