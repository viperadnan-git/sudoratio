// Theme handling. Default is "dark"; persists choice in localStorage and toggles the
// `dark` class on <html>. An inline script in index.html applies it before
// first paint.

export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "sudoratio.theme";

export function getStoredTheme(): Theme {
  if (typeof localStorage === "undefined") return "dark";
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return v === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function setStoredTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* noop */
  }
}

export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (theme === "dark") root.classList.add("dark");
  else root.classList.remove("dark");
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#000000" : "#e7e7ec");
}
