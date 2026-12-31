// Editable landing-page content: proof stats, the doctor quote, the
// before/after numbers, and footer contact details. PLACEHOLDERS — replace the
// values marked "EDIT" with real ones. Changing this file changes the page; no
// other code needs to be touched.

export const SITE = {
  // --- Footer / contact (EDIT) ---
  contactEmail: "hello@getopendesk.com", // EDIT: real contact email
  // Address hidden until real lines are supplied — leave empty to hide it.
  addressLines: [] as string[], // EDIT: add the address lines to show them

  // --- Proof bar under the hero ---
  proof: {
    tagline: "Used daily at DAD Lab, Trivandrum",
    // Short claims that need no numbers. Replace with real figures when ready.
    stats: [
      "Used daily at DAD Lab",
      "Same-day reports",
      "Histopathology, cytology and smears",
    ],
    // A short doctor quote. Leave `text` empty to hide the quote until the
    // doctor's approved words are in; the attribution is kept ready.
    quote: {
      text: "", // EDIT: Dr Ragi's approved words
      name: "Dr Ragi", // EDIT
      role: "Pathologist, DAD Lab, Trivandrum", // EDIT
    },
  },

  // --- Problem: before / after comparison (words only, no invented numbers) ---
  problem: {
    rows: [
      { label: "Turnaround per report", typist: "Ready the next day", openDesk: "Ready the same session" },
      { label: "Typing", typist: "A typist retypes every report", openDesk: "No typist needed" },
      { label: "When staff are away", typist: "Reports pile up", openDesk: "Nothing waits" },
      { label: "Misheard terms & numbers", typist: "Caught by hand", openDesk: "Flagged to check" },
    ],
  },
};
