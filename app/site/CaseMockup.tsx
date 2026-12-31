"use client";

// A still picture of the real case screen, made with the app's own styles
// (app/app/ui.module.css) and MADE-UP cases (never real patient data). Tabs
// switch between a histopathology, a Pap smear and an FNAC example. Not a live
// app — just a styled preview.

import { useState } from "react";
import app from "../app/ui.module.css";
import site from "./site.module.css";

type Row = { label: string; text: React.ReactNode; bold?: boolean; note?: string };
type Group = { group: string; rows: Row[] };
type Case = {
  tab: string;
  number: string;
  complete: string;
  suggestion?: { bar: string; flag: React.ReactNode };
  groups: Group[];
  caption: string;
  alt: string;
};

const CASES: Case[] = [
  {
    tab: "Histopathology",
    number: "B997/26",
    complete: "5 of 5 complete",
    suggestion: {
      bar: "1 suggestion to check",
      flag: (
        <>
          “into cassette” → “in two cassettes”? <strong>Accept</strong> · Keep as said
        </>
      ),
    },
    groups: [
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
    ],
    caption: "The case screen, with a made-up histopathology case.",
    alt: "The OpenDesk case screen for made-up case B997/26: five report sections filled from dictation, one suggestion to check in Macroscopy, the diagnosis in bold, and an Approve and email button.",
  },
  {
    tab: "Pap smear",
    number: "C26-214",
    complete: "4 of 4 complete",
    groups: [
      {
        group: "Pap smear",
        rows: [
          { label: "Clinical details", text: "Routine cervical screening." },
          { label: "Nature of specimen", text: "Cervical smear." },
          {
            label: "Microscopy",
            text: "Satisfactory for evaluation. Smear shows superficial and intermediate squamous cells, endocervical cells and metaplastic cells. Mild inflammation.",
          },
          {
            label: "Diagnosis",
            bold: true,
            text: (
              <>
                Satisfactory for evaluation.
                <br />
                Negative for Intraepithelial lesion or Malignancy.
                <br />
                (The Bethesda system 2014)
              </>
            ),
          },
        ],
      },
    ],
    caption: "The case screen, with a made-up Pap smear.",
    alt: "The OpenDesk case screen for made-up Pap smear C26-214: four sections filled from dictation, the diagnosis in Bethesda 2014 format in bold, and an Approve and email button.",
  },
  {
    tab: "FNAC",
    number: "FN 182/26",
    complete: "3 of 3 complete",
    groups: [
      {
        group: "FNAC",
        rows: [
          { label: "Specimen", text: "FNAC thyroid nodule, left lobe. Two passes." },
          {
            label: "Microscopy",
            text: "Smears are adequately cellular. Thyroid follicular epithelial cells in sheets and microfollicles with mild nuclear crowding and overlapping. Scant colloid.",
          },
          { label: "Diagnosis", text: "Suggestive of follicular lesion. TBSRTC Category III (FLUS).", bold: true },
        ],
      },
    ],
    caption: "The case screen, with a made-up FNAC case.",
    alt: "The OpenDesk case screen for made-up FNAC case FN 182/26: three sections filled from dictation, the diagnosis keeping the dictated category line TBSRTC Category III (FLUS) in bold, and an Approve and email button.",
  },
];

export default function CaseMockup() {
  const [active, setActive] = useState(0);
  const c = CASES[active];
  return (
    <figure style={{ margin: 0 }}>
      <div className={site.mockTabs} role="tablist" aria-label="Example report types">
        {CASES.map((k, i) => (
          <button
            key={k.tab}
            type="button"
            role="tab"
            aria-selected={i === active}
            className={`${site.mockTab} ${i === active ? site.mockTabActive : ""}`}
            onClick={() => setActive(i)}
          >
            {k.tab}
          </button>
        ))}
      </div>

      <div className={site.mockFrame} role="img" aria-label={c.alt}>
        <div className={`${app.app} ${site.mockScreen}`} style={{ minHeight: 0, fontSize: 15 }} aria-hidden="true">
          <div style={{ padding: "0 14px 14px" }}>
            <div className={app.navBar} style={{ position: "static", margin: "0 -14px", padding: "6px 8px 0" }}>
              <span className={app.textButton} style={{ fontSize: 15, justifySelf: "start" }}>
                ‹ Cases
              </span>
              <span className={app.navTitle} style={{ fontSize: 16 }}>
                {c.number}
              </span>
              <span />
            </div>

            <div className={app.progressWrap}>
              <div className={app.progressText} style={{ fontSize: 13 }}>
                <span>{c.complete}</span>
                <span className={app.blue}>To review</span>
              </div>
              <div className={app.progressTrack}>
                <div className={app.progressFill} style={{ width: "100%" }} />
              </div>
            </div>

            {c.suggestion && (
              <div className={app.suggestionBar} style={{ marginTop: 10 }}>
                <span className={app.suggestionBarTitle} style={{ fontSize: 14 }}>
                  {c.suggestion.bar}
                </span>
                <span className={app.textButton} style={{ fontSize: 14 }}>
                  Review
                </span>
              </div>
            )}

            {c.groups.map((g) => (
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

            {c.suggestion && (
              <div className={app.flagNote} style={{ fontSize: 13 }}>
                {c.suggestion.flag}
              </div>
            )}

            <div className={`${app.button} ${app.buttonBlock}`} style={{ marginTop: 14, minHeight: 44, fontSize: 15 }}>
              Approve and email
            </div>
          </div>
        </div>
      </div>
      <figcaption className={site.mockCaption}>{c.caption}</figcaption>
    </figure>
  );
}
