# OpenDesk — Lab Agreement

> **DRAFT — to be reviewed by a lawyer.** This is a plain-English starting point, not a finished legal document. Do not sign or send it as final.

**Between:** OpenDesk ("we") and **[Lab name]** ("the Lab").
**Date:** [date]

## 1. What OpenDesk does

OpenDesk lets the Lab's pathologists dictate histopathology reports. It turns the dictation into text, sorts it into report sections, suggests corrections, and emails reports that a doctor has approved.

## 2. The Lab owns its data

- All report text, biopsy numbers and other content the Lab puts into OpenDesk belong to the Lab.
- We use it only to provide OpenDesk to the Lab.
- We do not sell it, and we do not use one lab's data for another lab.

## 3. What we store, and what we never store

**We store:**
- report text and earlier versions of each section;
- biopsy numbers;
- staff names, email addresses and roles;
- a record of each emailed report (when, by whom, to which address, and the text sent);
- usage counts, without any report text.

**We never store:**
- **audio**: recordings are held in memory only while they are transcribed, then discarded;
- **patient names or other patient details**: OpenDesk has no place for them, and doctors are asked to say only the biopsy number.

## 4. Doctor approval

No report leaves OpenDesk until a doctor or lab admin with the right role approves it. The AI's output is a draft. The approving doctor is responsible for the report's clinical content. OpenDesk shows suggestions but never applies a change to a report unless a person accepts it.

## 5. Service providers (sub-processors)

| Provider | What for | Where | Notes |
|---|---|---|---|
| AssemblyAI | Speech to text | United States | Each transcript is deleted from AssemblyAI straight after use; opted out of model training. |
| Deepgram | Backup speech to text (only if AssemblyAI is unavailable) | United States | Asked not to keep audio for model improvement. |
| Anthropic | AI processing of report text (sections, suggestions, checks) | United States | Receives report text and the biopsy number only; does not train on this data. |
| Supabase | Database | Mumbai, India | |
| Vercel | Hosting | Mumbai, India (servers that handle recordings) | |
| Resend | Email delivery of approved reports | United States | |

We will tell the Lab before adding or replacing a provider that handles the Lab's data.

## 6. Learning from the Lab's own reports

When a doctor approves a report, a copy without the biopsy number is kept as a style example for **the Lab's own** future reports, together with the changes doctors made to the AI's draft. Cases marked as test cases are never used for this. These examples are never shared with, shown to, or used for any other lab.

## 7. Security

- Access is limited to the Lab's own staff accounts. Database rules enforce that a lab can see only its own data.
- Data is encrypted in transit.
- Audit records (report versions and the email log) cannot be changed or deleted from within the app.

## 8. Deleting data

- The Lab's admin can ask us at any time to delete the Lab's data or a particular case. We will confirm when it is done.
- When the agreement ends, we delete the Lab's data within [30] days unless the Lab asks for an export first.
- Emails already delivered to the Lab's inbox are in the Lab's control.

## 9. Responsibilities

- **The Lab:** keeps patient names out of dictation, controls who has an account, and checks every report before approving it.
- **OpenDesk:** keeps the service secure, follows this agreement, and tells the Lab promptly about any data breach affecting it.

## 10. Open points for the lawyer

- Governing law and jurisdiction (India).
- Compliance with India's Digital Personal Data Protection Act, 2023, including roles: the Lab as data fiduciary, OpenDesk as data processor.
- Cross-border transfer to US providers (AssemblyAI, Deepgram, Anthropic, Resend).
- Liability, indemnity and limits.
- Fees, term and termination.
- Breach notification timelines.

---

Signed for the Lab: ____________________  Name / role: ____________  Date: ________

Signed for OpenDesk: ____________________  Name / role: ____________  Date: ________
