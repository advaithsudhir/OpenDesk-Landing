// A still picture of the real case screen, made with the app's own styles
// (app/app/ui.module.css) and a made-up case. Not interactive.

import app from "../app/ui.module.css";
import site from "./site.module.css";

const SECTIONS: { group: string; rows: { label: string; text: React.ReactNode; bold?: boolean; note?: string }[] }[] = [
  {
    group: "Grossing",
    rows: [
      { label: "Clinical details", text: "Swelling over right third toe, 2 months." },
      { label: "Nature of specimen", text: "Excision biopsy, right third toe." },
      {
        label: "Macroscopy",
        note: "1 to check",
        text: (
          <>
            Received a grey-white nodule measuring 1.2 × 0.8 × 0.6 cm. Cut section shows a cyst with cheesy material.
            Entire tissue submitted <span className={app.flagged}>into cassette</span>.
          </>
        ),
      },
    ],
  },
  {
    group: "Microscopy",
    rows: [
      {
        label: "Microscopy",
        text: "Sections show a cyst lined by stratified squamous epithelium with laminated keratin. No atypia.",
      },
      { label: "Diagnosis", text: "Epidermal inclusion cyst, right third toe.", bold: true },
    ],
  },
];

export default function CaseMockup() {
  return (
    <figure style={{ margin: 0 }}>
      <div
        className={site.mockFrame}
        role="img"
        aria-label="The OpenDesk case screen for made-up case B997/26: five report sections filled from dictation, one suggestion to check in Macroscopy, the diagnosis in bold, and an Approve and email button."
      >
        <div className={`${app.app} ${site.mockScreen}`} style={{ minHeight: 0, fontSize: 15 }} aria-hidden="true">
          <div style={{ padding: "0 14px 14px" }}>
            <div className={app.navBar} style={{ position: "static", margin: "0 -14px", padding: "6px 8px 0" }}>
              <span className={app.textButton} style={{ fontSize: 15, justifySelf: "start" }}>
                ‹ Cases
              </span>
              <span className={app.navTitle} style={{ fontSize: 16 }}>
                B997/26
              </span>
              <span />
            </div>

            <div className={app.progressWrap}>
              <div className={app.progressText} style={{ fontSize: 13 }}>
                <span>5 of 5 complete</span>
                <span className={app.blue}>To review</span>
              </div>
              <div className={app.progressTrack}>
                <div className={app.progressFill} style={{ width: "100%" }} />
              </div>
            </div>

            <div className={app.suggestionBar} style={{ marginTop: 10 }}>
              <span className={app.suggestionBarTitle} style={{ fontSize: 14 }}>
                1 suggestion to check
              </span>
              <span className={app.textButton} style={{ fontSize: 14 }}>
                Review
              </span>
            </div>

            {SECTIONS.map((g) => (
              <div key={g.group}>
                <div className={app.groupLabel} style={{ margin: "16px 14px 6px", fontSize: 12 }}>
                  {g.group}
                </div>
                <div className={app.group}>
                  {g.rows.map((r) => (
                    <div key={r.label} className={app.section} style={{ padding: "9px 14px 11px" }}>
                      <div className={app.sectionHead} style={{ margin: "0 0 2px" }}>
                        <span className={app.sectionLabel} style={{ fontSize: 12 }}>
                          {r.label}
                        </span>
                        {r.note && (
                          <span className={app.amber} style={{ fontSize: 12 }}>
                            {r.note}
                          </span>
                        )}
                      </div>
                      <p className={`${app.sectionText} ${r.bold ? app.diagnosisText : ""}`} style={{ fontSize: 14, lineHeight: 1.4 }}>
                        {r.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ))}

            <div className={app.flagNote} style={{ fontSize: 13 }}>
              “into cassette” → “in two cassettes”? <strong>Accept</strong> · Keep as said
            </div>

            <div className={`${app.button} ${app.buttonBlock}`} style={{ marginTop: 14, minHeight: 44, fontSize: 15 }}>
              Approve and email
            </div>
          </div>
        </div>
      </div>
      <figcaption className={site.mockCaption}>The case screen, with a made-up case.</figcaption>
    </figure>
  );
}
