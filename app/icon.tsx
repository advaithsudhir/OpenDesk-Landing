import { ImageResponse } from "next/og";

// Favicon: the OpenDesk mark (a white ring on navy).
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0E1B33", borderRadius: 14 }}>
        <div style={{ width: 30, height: 30, border: "6px solid #ffffff", borderRadius: 999 }} />
      </div>
    ),
    size
  );
}
