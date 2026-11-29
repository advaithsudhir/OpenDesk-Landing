import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import FontLinks from "../FontLinks";
import AppHeader, { type NavKey } from "./AppHeader";
import { paper, ink, stone, fraunces, publicSans } from "../theme";

// Shared shell for the empty Cases / Templates / Settings screens.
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

  return (
    <>
      <FontLinks />
      <div style={{ minHeight: "100vh", background: paper, color: ink, fontFamily: publicSans }}>
        <AppHeader active={active} />
        <main style={{ maxWidth: 960, margin: "0 auto", padding: "48px 32px" }}>
          <h1 style={{ ...fraunces, fontSize: 30, fontWeight: 400, letterSpacing: "-0.01em", marginBottom: 12 }}>
            {heading}
          </h1>
          <p style={{ fontSize: 15, lineHeight: 1.6, color: stone }}>{body}</p>
        </main>
      </div>
    </>
  );
}
