/** "1-3, 5" becomes [[0,1,2],[4]]. */
export function parseRanges(text: string, pageCount: number): number[][] {
  return text.split(",").map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part);
    const from = Number(m?.[1]), to = Number(m?.[2] ?? m?.[1]);
    if (!m || from < 1 || to < from || to > pageCount) throw new Error(`"${part}" is not a page range between 1 and ${pageCount}.`);
    return Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
  });
}
