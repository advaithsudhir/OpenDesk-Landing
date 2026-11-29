import Link from "next/link";
import FontLinks from "./FontLinks";
import { paper, ink, stone, sage, fraunces, publicSans } from "./theme";

export default function HomePage() {
  return (
    <>
      <FontLinks />
      <div style={{ minHeight: "100vh", background: paper, color: ink, fontFamily: publicSans, display: "flex", flexDirection: "column" }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "24px 32px" }}>
          <span style={{ fontSize: 17, letterSpacing: "0.01em" }}>
            open<span style={{ color: sage }}>•</span>desk
          </span>
          <Link href="/login" style={{ fontSize: 14, fontWeight: 600, color: ink }}>
            Log in
          </Link>
        </header>
        <main style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" }}>
          <div>
            <h1 style={{ ...fraunces, fontSize: 36, fontWeight: 400, letterSpacing: "-0.01em", marginBottom: 12 }}>
              OpenDesk — voice reporting for histopathology labs.
            </h1>
            <p style={{ fontSize: 17, color: stone }}>Coming soon.</p>
          </div>
        </main>
      </div>
    </>
  );
}
