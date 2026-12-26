/** Splits `text` around the words of `search`, as the server matches them. Odd entries are matches. */
export function splitMatches(text: string, search: string): string[] {
  const words = search
    .split(/\s+/)
    .filter(Boolean)
    // Longest first, so "ubuntu" wins over "ub".
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
  return words.length
    ? text.split(new RegExp(`(${words.join("|")})`, "giu"))
    : [text];
}
