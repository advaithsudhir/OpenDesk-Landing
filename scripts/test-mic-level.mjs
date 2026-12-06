// Real-browser test of the recording level bar (lib/app/micLevel.ts), with a
// fake microphone fed from a generated WAV file. Nothing leaves the machine.
//
// Chromium runs with mobile-style autoplay rules (audio may only start in a
// tap). Checks, on a desktop and an emulated phone (touch taps):
//   - unlockAudio() in the tap → the bar follows the voice: high while
//     speaking, low in the pauses, from the SAME stream MediaRecorder records;
//   - a quiet voice still moves the bar clearly (the old rms × 4 hardly did);
//   - silence from the start → flat bar and "can't hear you" after 4 s;
//     speech then a long pause → never "can't hear you".
// (Chrome lets audio start once the page uses the microphone, so it can't
// imitate iPhone Safari, which needs the tap itself: the app unlocks audio
// in the tap, with a "Tap to show the sound level" fallback.)
// Run with: npm run test:mic   (needs Playwright's Chromium: npx playwright install chromium)

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium, devices } from "playwright";

const dir = mkdtempSync(join(tmpdir(), "opendesk-mic-"));

/** 16-bit mono WAV. `amp(t)` gives the amplitude (0–1) at time t. */
function wav(file, seconds, amp) {
  const rate = 48000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    // A voice-like mix of tones, switched on and off by amp(t).
    const v = amp(t) * (0.6 * Math.sin(2 * Math.PI * 180 * t) + 0.3 * Math.sin(2 * Math.PI * 360 * t) + 0.1 * Math.sin(2 * Math.PI * 900 * t));
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  writeFileSync(file, buf);
  return file;
}
// "Speech": 0.6 s talking, 0.6 s pause (at a normal speaking level, about −20 dB).
const speech = wav(join(dir, "speech.wav"), 12, (t) => (t % 1.2 < 0.6 ? 0.15 : 0));
// A quiet voice (about −35 dB), e.g. phone held away.
const quiet = wav(join(dir, "quiet.wav"), 12, (t) => (t % 1.2 < 0.6 ? 0.03 : 0));
// One second of speech, then quiet (a long pause while dictating).
const speechThenPause = wav(join(dir, "pause.wav"), 12, (t) => (t < 1 ? 0.15 : 0));
const silence = wav(join(dir, "silence.wav"), 12, () => 0);

const bundle = (
  await build({
    entryPoints: [new URL("../lib/app/micLevel.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")],
    bundle: true,
    format: "iife",
    globalName: "MicLevel",
    write: false,
  })
).outputFiles[0].text;

const PAGE = `<!doctype html><button id="go" style="width:200px;height:80px">Record</button><script>${bundle}</script>`;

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

async function withBrowser(audioFile, device, fn) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${audioFile}`,
      "--autoplay-policy=user-gesture-required", // like phones: audio only from a tap
    ],
  });
  try {
    const context = await browser.newContext({ ...(device ? devices[device] : {}), permissions: ["microphone"] });
    const page = await context.newPage();
    // Served by Playwright itself: localhost counts as a secure origin for getUserMedia.
    await page.route("http://localhost/", (route) => route.fulfill({ contentType: "text/html", body: PAGE }));
    await page.goto("http://localhost/");
    return await fn(page, device ? (sel) => page.tap(sel) : (sel) => page.click(sel));
  } finally {
    await browser.close();
  }
}

/**
 * Taps "Record" (which, like the app, may call unlockAudio in the tap), then
 * — after getUserMedia, outside the tap — records with MediaRecorder and
 * reads the level of the same stream for `ms`.
 */
async function recordAndSample(page, tap, { unlockInTap, ms = 4000, noTap = false }) {
  await page.evaluate((unlock) => {
    document.getElementById("go").onclick = () => {
      if (unlock) MicLevel.unlockAudio();
      window.result = (async () => {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        let bytes = 0;
        recorder.ondataavailable = (e) => (bytes += e.data.size);
        recorder.start(250);
        const meter = MicLevel.createMeter(stream);
        const watch = new MicLevel.NoSoundWatch(4000, performance.now());
        return { stream, recorder, meter, watch, get bytes() { return bytes; } };
      })();
    };
  }, unlockInTap);
  if (noTap) await page.evaluate(() => document.getElementById("go").click()); // not a user gesture
  else await tap("#go");
  return page.evaluate(async (ms) => {
    const r = await window.result;
    const levels = [];
    let quietAt = null;
    const t0 = performance.now();
    await new Promise((done) => {
      const frame = () => {
        const now = performance.now();
        const lv = r.meter.read();
        levels.push(lv);
        if (lv !== null && r.watch.update(lv, now) && quietAt === null) quietAt = now - t0;
        if (now - t0 < ms) requestAnimationFrame(frame);
        else done();
      };
      requestAnimationFrame(frame);
    });
    await new Promise((d) => { r.recorder.onstop = d; r.recorder.stop(); });
    const read = levels.filter((v) => v !== null);
    const state = r.meter.running() ? "running" : "suspended";
    r.meter.stop();
    r.stream.getTracks().forEach((t) => t.stop());
    const sorted = [...read].sort((a, b) => a - b);
    return {
      state,
      frames: levels.length,
      readFrames: read.length,
      high: sorted.length ? sorted[Math.floor(sorted.length * 0.9)] : 0,
      low: sorted.length ? sorted[Math.floor(sorted.length * 0.1)] : 0,
      quietAt,
      recordedBytes: r.bytes,
    };
  }, ms);
}

for (const device of [null, "Pixel 7"]) {
  console.log(device ? `Phone (emulated ${device}, touch taps)` : "Desktop");

  await test("unlocked in the tap: the bar moves with speech and drops in the pauses, from the recorded stream", () =>
    withBrowser(speech, device, async (page, tap) => {
      const r = await recordAndSample(page, tap, { unlockInTap: true });
      assert.equal(r.state, "running");
      assert.ok(r.frames > 60, `animation kept running (${r.frames} frames)`);
      assert.ok(r.high > 0.5, `speaking reads high (${r.high.toFixed(2)})`);
      assert.ok(r.low < 0.15, `pauses read low (${r.low.toFixed(2)})`);
      assert.equal(r.quietAt, null, "no 'can't hear you' while speaking");
      assert.ok(r.recordedBytes > 0, "MediaRecorder recorded the same stream");
    }));

  await test("a quiet voice still moves the bar clearly (old formula: barely)", () =>
    withBrowser(quiet, device, async (page, tap) => {
      const r = await recordAndSample(page, tap, { unlockInTap: true });
      assert.ok(r.high > 0.35, `quiet speech reads ${r.high.toFixed(2)}`);
      assert.equal(r.quietAt, null, "a quiet voice isn't \"can't hear you\"");
    }));

  await test("speech, then a long pause: never 'can't hear you'", () =>
    withBrowser(speechThenPause, device, async (page, tap) => {
      const r = await recordAndSample(page, tap, { unlockInTap: true, ms: 7000 });
      assert.ok(r.high > 0.5, "the speech was heard");
      assert.equal(r.quietAt, null);
    }));

  await test("silence from the start: flat bar, and 'can't hear you' after 4 seconds", () =>
    withBrowser(silence, device, async (page, tap) => {
      const r = await recordAndSample(page, tap, { unlockInTap: true, ms: 5000 });
      assert.equal(r.state, "running");
      assert.ok(r.high < 0.05, `flat (${r.high.toFixed(2)})`);
      assert.ok(r.quietAt !== null && r.quietAt >= 3900 && r.quietAt < 4600, `warned at ${Math.round(r.quietAt)} ms`);
    }));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
