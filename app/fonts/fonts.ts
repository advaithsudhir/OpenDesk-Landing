import localFont from "next/font/local";

// Fonts kept in the repo (SIL Open Font License; see the LICENSE files
// here), so the build never downloads them: Google Fonts downloads made
// the build fail now and then.
export const inter = localFont({
  src: "./inter-latin-wght-normal.woff2",
  weight: "100 900",
  style: "normal",
  variable: "--font-inter",
  display: "swap",
});

export const serif = localFont({
  src: "./source-serif-4-latin-wght-normal.woff2",
  weight: "200 900",
  style: "normal",
  variable: "--font-serif",
  display: "swap",
});
