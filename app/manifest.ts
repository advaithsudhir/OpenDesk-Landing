import type { MetadataRoute } from "next";

// Web app manifest ("Add to Home Screen"): opens the app, OpenDesk icons.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OpenDesk",
    short_name: "OpenDesk",
    description: "Voice reporting for pathology labs",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#FAF8F4",
    theme_color: "#13294B",
    icons: [
      { src: "/brand/android-chrome-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/android-chrome-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/favicon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
