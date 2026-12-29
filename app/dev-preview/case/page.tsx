import { notFound } from "next/navigation";
import AppTopBar from "../../app/components/AppTopBar";
import CaseView, { type CaseSection } from "../../app/components/CaseView";
import styles from "../../app/ui.module.css";
import { inter } from "../../fonts/fonts";

// Screenshot preview of a case page with a MADE-UP test case (no login, no
// database). Off everywhere unless the server runs with OPENDESK_PREVIEW=1,
// which is never set on Vercel: getopendesk.com answers 404.
export const dynamic = "force-dynamic";
export const metadata = { title: "Preview — OpenDesk", robots: { index: false, follow: false } };

const now = new Date().toISOString();
const sec = (id: string, key: CaseSection["section_key"], text: string, extra: Partial<CaseSection> = {}): CaseSection => ({
  id,
  section_key: key,
  text,
  flags: [],
  suggestions: [],
  issues: [],
  needs_review: false,
  auto_changes: [],
  last_edited_by: "u-test",
  last_edited_at: now,
  ...extra,
});

export default function CasePreview() {
  if (process.env.OPENDESK_PREVIEW !== "1") notFound();
  const sections: CaseSection[] = [
    sec("s1", "clinical_details", "Swelling over right third toe, 2 months."),
    sec("s2", "nature_of_specimen", "Excision biopsy, right third toe."),
    sec("s3", "macroscopy", "Received a grey-white nodule measuring 1.2 × 0.8 × 0.6 cm. Cut section shows a cyst with cheesy material. Entire tissue submitted into cassette.", {
      suggestions: [
        {
          id: "g1",
          section_key: "macroscopy",
          start: 113,
          end: 126,
          current_text: "into cassette",
          suggested_text: "in two cassettes",
          kind: "possible_mishearing",
          reason: "\"into\" before cassettes is often \"in two\"",
          confidence: "medium",
        },
      ],
    }),
    sec("s4", "microscopy", "Sections show a cyst lined by stratified squamous epithelium with laminated keratin. No atypia.", {
      suggestions: [
        {
          id: "g2",
          section_key: "microscopy",
          start: 86,
          end: 95,
          current_text: "No atypia",
          suggested_text: "No atypia seen",
          kind: "term",
          reason: "the lab usually writes \"No atypia seen\"",
          confidence: "medium",
        },
      ],
    }),
    sec("s5", "diagnosis", "Sinoma, right third toe.", {
      suggestions: [
        {
          id: "g3",
          section_key: "diagnosis",
          start: 0,
          end: 6,
          current_text: "Sinoma",
          suggested_text: "Carcinoma",
          kind: "possible_mishearing",
          reason: "\"Sinoma\" is not a word; it sounds like \"carcinoma\"",
          confidence: "medium",
        },
      ],
    }),
  ];
  const queue = ["B997/26", "B996/26", "B995/26", "B994/26"].map((b, i) => ({
    id: i === 0 ? "c-test" : `c-${i}`,
    biopsy_no: b,
    heard_biopsy_no: null,
    specimen_label: ["Toe", "Gall bladder", "Appendix", "Skin"][i],
    report_type: "histopathology",
    status: ["to_review", "pending_micro", "sent", "to_review"][i],
    created_at: now,
    filled: [5, 3, 5, 5][i],
    total: 5,
    sent_at: null,
    approved_at: null,
    is_test: true,
    archived: false,
    toReview: i === 0 ? 1 : 0,
  }));
  return (
    <div className={`${inter.variable} ${styles.app}`}>
      <AppTopBar labName="Made-up Test Lab" userName="Dr Test" email="test@example.test" isStaff={false} pathnameOverride="/app/cases/c-test" />
      <CaseView
        caseInfo={{ id: "c-test", biopsy_no: "B997/26", specimen_label: "Toe", status: "to_review", edited_after_sending: false, report_type: "histopathology", is_test: true }}
        sections={sections}
        unplaced={[]}
        memberNames={{ "u-test": "Dr Test" }}
        canReview
        currentUserId="u-test"
        queue={queue}
        labName="Made-up Test Lab"
        blankOptions={{}}
        correctionData={{ vocabulary: ["carcinoma", "cassettes", "serosa"], pastCorrections: [] }}
      />
    </div>
  );
}
