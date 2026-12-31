// FAQ accordion. Native <details> so it works without client JS and stays
// accessible. Answers are short and only claim what OpenDesk actually does.

import styles from "./site.module.css";

const FAQS = [
  {
    q: "Does it work with my lab software?",
    a: "Yes. You copy the finished report in one tap and paste it into your lab or billing software. There is nothing to integrate.",
  },
  {
    q: "Does it understand Indian accents?",
    a: "Yes. OpenDesk is tuned for Indian English and pathology terms, and it learns your lab's own wording from the edits you make.",
  },
  {
    q: "Do I need an internet connection?",
    a: "Yes. Dictation is processed online, so the phone or computer you report from needs a working connection.",
  },
  {
    q: "Where is my data stored?",
    a: "Your lab's reports are stored in Mumbai. Audio is never saved — it is transcribed and discarded. The speech and AI providers are listed on our privacy page.",
  },
  {
    q: "How much does it cost?",
    a: "Simple monthly plans based on how many cases your lab reports. Book a demo and we'll share pricing for your lab.",
  },
];

export default function Faq() {
  return (
    <div className={styles.faq}>
      {FAQS.map((f) => (
        <details key={f.q} className={styles.faqItem}>
          <summary className={styles.faqQ}>
            <span>{f.q}</span>
            <svg className={styles.faqChevron} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <p className={styles.faqA}>{f.a}</p>
        </details>
      ))}
    </div>
  );
}
