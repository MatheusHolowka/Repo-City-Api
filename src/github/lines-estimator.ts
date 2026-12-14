/**
 * Average bytes per source line, by GitHub Linguist language name. Measured
 * on typical open-source code (indentation and comments included); the
 * estimate is meant to rank repositories, not to count lines exactly.
 */
const BYTES_PER_LINE: Readonly<Record<string, number>> = {
  TypeScript: 34,
  JavaScript: 33,
  Python: 33,
  Go: 28,
  Rust: 32,
  Java: 38,
  Kotlin: 36,
  Swift: 34,
  'C#': 36,
  C: 28,
  'C++': 31,
  Ruby: 27,
  PHP: 34,
  Dart: 33,
  Scala: 37,
  Elixir: 30,
  Haskell: 33,
  Lua: 28,
  Shell: 30,
  HTML: 45,
  CSS: 24,
  SCSS: 25,
  Vue: 36,
  Svelte: 36,
  'Jupyter Notebook': 90,
  Markdown: 60,
};

export const DEFAULT_BYTES_PER_LINE = 34;

export interface LanguageSize {
  name: string;
  bytes: number;
}

export function estimateLines(languages: readonly LanguageSize[]): number {
  let lines = 0;
  for (const { name, bytes } of languages) {
    if (bytes > 0)
      lines += bytes / (BYTES_PER_LINE[name] ?? DEFAULT_BYTES_PER_LINE);
  }
  return Math.round(lines);
}
