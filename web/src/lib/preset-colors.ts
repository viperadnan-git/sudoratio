// Curated swatches for preset color selection. Validated against light + dark mode.
// Slate is `default`-tier; the rest are vivid enough to differentiate at-a-glance.

export interface Swatch {
  hex: string;
  label: string;
}

export const PRESET_SWATCHES: Swatch[] = [
  { hex: "#64748b", label: "Slate" },
  { hex: "#6366f1", label: "Indigo" },
  { hex: "#7c3aed", label: "Violet" },
  { hex: "#0ea5e9", label: "Sky" },
  { hex: "#06b6d4", label: "Cyan" },
  { hex: "#10b981", label: "Emerald" },
  { hex: "#84cc16", label: "Lime" },
  { hex: "#f59e0b", label: "Amber" },
  { hex: "#f97316", label: "Orange" },
  { hex: "#f43f5e", label: "Rose" },
  { hex: "#ec4899", label: "Pink" },
];

export function isHexColor(s: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(s.trim());
}
