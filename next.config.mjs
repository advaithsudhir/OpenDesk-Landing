/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets a phone on the same Wi-Fi use the dev server (npm run dev:phone).
  // Development only; it has no effect on production builds.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],

  // Never index the app, the internal console or account pages.
  async headers() {
    const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [
      { source: "/internal/:path*", headers: noindex },
      { source: "/internal", headers: noindex },
      { source: "/app/:path*", headers: noindex },
      { source: "/account/:path*", headers: noindex },
    ];
  },
};

export default nextConfig;
