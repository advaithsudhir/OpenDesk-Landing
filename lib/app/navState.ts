"use client";

// Navigation helpers for the app (browser only).
//  - The Cases list remembers its address (filter and search are in the URL)
//    and scroll position for this tab, so "← Cases" and the Back button
//    return to the same place.
//  - An unsaved-changes guard: while something is being typed, leaving the
//    page (a link, the Back button, refresh or closing the tab) asks first.

import { useEffect, useRef, useState } from "react";

const LIST_URL = "od.cases.url";
const LIST_SCROLL = "od.cases.scroll";

const storage = () => (typeof window !== "undefined" ? window.sessionStorage : null);

/** The Cases list's address with its filter and search, for "← Cases" links. */
export function useListUrl(): string {
  const [url, setUrl] = useState("/app");
  useEffect(() => {
    const saved = storage()?.getItem(LIST_URL);
    if (saved && saved.startsWith("/app")) setUrl(saved);
  }, []);
  return url;
}

/** Builds the list's address from its filter and search (empty parts left out). */
export function listUrlFor(filter: string, query: string): string {
  const p = new URLSearchParams();
  if (filter && filter !== "all") p.set("filter", filter);
  if (query.trim()) p.set("q", query.trim());
  const s = p.toString();
  return s ? `/app?${s}` : "/app";
}

/** The Cases list: keep the address current (without a reload) and remember it. */
export function rememberList(url: string) {
  storage()?.setItem(LIST_URL, url);
  if (typeof window !== "undefined" && window.location.pathname + window.location.search !== url) {
    window.history.replaceState(window.history.state, "", url);
  }
}

/** Saves the list's scroll position while it's open; restores it once when coming back. */
export function useListScroll(ready: boolean) {
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    const y = Number(storage()?.getItem(LIST_SCROLL));
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
  }, [ready]);
  useEffect(() => {
    let t = 0;
    const save = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => storage()?.setItem(LIST_SCROLL, String(Math.round(window.scrollY))), 100);
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => {
      window.removeEventListener("scroll", save);
      window.clearTimeout(t);
    };
  }, []);
}

/* ---------- Unsaved changes ---------- */

export const DISCARD_QUESTION = "Discard unsaved changes?";

/** Whether clicking this link leaves the current page (same-site links to another page). */
export function leavesPage(href: string, current: { origin: string; pathname: string; search: string }): boolean {
  try {
    const u = new URL(href, current.origin);
    if (u.origin !== current.origin) return true;
    return u.pathname !== current.pathname || u.search !== current.search;
  } catch {
    return false;
  }
}

/**
 * While `dirty`, asks "Discard unsaved changes?" before leaving: link
 * clicks anywhere on the page, the Back/Forward buttons, refresh and
 * closing the tab (the browser shows its own wording for those two).
 */
export function useUnsavedChangesGuard(dirty: boolean) {
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!dirty) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      if (!leavesPage(a.href, window.location)) return;
      if (!window.confirm(DISCARD_QUESTION)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    // Back/Forward: an extra history entry for this page, so Back first
    // lands here; then ask, and go back for real only if confirmed.
    const guardState = () => ({ ...(window.history.state ?? {}), __odGuard: true });
    window.history.pushState(guardState(), "", window.location.href);
    const onPopState = () => {
      if (!dirtyRef.current) return;
      if (window.confirm(DISCARD_QUESTION)) {
        dirtyRef.current = false;
        window.history.back();
      } else {
        window.history.pushState(guardState(), "", window.location.href);
      }
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
      // Saved or cancelled while still here: take the extra history entry away again.
      if ((window.history.state as { __odGuard?: boolean } | null)?.__odGuard) window.history.back();
    };
  }, [dirty]);
}
