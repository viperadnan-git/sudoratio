const STORAGE_KEY = "sudoratio.preset.selected";

/** The preset last shown on the torrents page, or "all". */
export function lastPreset(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "all";
  } catch {
    return "all";
  }
}

export function rememberPreset(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* storage unavailable: the URL still holds it on the torrents page */
  }
}
