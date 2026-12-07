import { histopathology } from "@/config/report-types";
import { PLANS, STARTER_GLOSSARY, STARTER_TEMPLATES } from "@/config/starter/histopathology";
import { requireStaff } from "@/lib/internal/staff";
import styles from "../../internal.module.css";
import NewLabWizard from "./NewLabWizard";

type Demo = { id: string; name: string; lab_name: string; city: string; email: string; cases_per_month: string | null };

export default async function NewLabPage({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const { demo } = await searchParams;
  const { supabase } = await requireStaff();
  let from: Demo | null = null;
  if (demo) {
    const { data } = await supabase.rpc("internal_demo_requests");
    from = ((data ?? []) as Demo[]).find((d) => d.id === demo) ?? null;
  }
  // Built-in heading words, to show next to the lab's own.
  const builtIn = Object.fromEntries(
    Object.entries(histopathology.headings).map(([k, h]) => [k, [...h.strong, ...h.startOnly, ...h.sentence]])
  );

  return (
    <>
      <h1 className={styles.h1}>New lab</h1>
      <p className={styles.sub}>
        Creates the lab, its settings and starter templates in one go, then emails the invites.
        {from && ` Pre-filled from ${from.name}'s demo request.`}
      </p>
      <NewLabWizard
        starterGlossary={STARTER_GLOSSARY}
        starterTemplates={STARTER_TEMPLATES}
        plans={PLANS}
        sections={histopathology.sections.map((s) => ({ key: s.key, label: s.label }))}
        builtInHeadings={builtIn}
        from={from}
      />
    </>
  );
}
