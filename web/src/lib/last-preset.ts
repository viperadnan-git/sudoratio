const STORAGE_KEY = "sudoratio.preset.selected";

/** The preset last shown on the torrents page. Undefined for all of them. */
export function lastPreset(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function rememberPreset(id: string | undefined): void {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: the URL still holds it on the torrents page */
  }
}
