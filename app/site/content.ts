// Editable landing-page content: proof stats, the doctor quote, the
// before/after numbers, and footer contact details. PLACEHOLDERS — replace the
// values marked "EDIT" with real ones. Changing this file changes the page; no
// other code needs to be touched.

export const SITE = {
  // --- Footer / contact (EDIT) ---
  contactEmail: "hello@getopendesk.com", // EDIT: real contact email
  addressLines: [
    "OpenDesk", // EDIT
    "Trivandrum, Kerala, India", // EDIT: street / building line
  ],

  // --- Proof bar under the hero ---
  proof: {
    tagline: "Used daily at DAD Lab, Trivandrum",
    // 2–3 short stats (EDIT the numbers).
    stats: [
      { value: "1,000+", label: "cases reported" }, // EDIT
      { value: "4 min", label: "from last word to signed report" }, // EDIT
      { value: "0", label: "typists needed" }, // EDIT
    ],
    // A short doctor quote (EDIT).
    quote: {
      text: "OpenDesk lets me report straight from the microscope. The draft is ready by the time I finish speaking.", // EDIT
      name: "Dr. [Name]", // EDIT
      role: "Pathologist, DAD Lab", // EDIT
    },
  },

  // --- Problem: before / after comparison (EDIT the "typist" and "openDesk" values) ---
  problem: {
    rows: [
      { label: "Turnaround per report", typist: "1–2 days", openDesk: "Same session" }, // EDIT
      { label: "Monthly typing cost", typist: "A full salary", openDesk: "No typist" }, // EDIT
      { label: "When staff are away", typist: "Reports pile up", openDesk: "Nothing waits" }, // EDIT
      { label: "Misheard terms & numbers", typist: "Caught by hand", openDesk: "Flagged to check" }, // EDIT
    ],
  },
};
