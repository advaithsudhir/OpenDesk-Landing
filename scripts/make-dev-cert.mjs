// Makes a self-signed HTTPS certificate for testing on a phone over Wi-Fi
// (npm run dev:phone). Phones only allow the microphone on https pages.
//
//   npm run dev:cert
//
// The certificate covers localhost and this computer's current Wi-Fi
// address(es). Re-run it if the address changes. It is NOT added to any
// trusted list: the phone shows a warning once, which you accept.
// Uses openssl (comes with Git for Windows). Files go in certificates/,
// which git ignores.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { networkInterfaces } from "node:os";

const ips = Object.values(networkInterfaces())
  .flat()
  .filter((n) => n && n.family === "IPv4" && !n.internal && !n.address.startsWith("169.254."))
  .map((n) => n.address);

const candidates = ["openssl", "C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"];
const openssl = candidates.find((c) => {
  try {
    execFileSync(c, ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
});
if (!openssl) {
  console.error("make-dev-cert: openssl not found. Install Git for Windows (it includes openssl) and try again.");
  process.exit(1);
}

if (!existsSync("certificates")) mkdirSync("certificates");
const san = ["DNS:localhost", "IP:127.0.0.1", ...ips.map((ip) => `IP:${ip}`)].join(",");
execFileSync(
  openssl,
  [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "30",
    "-keyout", "certificates/dev-key.pem",
    "-out", "certificates/dev-cert.pem",
    "-subj", "/CN=OpenDesk dev",
    "-addext", `subjectAltName=${san}`,
    "-addext", "extendedKeyUsage=serverAuth",
  ],
  { stdio: ["ignore", "ignore", "inherit"] }
);

console.log(`Made certificates/dev-cert.pem for localhost${ips.length ? `, ${ips.join(", ")}` : ""} (valid 30 days).`);
for (const ip of ips) console.log(`On your phone, open: https://${ip}:3443`);
