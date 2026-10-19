declare module 'hyphen/en-us' {
  /** Liang hyphenation with the US English TeX patterns. */
  export function hyphenateSync(text: string, options?: { hyphenChar?: string; minWordLength?: number }): string;
}
