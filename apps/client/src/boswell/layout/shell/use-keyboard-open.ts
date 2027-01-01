// BoswellOS layout (AGPL-3.0). Is the phone's on-screen keyboard up?
import { useEffect, useState } from "react";

const NOT_TYPED_IN = new Set([
  "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);
// Browser bars that slide away are shorter than this; every phone keyboard is taller.
const MIN_KEYBOARD_PX = 150;

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement) return !NOT_TYPED_IN.has(el.type);
  if (el instanceof HTMLTextAreaElement) return true;
  return !!el.closest('[contenteditable="true"], [contenteditable=""]');
}

/** Browsers don't say it outright: something is being typed in and the screen got much shorter. */
export function useKeyboardOpen(enabled = true): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setOpen(false);
      return;
    }
    const view = window.visualViewport;
    // Some browsers shrink the window as well, so remember the tallest it was at this width.
    let width = window.innerWidth;
    let tallest = window.innerHeight;

    const check = () => {
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, window.innerHeight);
      // Times the scale, so zooming in with two fingers doesn't look like a keyboard.
      const visible = view ? view.height * view.scale : window.innerHeight;
      setOpen(isTyping(document.activeElement) && tallest - visible > MIN_KEYBOARD_PX);
    };

    check();
    view?.addEventListener("resize", check);
    window.addEventListener("resize", check);
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", check);
    return () => {
      view?.removeEventListener("resize", check);
      window.removeEventListener("resize", check);
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", check);
    };
  }, [enabled]);

  return open;
}
