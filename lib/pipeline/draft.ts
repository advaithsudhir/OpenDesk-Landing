import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { requireEnv } from "./config";
import type { PipelineResult } from "./types";

/**
 * A new-case dictation is not saved until the doctor confirms it, so the
 * draft travels to the browser and back. It is signed, so confirm-new can
 * trust the AI results and the checks in it (the doctor's corrections are
 * sent separately and recorded as manual edits).
 *
 * The signing key is derived from SUPABASE_SERVICE_ROLE_KEY, which only
 * the server has.
 */
export type SignedDraft = {
  v: 1;
  draft_id: string;
  lab_id: string;
  user_id: string;
  report_type: string;
  expires_at: number;
  /** The transcript AFTER patient-detail stripping (never holds a name), so the
   *  confirm screen can re-run the pipeline for a different report type. */
  transcript: string;
  biopsy: PipelineResult["biopsy"];
  sections: PipelineResult["sections"];
  unassigned: PipelineResult["unassigned"];
};

const DRAFT_LIFETIME_MS = 24 * 60 * 60 * 1000;

const key = () => createHash("sha256").update(`opendesk-draft-v1:${requireEnv("SUPABASE_SERVICE_ROLE_KEY")}`).digest();
const sign = (payload: string) => createHmac("sha256", key()).update(payload).digest("base64url");

export function signDraft(d: Omit<SignedDraft, "v" | "expires_at">): string {
  const payload = Buffer.from(JSON.stringify({ ...d, v: 1, expires_at: Date.now() + DRAFT_LIFETIME_MS })).toString(
    "base64url"
  );
  return `${payload}.${sign(payload)}`;
}

/** Returns the draft, or null if the token was altered, has expired, or isn't this user's. */
export function verifyDraft(token: string, userId: string): SignedDraft | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SignedDraft;
    if (d.v !== 1 || d.user_id !== userId || d.expires_at < Date.now()) return null;
    return d;
  } catch {
    return null;
  }
}
