import type { Metadata } from "next";
import Link from "next/link";
import CaseMockup from "./site/CaseMockup";
import DemoForm from "./site/DemoForm";
import { CheckIcon, DevicesIcon, LayersIcon, LearnIcon, MicIcon, TemplateIcon, UndoIcon } from "./site/Icons";
import { SitePage } from "./site/SiteChrome";
import styles from "./site/site.module.css";

export const metadata: Metadata = {
  title: "OpenDesk — Voice reporting for histopathology labs",
  description:
    "Pathologists dictate grossing and microscopy by voice. OpenDesk turns it into a structured histopathology report for the doctor to review, approve and send.",
  alternates: { canonical: "/" },
};

const STEPS = [
  {
    title: "Dictate at the grossing bench",
    text: "Speak naturally on a phone or computer: clinical details, specimen, gross description. Add microscopy and the diagnosis days later on the same case.",
  },
  {
    title: "AI places every word in the right section",
    text: "Your words go into Clinical details, Nature of specimen, Macroscopy, Microscopy and Diagnosis, whether or not you said the headings.",
  },
  {
    title: "Review suggestions with one tap",
    text: "Likely mishearings and measurements are underlined, never changed on their own. Accept or keep as said, and undo any change.",
  },
  {
    title: "Approve and email",
    text: "When every section is ready, the doctor approves and the report is emailed to your lab, formatted and in order.",
  },
];

const FEATURES = [
  {
    icon: <MicIcon />,
    title: "Dictate without saying headings",
    text: "OpenDesk recognises grossing and microscopy by what you say, so you can dictate the way you already do.",
  },
  {
    icon: <TemplateIcon />,
    title: "Templates for routine specimens",
    text: "Say “routine gall bladder” and the measurements; your lab’s template is filled in and the blanks are marked.",
  },
  {
    icon: <UndoIcon />,
    title: "One-tap suggestions, with undo",
    text: "Every suggestion is yours to accept or ignore, and every change can be undone or restored from history.",
  },
  {
    icon: <DevicesIcon />,
    title: "Phone and computer",
    text: "Dictate at the bench on a phone, review at the desk on a computer, with hold-to-talk and keyboard shortcuts.",
  },
  {
    icon: <LearnIcon />,
    title: "Learns your lab’s style",
    text: "Approved reports teach OpenDesk your lab’s wording and spelling, for your lab only.",
  },
  {
    icon: <LayersIcon />,
    title: "Grossing and microscopy, days apart",
    text: "A case stays open between stages. Later dictation goes into microscopy and diagnosis without touching the gross.",
  },
];

const SAFETY = [
  { title: "Audio is never stored", text: "Recordings are held in memory only while they are transcribed, then discarded." },
  {
    title: "No patient names",
    text: "OpenDesk works from the biopsy number alone. There is no place for patient details, and only report text goes to the AI.",
  },
  { title: "The doctor approves every report", text: "Nothing is emailed until a doctor has reviewed and approved it." },
  {
    title: "Nothing added that wasn’t said",
    text: "Corrections are suggestions until the doctor accepts them, and every number is checked against the dictation.",
  },
  { title: "Every change is kept", text: "Each dictation, edit and accepted suggestion is a version you can see, undo or restore." },
  { title: "Reports stored in India", text: "Your lab’s data is stored in Mumbai. Speech and AI processing use providers listed on our privacy page." },
];

const PLANS = [
  { name: "Starter", price: "6,999", cases: "Up to 600 cases a month" },
  { name: "Growth", price: "14,999", cases: "Up to 1,500 cases a month", featured: true },
  { name: "Pro", price: "24,999", cases: "Up to 3,000 cases a month" },
];

export default function HomePage() {
  return (
    <SitePage>
      {/* Hero */}
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={`${styles.container} ${styles.heroGrid}`}>
          <div>
            <p className={styles.eyebrow}>Voice reporting for histopathology</p>
            <h1 id="hero-title" className={styles.h1}>
              Histopathology reports, dictated — not typed.
            </h1>
            <p className={styles.lead}>
              Pathologists dictate grossing and microscopy by voice. OpenDesk turns it into a structured report for the doctor
              to review and send.
            </p>
            <div className={styles.heroActions}>
              <Link href="#contact" className={`${styles.btn} ${styles.btnLarge}`}>
                Book a demo
              </Link>
              <Link href="#how-it-works" className={`${styles.btnOutline} ${styles.btnLarge}`}>
                See how it works
              </Link>
            </div>
            <p className={styles.heroNote}>Works on the phone at the grossing bench and on the computer at the desk.</p>
          </div>
          <CaseMockup />
        </div>
      </section>

      {/* The problem */}
      <section className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="problem-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>The problem</p>
            <h2 id="problem-title" className={styles.h2}>
              Typing reports slows the whole lab down.
            </h2>
          </div>
          <ul className={styles.problemList}>
            <li>
              <strong>Typist costs</strong>
              <span>Transcription is a salary every month, and the work grows with every case.</span>
            </li>
            <li>
              <strong>Delays when the typist is away</strong>
              <span>Leave, illness or a busy day, and reports wait in a queue.</span>
            </li>
            <li>
              <strong>Typing mistakes</strong>
              <span>Misheard terms and wrong numbers have to be caught by the pathologist, every time.</span>
            </li>
            <li>
              <strong>Grossing and microscopy on different days</strong>
              <span>Notes from the bench and the microscope have to be matched up and kept in order.</span>
            </li>
          </ul>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className={styles.band} aria-labelledby="how-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>How it works</p>
            <h2 id="how-title" className={styles.h2}>
              From the bench to a signed-off report in four steps.
            </h2>
          </div>
          <ol className={styles.grid4} style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {STEPS.map((s, i) => (
              <li key={s.title} className={styles.card}>
                <span className={styles.stepNum} aria-hidden="true">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className={styles.h3}>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features */}
      <section className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="features-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>Features</p>
            <h2 id="features-title" className={styles.h2}>
              Made for the way pathologists already work.
            </h2>
          </div>
          <div className={styles.grid3}>
            {FEATURES.map((f) => (
              <div key={f.title} className={styles.card}>
                <span className={styles.icon}>{f.icon}</span>
                <h3 className={styles.h3}>{f.title}</h3>
                <p>{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Safety & privacy */}
      <section id="security" className={styles.band} aria-labelledby="security-title">
        <div className={`${styles.container} ${styles.safetyGrid}`}>
          <div>
            <p className={styles.eyebrow}>Safety and privacy</p>
            <h2 id="security-title" className={styles.h2}>
              The doctor stays in control of every report.
            </h2>
            <p className={styles.lead} style={{ fontSize: 17 }}>
              OpenDesk drafts; the pathologist decides. Here is exactly what happens to your lab&apos;s data.
            </p>
            <p style={{ marginTop: 20 }}>
              <Link href="/privacy" className={styles.textLink}>
                Read our privacy page
              </Link>
            </p>
          </div>
          <ul className={styles.checkList}>
            {SAFETY.map((s) => (
              <li key={s.title}>
                <CheckIcon />
                <div>
                  <strong>{s.title}</strong>
                  <span>{s.text}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="pricing-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>Pricing</p>
            <h2 id="pricing-title" className={styles.h2}>
              Simple monthly plans, by case volume.
            </h2>
          </div>
          <div className={styles.grid3}>
            {PLANS.map((p) => (
              <div key={p.name} className={`${styles.card} ${styles.price} ${p.featured ? styles.priceFeatured : ""}`}>
                <h3 className={styles.priceName}>{p.name}</h3>
                <p className={styles.priceAmount}>
                  ₹{p.price} <small>/ month</small>
                </p>
                <p className={styles.priceCases}>{p.cases}</p>
              </div>
            ))}
          </div>
          <ul className={styles.priceNotes}>
            <li>Extra cases ₹8 each</li>
            <li>Prices exclude 18% GST</li>
            <li>Pay annually and get 2 months free</li>
            <li>Setup fee waived for early labs</li>
          </ul>
        </div>
      </section>

      {/* About */}
      <section className={styles.about} aria-label="About OpenDesk">
        <div className={styles.container}>
          <p>Built in Trivandrum for Indian pathology labs.</p>
        </div>
      </section>

      {/* Book a demo */}
      <section id="contact" className={styles.cta} aria-labelledby="contact-title">
        <div className={`${styles.container} ${styles.ctaGrid}`}>
          <div>
            <p className={styles.eyebrow}>Book a demo</p>
            <h2 id="contact-title" className={styles.h2}>
              See OpenDesk with your own dictation.
            </h2>
            <p className={styles.ctaText}>
              Tell us a little about your lab. We&apos;ll arrange a short demo and show how a report goes from the grossing bench
              to your inbox.
            </p>
          </div>
          <DemoForm />
        </div>
      </section>
    </SitePage>
  );
}
