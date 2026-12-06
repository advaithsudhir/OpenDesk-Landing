import { ImageResponse } from "next/og";

// The image shown when the site is shared (also used for Twitter/X).
export const alt = "OpenDesk — Histopathology reports, dictated, not typed.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: "#FAF8F4", color: "#0E1B33", fontFamily: "Georgia, serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 40, fontWeight: 600 }}>
          <div style={{ width: 56, height: 56, borderRadius: 14, background: "#0E1B33", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <div style={{ width: 26, height: 26, border: "5px solid #fff", borderRadius: 999 }} />
          </div>
          OpenDesk
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 72, lineHeight: 1.1, letterSpacing: -1 }}>Histopathology reports, dictated — not typed.</div>
          <div style={{ fontSize: 30, color: "#535E6E", fontFamily: "Arial, sans-serif" }}>
            Voice reporting for Indian pathology labs.
          </div>
        </div>
        <div style={{ width: 160, height: 8, background: "#1F4E8C", borderRadius: 4 }} />
      </div>
    ),
    size
  );
}
