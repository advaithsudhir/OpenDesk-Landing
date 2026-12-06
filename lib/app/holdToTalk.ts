"use client";

// Hold-to-talk on computers: hold a key (Space by default, or any key the
// doctor sets, e.g. a USB foot pedal that types a key) to record, release
// to process. The key is a setting of this computer (localStorage).

import { useEffect, useRef, useState } from "react";
import { unlockAudio } from "./micLevel";

const STORAGE_KEY = "opendesk.holdToTalkKey";
export const DEFAULT_HOLD_KEY = "Space";

export function getHoldKey(): string {
  if (typeof window === "undefined") return DEFAULT_HOLD_KEY;
  return window.localStorage.getItem(STORAGE_KEY) || DEFAULT_HOLD_KEY;
}

export function setHoldKey(code: string) {
  window.localStorage.setItem(STORAGE_KEY, code);
}

/** "Space", "F13", "Key P" → a readable name. */
export function keyLabel(code: string): string {
  if (code === "Space") return "Space bar";
  if (code.startsWith("Key")) return `${code.slice(3)} key`;
  if (code.startsWith("Digit")) return `${code.slice(5)} key`;
  return code;
}

/** True when the doctor is typing, so keys must be left alone. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/**
 * Calls onPress when the hold key goes down (not while typing, not on
 * auto-repeat) and onRelease when it comes up. Off when `enabled` is false.
 */
export function useHoldToTalk(enabled: boolean, onPress: () => void, onRelease: () => void) {
  const [code, setCode] = useState(DEFAULT_HOLD_KEY);
  const held = useRef(false);
  const press = useRef(onPress);
  const release = useRef(onRelease);
  press.current = onPress;
  release.current = onRelease;

  useEffect(() => setCode(getHoldKey()), []);

  useEffect(() => {
    if (!enabled) return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== code || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault(); // Space would otherwise scroll or press a focused button
      if (held.current) return;
      held.current = true;
      unlockAudio(); // during the key press, so the level bar can run
      press.current();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== code || !held.current) return;
      e.preventDefault();
      held.current = false;
      release.current();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [enabled, code]);

  return code;
}
