export function withoutCssImportant(value: string): string {
  return value.replace(/\s*!\s*important\s*$/i, '').trim()
}
