type Press = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

/** Every shortcut in the app. `aria` is for `aria-keyshortcuts`, `hint` for a `Kbd`. */
export const SHORTCUTS = {
  search: {
    aria: "/ Control+K Meta+K",
    hint: "/",
    matches: (e: Press, typing: boolean) =>
      e.ctrlKey || e.metaKey
        ? e.key.toLowerCase() === "k" && !e.altKey && !e.shiftKey
        : // Shift is allowed: some layouts need it to type a slash.
          e.key === "/" && !typing,
  },
};

/** Runs `action` on the shortcut, unless a dialog or menu is open. Returns the cleanup. */
export function onShortcut(name: keyof typeof SHORTCUTS, action: () => void) {
  const onKey = (e: KeyboardEvent) => {
    const typing =
      e.target instanceof Element &&
      !!e.target.closest("input, textarea, select, [contenteditable]");
    if (
      e.defaultPrevented ||
      !SHORTCUTS[name].matches(e, typing) ||
      document.querySelector(":is([role=dialog], [role=menu])[data-state=open]")
    )
      return;
    e.preventDefault();
    action();
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
