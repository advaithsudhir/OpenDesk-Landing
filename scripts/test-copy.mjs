// Real-browser test of Copy for HODO (lib/app/copyReport.ts): copies a
// made-up report from a tap/click, then reads the clipboard back and checks
// the rich text (headings, bold diagnosis) and the plain-text version.
// Desktop and an emulated phone; also the fallback for browsers without
// ClipboardItem. Run with: npm run test:copy

import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium, devices } from "playwright";

const entry = (p) => new URL(p, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const bundle = (
  await build({
    stdin: {
      contents: `
        export { copyReport } from ${JSON.stringify(entry("../lib/app/copyReport.ts"))};
        export { reportSections, reportSectionsHtml, reportSectionsText } from ${JSON.stringify(entry("../lib/report/email.ts"))};
        export { histopathology } from ${JSON.stringify(entry("../config/report-types/index.ts"))};
      `,
      resolveDir: entry("../"),
      loader: "ts",
    },
    bundle: true,
    format: "iife",
    globalName: "Copy",
    write: false,
  })
).outputFiles[0].text;

const PAGE = `<!doctype html><button id="copy" style="width:200px;height:80px">Copy for HODO</button>
<div id="paste" contenteditable="true" style="min-height:100px"></div><script>${bundle}</script>`;

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n      ${String(err.message).split("\n").join("\n      ")}`);
  }
}

async function run(device, { noClipboardItem = false } = {}) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...(device ? devices[device] : {}), permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    await page.route("http://localhost/", (r) => r.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto("http://localhost/");
    await page.evaluate((noItem) => {
      if (noItem) delete window.ClipboardItem;
      const parts = Copy.reportSections(Copy.histopathology, {
        clinical_details: "Swelling, 2 months.",
        nature_of_specimen: "Excision biopsy, right third toe.",
        macroscopy: "Received a grey-white nodule.",
        microscopy: "Cyst lined by squamous epithelium.\nNo atypia.",
        diagnosis: "Epidermal inclusion cyst, right third toe.",
      });
      document.getElementById("copy").onclick = () => {
        window.copied = Copy.copyReport(Copy.reportSectionsHtml(parts), Copy.reportSectionsText(parts));
      };
    }, noClipboardItem);
    await (device ? page.tap("#copy") : page.click("#copy"));
    const how = await page.evaluate(() => window.copied);
    // Read back what a paste would get.
    const clip = await page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const out = {};
      for (const item of items) for (const type of item.types) out[type] = await (await item.getType(type)).text();
      return out;
    });
    // Paste into an editor, like HODO's: the bold diagnosis survives.
    await page.focus("#paste");
    await page.keyboard.press("Control+V");
    const pasted = await page.evaluate(() => document.getElementById("paste").innerHTML);
    return { how, clip, pasted };
  } finally {
    await browser.close();
  }
}

const check = ({ how, clip, pasted }) => {
  assert.equal(how, "rich");
  assert.match(clip["text/html"] ?? "", /<strong>Clinical details<\/strong>/);
  assert.match(clip["text/html"] ?? "", /<strong>Epidermal inclusion cyst, right third toe\.<\/strong>/);
  clip["text/plain"] = (clip["text/plain"] ?? "").replace(/\r\n/g, "\n"); // Windows clipboard line endings
  assert.match(clip["text/plain"] ?? "", /^Clinical details\nSwelling, 2 months\.\n\nNature of specimen/);
  assert.match(clip["text/plain"] ?? "", /Diagnosis\nEpidermal inclusion cyst, right third toe\.$/);
  assert.match(pasted, /<(strong|b)[^>]*>Epidermal inclusion cyst/, "pasted into an editor, the diagnosis is bold");
};

console.log("Copy for HODO");
await test("desktop: rich text with headings and bold diagnosis, plus plain text", async () => check(await run(null)));
await test("phone (emulated Pixel 7, tap): the same", async () => check(await run("Pixel 7")));
await test("older browser without ClipboardItem: the fallback still copies rich text", async () => check(await run(null, { noClipboardItem: true })));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
