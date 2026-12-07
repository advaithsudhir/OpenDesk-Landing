import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";

// Self-hosted by Next (no request to Google from the visitor's browser).
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const serif = Source_Serif_4({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-serif", display: "swap" });

const siteUrl = "https://getopendesk.com";
const title = "OpenDesk — Voice reporting for histopathology labs";
const description =
  "Pathologists dictate grossing and microscopy by voice. OpenDesk turns it into a structured histopathology report for the doctor to review, approve and send.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  description,
  applicationName: "OpenDesk",
  // Logo package in public/brand/ (from OpenDesk-logo/).
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon.ico", sizes: "any" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: "OpenDesk",
    locale: "en_IN",
    type: "website",
    images: [{ url: "/brand/og-image-1200x630.png", width: 1200, height: 630, alt: "OpenDesk — Voice reporting for pathology labs" }],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: [{ url: "/brand/og-image-1200x630.png", alt: "OpenDesk — Voice reporting for pathology labs" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#FAF8F4",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${inter.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
