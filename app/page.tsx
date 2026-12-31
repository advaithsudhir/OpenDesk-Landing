import type { Metadata } from "next";
import Link from "next/link";
import { SITE } from "./site/content";
import DemoForm from "./site/DemoForm";
import Faq from "./site/Faq";
import HeroDemo from "./site/HeroDemo";
import { CheckIcon } from "./site/Icons";
import { SitePage } from "./site/SiteChrome";
import styles from "./site/site.module.css";

export const metadata: Metadata = {
  title: "OpenDesk — Voice reporting for pathology labs",
  description:
    "Pathologists dictate histopathology, FNAC, Pap smears and peripheral smears by voice. OpenDesk turns it into a structured report for the doctor to review, approve and send.",
  alternates: { canonical: "/" },
};

const STEPS = [
  "Dictate at the bench or the microscope.",
  "OpenDesk sorts your words into the right sections.",
  "Check the flagged suggestions in one tap.",
  "Approve, then copy or email the report.",
];

const REPORTS = [
  { title: "Histopathology", text: "Grossing and microscopy in one case, even on different days." },
  { title: "FNAC", text: "Thyroid, lymph node, breast and more; category lines like TBSRTC are kept exactly as you say them." },
  { title: "Pap smear", text: "Bethesda 2014 format, with one-tap “Fill normal”." },
  { title: "Peripheral smear", text: "Standard wording, with one-tap “Fill normal”." },
];

const MORE_FEATURES = [
  "Dictate without saying the section headings.",
  "Templates for routine specimens, with the blanks marked.",
  "Grossing and microscopy days apart, on one case.",
  "Phone at the bench, computer at the desk.",
  "Rapid-fire: read out case after case, each processed in the background.",
  "Learns your lab's wording and spelling from your edits.",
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
            <h1 id="hero-title" className={`${styles.h1} ${styles.heroTitle}`}>
              Pathology reports you dictate, not type.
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
          <HeroDemo />
        </div>
      </section>

      {/* Proof bar */}
      <section className={styles.proof} aria-label="Used at DAD Lab">
        <div className={`${styles.container} ${styles.proofInner}`}>
          <div className={styles.proofStats}>
            <p className={styles.proofTag}>{SITE.proof.tagline}</p>
            <div className={styles.proofStatRow}>
              {SITE.proof.stats.map((s) => (
                <div key={s.label} className={styles.proofStat}>
                  <span className={styles.proofNum}>{s.value}</span>
                  <span className={styles.proofLabel}>{s.label}</span>
                </div>
              ))}
            </div>
          </div>
          <figure className={styles.proofQuote}>
            <blockquote>“{SITE.proof.quote.text}”</blockquote>
            <figcaption>
              <strong>{SITE.proof.quote.name}</strong>
              <span>{SITE.proof.quote.role}</span>
            </figcaption>
          </figure>
        </div>
      </section>

      {/* Problem: before / after */}
      <section className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="problem-title">
        <div className={styles.container}>
          <div className={`${styles.sectionIntro} ${styles.center}`}>
            <p className={styles.eyebrow}>The difference</p>
            <h2 id="problem-title" className={styles.h2}>
              Less waiting, less cost, fewer mistakes.
            </h2>
          </div>
          <div className={styles.compare}>
            <div className={`${styles.compareCol} ${styles.compareBefore}`}>
              <h3 className={styles.compareHead}>With a typist</h3>
              <ul>
                {SITE.problem.rows.map((r) => (
                  <li key={r.label}>
                    <span className={styles.compareLabel}>{r.label}</span>
                    <span className={styles.compareValue}>{r.typist}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className={`${styles.compareCol} ${styles.compareAfter}`}>
              <h3 className={styles.compareHead}>With OpenDesk</h3>
              <ul>
                {SITE.problem.rows.map((r) => (
                  <li key={r.label}>
                    <span className={styles.compareLabel}>{r.label}</span>
                    <span className={`${styles.compareValue} ${styles.compareValueGood}`}>{r.openDesk}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* How it works: a horizontal timeline */}
      <section id="how-it-works" className={styles.band} aria-labelledby="how-title">
        <div className={styles.container}>
          <div className={`${styles.sectionIntro} ${styles.center}`}>
            <p className={styles.eyebrow}>How it works</p>
            <h2 id="how-title" className={styles.h2}>
              From the bench to a signed report, in four steps.
            </h2>
          </div>
          <ol className={styles.timeline}>
            {STEPS.map((s, i) => (
              <li key={s} className={styles.timelineStep}>
                <span className={styles.timelineDot}>{i + 1}</span>
                <span className={styles.timelineText}>{s}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features: three alternating rows */}
      <section className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="features-title">
        <div className={styles.container}>
          <div className={`${styles.sectionIntro} ${styles.center}`}>
            <p className={styles.eyebrow}>What it feels like</p>
            <h2 id="features-title" className={styles.h2}>
              Made for the way pathologists already work.
            </h2>
          </div>

          <div className={styles.featureRow}>
            <div className={styles.featureText}>
              <h3 className={styles.h3}>Dictate the way you talk</h3>
              <p>Speak in your own words, in any order. OpenDesk places each line in the right section, whether or not you say the headings.</p>
            </div>
            <div className={styles.featureVisual}>
              <div className={styles.fvDictate}>
                <p className={styles.fvSaid}>“Grey-white nodule, 1.2 cm.”</p>
                <p className={styles.fvSaid}>“No atypia. Epidermal inclusion cyst.”</p>
                <div className={styles.fvArrow}>↓</div>
                <div className={styles.fvChip}>Macroscopy</div>
                <div className={styles.fvChip}>Microscopy</div>
                <div className={styles.fvChip}>Diagnosis</div>
              </div>
            </div>
          </div>

          <div className={`${styles.featureRow} ${styles.featureRowAlt}`}>
            <div className={styles.featureText}>
              <h3 className={styles.h3}>Review in one tap</h3>
              <p>Likely mishearings and numbers are flagged, never changed on their own. Accept, keep as said, and undo anything.</p>
            </div>
            <div className={styles.featureVisual}>
              <div className={styles.fvReview}>
                <p>
                  Entire tissue submitted <span className={styles.fvFlag}>into cassette</span>.
                </p>
                <div className={styles.fvSuggest}>
                  “into cassette” → “in two cassettes”?
                  <div className={styles.fvActions}>
                    <span className={styles.fvAccept}>Accept</span>
                    <span className={styles.fvKeep}>Keep as said</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.featureRow}>
            <div className={styles.featureText}>
              <h3 className={styles.h3}>Done, copied to your lab software</h3>
              <p>When the doctor approves, copy the finished report in one tap and paste it wherever your lab already works.</p>
            </div>
            <div className={styles.featureVisual}>
              <div className={styles.fvCopy}>
                <div className={styles.fvCopyBtn}>Copy report</div>
                <div className={styles.fvToast}>✓ Copied to clipboard</div>
              </div>
            </div>
          </div>

          <ul className={styles.miniList}>
            {MORE_FEATURES.map((f) => (
              <li key={f}>
                <CheckIcon />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* What you can report */}
      <section id="report-types" className={styles.band} aria-labelledby="report-types-title">
        <div className={styles.container}>
          <div className={`${styles.sectionIntro} ${styles.center}`}>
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
          <p className={`${styles.sectionNote} ${styles.center}`}>More coming: fluid cytology and bone marrow.</p>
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

      {/* Safety & privacy */}
      <section id="security" className={`${styles.band} ${styles.bandWhite}`} aria-labelledby="security-title">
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

      {/* FAQ */}
      <section id="faq" className={styles.band} aria-labelledby="faq-title">
        <div className={styles.container}>
          <div className={`${styles.sectionIntro} ${styles.center}`}>
            <p className={styles.eyebrow}>Questions</p>
            <h2 id="faq-title" className={styles.h2}>
              Common questions from labs.
            </h2>
          </div>
          <Faq />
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
              to your inbox. Pricing shared on the demo.
            </p>
          </div>
          <DemoForm />
        </div>
      </section>

      {/* Sticky Book-a-demo on mobile */}
      <Link href="#contact" className={styles.mobileCta} aria-label="Book a demo">
        Book a demo
      </Link>
    </SitePage>
  );
}
