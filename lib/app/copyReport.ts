// Copy for HODO: puts the report on the clipboard as rich text (headings and
// bold diagnosis survive pasting into another editor) with a plain-text
// version alongside. Call it from a tap or click.

/** Returns "rich" or "plain" for what was copied; throws if nothing could be copied. */
export async function copyReport(html: string, text: string): Promise<"rich" | "plain"> {
  // 1. Modern browsers (Chrome, Edge, Safari, Firefox 127+): both formats at once.
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
      return "rich";
    }
  } catch {
    // fall through
  }
  // 2. Older browsers: copy a hidden, selected copy of the report (keeps formatting).
  if (copyWithSelection(html, text)) return "rich";
  // 3. Plain text only.
  await navigator.clipboard.writeText(text);
  return "plain";
}

function copyWithSelection(html: string, text: string): boolean {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  holder.setAttribute("aria-hidden", "true");
  Object.assign(holder.style, { position: "fixed", left: "-10000px", top: "0", whiteSpace: "pre-wrap" });
  document.body.appendChild(holder);
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/html", html);
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
  };
  document.addEventListener("copy", onCopy);
  try {
    const range = document.createRange();
    range.selectNodeContents(holder);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", onCopy);
    window.getSelection()?.removeAllRanges();
    holder.remove();
  }
}
