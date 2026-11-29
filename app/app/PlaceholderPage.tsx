import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import FontLinks from "../FontLinks";
import AppHeader, { type NavKey } from "./AppHeader";
import { paper, ink, stone, fraunces, publicSans } from "../theme";

// Shared shell for the Cases / Templates / Settings screens: checks the
// user is logged in and belongs to a lab, and shows the lab in the header.
export default async function PlaceholderPage({
  active,
  heading,
  body,
}: {
  active: NavKey;
  heading: string;
  body: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  // A user is expected to be in one lab; if they're ever in several, use the
  // first by name until there's a lab switcher.
  const { data: memberships, error } = await supabase
    .from("lab_members")
    .select("role, labs ( id, name )")
    .eq("user_id", user.id);

  if (error) {
    console.error("PlaceholderPage: reading lab_members failed", error);
  }

  const labs = (memberships ?? [])
    .map((m) => m.labs as unknown as { id: string; name: string } | null)
    .filter((l): l is { id: string; name: string } => l !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
  const lab = labs[0] ?? null;

  return (
    <>
      <FontLinks />
      <div style={{ minHeight: "100vh", background: paper, color: ink, fontFamily: publicSans }}>
        <AppHeader active={active} labName={lab?.name ?? null} />
        <main style={{ maxWidth: 960, margin: "0 auto", padding: "48px 32px" }}>
          {lab ? (
            <>
              <h1 style={{ ...fraunces, fontSize: 30, fontWeight: 400, letterSpacing: "-0.01em", marginBottom: 12 }}>
                {heading}
              </h1>
              <p style={{ fontSize: 15, lineHeight: 1.6, color: stone }}>{body}</p>
            </>
          ) : (
            <p style={{ fontSize: 15, lineHeight: 1.6 }}>
              You&apos;re not part of a lab yet. Ask your lab admin to add you.
            </p>
          )}
        </main>
      </div>
    </>
  );
}
