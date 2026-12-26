const STORAGE_KEY = "sudoratio.preset.selected";

function stored(): string | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

// Read once, so a choice in another tab does not change this one.
let last = stored();

/** The preset last shown on the torrents page. Undefined for all of them. */
export const lastPreset = () => last;

export function rememberPreset(id: string | undefined): void {
  last = id;
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable: this tab still remembers it */
  }
}
