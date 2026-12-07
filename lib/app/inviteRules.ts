// Pure invite helpers, safe to use in the browser (no server libraries).

export type InviteRole = "doctor" | "admin" | "staff";
export const INVITE_ROLES: InviteRole[] = ["doctor", "admin", "staff"];

export const normaliseEmail = (e: string) => e.trim().toLowerCase();
export const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
