// A supplier's products/services: stored in one text field, one per line.
// Older free text (a single line) stays one entry.
export function productLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}
