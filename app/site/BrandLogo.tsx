// The OpenDesk logo (public/brand/, from the OpenDesk-logo package).
// `tone`: "dark" on light backgrounds, "white" on navy. The full logo is
// never shown narrower than 120 px (brand rule); `markBelow` swaps to the
// symbol alone on screens narrower than that many pixels.

import styles from "./site.module.css";

const RATIO = 458.4 / 100; // the logo's width ÷ height

export default function BrandLogo({
  tone = "dark",
  height = 32,
  markBelow,
  className,
}: {
  tone?: "dark" | "white";
  height?: number;
  /** Show only the symbol on screens narrower than this (px). */
  markBelow?: 350;
  className?: string;
}) {
  const suffix = tone === "white" ? "-white" : "";
  const width = Math.round(height * RATIO);
  return (
    <span className={`${styles.brandLogo} ${markBelow ? styles.brandSwap : ""} ${className ?? ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={styles.brandFull} src={`/brand/opendesk-logo${suffix}.svg`} alt="OpenDesk" width={width} height={height} />
      {markBelow && (
        // eslint-disable-next-line @next/next/no-img-element
        <img className={styles.brandMark} src={`/brand/opendesk-mark${suffix}.svg`} alt="OpenDesk" width={height} height={height} />
      )}
    </span>
  );
}
