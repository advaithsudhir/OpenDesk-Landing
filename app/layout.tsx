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
  openGraph: {
    title,
    description,
    url: siteUrl,
    siteName: "OpenDesk",
    locale: "en_IN",
    type: "website",
  },
  twitter: { card: "summary_large_image", title, description },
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
