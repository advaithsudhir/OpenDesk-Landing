import type { Metadata } from "next";
import Link from "next/link";
import CaseMockup from "./site/CaseMockup";
import DemoForm from "./site/DemoForm";
import { BoltIcon, CheckIcon, CopyIcon, DevicesIcon, LayersIcon, LearnIcon, MicIcon, TemplateIcon, TrendIcon, UndoIcon } from "./site/Icons";
import { SitePage } from "./site/SiteChrome";
import styles from "./site/site.module.css";

export const metadata: Metadata = {
  title: "OpenDesk — Voice reporting for pathology labs",
  description:
    "Pathologists dictate histopathology, FNAC, Pap smears and peripheral smears by voice. OpenDesk turns it into a structured report for the doctor to review, approve and send.",
  alternates: { canonical: "/" },
};

const STEPS = [
  {
    title: "Dictate at the bench or the microscope",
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

const REPORTS = [
  {
    title: "Histopathology",
    text: "Grossing and microscopy in one case, even on different days.",
  },
  {
    title: "FNAC",
    text: "Thyroid, lymph node, breast and more; category lines like TBSRTC are kept exactly as you say them.",
  },
  {
    title: "Pap smear",
    text: "Bethesda 2014 format, with one-tap “Fill normal”.",
  },
  {
    title: "Peripheral smear",
    text: "Standard wording, with one-tap “Fill normal”.",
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
  {
    icon: <BoltIcon />,
    title: "Rapid-fire",
    text: "Read out case after case; each one processes in the background.",
  },
  {
    icon: <CopyIcon />,
    title: "Works with your lab software",
    text: "Copy the finished report in one tap.",
  },
  {
    icon: <TrendIcon />,
    title: "Gets better as you use it",
    text: "Learns your lab's wording from your edits.",
  },
];

const SAFETY = [
  { title: "Audio is never stored", text: "Recordings are held in memory only while they are transcribed, then discarded." },
  {
    title: "No patient names",
    text: "OpenDesk works from the case number alone. There is no place for patient details, and only report text goes to the AI.",
  },
  {
    title: "The AI never diagnoses",
    text: "OpenDesk never chooses or changes a diagnosis or category; it only places what the doctor said.",
  },
  { title: "The doctor approves every report", text: "Nothing is emailed until a doctor has reviewed and approved it." },
  {
    title: "Nothing added that wasn’t said",
    text: "Corrections are suggestions until the doctor accepts them, and every number is checked against the dictation.",
  },
  { title: "Every change is kept", text: "Each dictation, edit and accepted suggestion is a version you can see, undo or restore." },
  { title: "Reports stored in India", text: "Your lab’s data is stored in Mumbai. Speech and AI processing use providers listed on our privacy page." },
];

export default function HomePage() {
  return (
    <SitePage>
      {/* Hero */}
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={`${styles.container} ${styles.heroGrid}`}>
          <div>
            <p className={styles.eyebrow}>Voice reporting for pathology labs</p>
            <h1 id="hero-title" className={styles.h1}>
              Pathology reports, dictated — not typed.
            </h1>
            <p className={styles.lead}>
              Histopathology, FNAC, Pap smears and peripheral smears. Dictate at the grossing bench or the microscope, and
              OpenDesk turns it into a structured report for you to review and send.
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

      {/* What you can report */}
      <section id="report-types" className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="report-types-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro}>
            <p className={styles.eyebrow}>What you can report</p>
            <h2 id="report-types-title" className={styles.h2}>
              One way of working, across your lab&apos;s report types.
            </h2>
          </div>
          <div className={styles.grid4}>
            {REPORTS.map((r) => (
              <div key={r.title} className={styles.card}>
                <h3 className={styles.h3}>{r.title}</h3>
                <p>{r.text}</p>
              </div>
            ))}
          </div>
          <p className={styles.sectionNote}>More coming: fluid cytology and bone marrow.</p>
        </div>
      </section>

      {/* Developed with (a modest credit, not an endorsement) */}
      <section className={styles.partnerBand} aria-label="Developed with">
        <div className={`${styles.container} ${styles.partner}`}>
          <span className={styles.partnerLogo}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/partners/dad-lab-logo.png" alt="DAD Lab logo" width={70} height={72} />
          </span>
          <p className={styles.partnerText}>
            Developed with pathologists at DAD Lab (Doctors Advanced Diagnostics), Vattiyoorkavu, Trivandrum.
          </p>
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

      {/* Plans (prices on request) */}
      <section id="plans" className={`${styles.bandTight} ${styles.bandWhite}`} aria-labelledby="plans-title">
        <div className={styles.container}>
          <div className={styles.sectionIntro} style={{ marginBottom: 24 }}>
            <p className={styles.eyebrow}>Plans</p>
            <h2 id="plans-title" className={styles.h2}>
              Simple monthly plans based on how many cases your lab reports.
            </h2>
            <p>Setup fee waived for early labs.</p>
          </div>
          <Link href="#contact" className={`${styles.btn} ${styles.btnLarge}`}>
            Book a demo for pricing
          </Link>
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
