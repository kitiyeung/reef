// Text measured in pixels of the font it is drawn in, so lines fit the screens exactly instead of by character count.

/** Advance widths, ASCII 32..126, from @busy-app/busy-lib's font maps (MIT). */
const WIDTHS = {
  small: [
    2, 2, 4, 6, 4, 5, 5, 2, 3, 3, 4, 4, 2, 3, 2, 3, 4, 3, 4, 4, 4, 4, 4, 4, 4, 4, 2, 3, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 2,
    4, 5, 4, 6, 5, 5, 5, 5, 5, 5, 4, 5, 4, 6, 4, 4, 4, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 3, 4, 4, 2, 3, 4, 2, 6, 4, 4, 4, 4, 3, 4,
    3, 4, 4, 6, 4, 4, 4, 4, 2, 4, 5,
  ],
  bold: [
    5, 4, 4, 8, 9, 9, 8, 2, 4, 4, 4, 7, 3, 4, 4, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 2, 3, 5, 7, 5, 7, 10, 7, 7, 7, 7, 6, 6, 7, 7, 5,
    6, 7, 6, 10, 8, 7, 7, 7, 7, 7, 7, 7, 8, 11, 7, 7, 7, 4, 6, 4, 7, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 5, 5, 6, 5, 8, 6, 6, 6, 6, 5, 6,
    6, 6, 7, 8, 7, 6, 6, 5, 4, 5, 6,
  ],
};
export type Font = keyof typeof WIDTHS;

export function widthOf(value: string, font: Font = "small"): number {
  const table = WIDTHS[font];
  let px = 0;
  for (let i = 0; i < value.length; i++) px += table[value.charCodeAt(i) - 32] ?? 4;
  return px;
}

/** Shortens to `px` wide, ending in "~" when cut. */
export function fit(value: string, px: number, font: Font = "small"): string {
  if (widthOf(value, font) <= px) return value;
  let out = value;
  while (out.length > 1 && widthOf(`${out}~`, font) > px) out = out.slice(0, -1);
  return `${out}~`;
}

/** The first of `choices` that fits `px` wide, or the last one cut to fit. */
export function firstFit(choices: string[], px: number, font: Font = "small"): string {
  for (const c of choices) if (widthOf(c, font) <= px) return c;
  return fit(choices[choices.length - 1]!, px, font);
}

/** Word-wraps into at most `lines` lines of `px` wide; the last line ends in "~" when the text is cut. */
export function wrap(value: string, px: number, lines: number): string[] {
  const out: string[] = [];
  const words = value.split(" ");
  let line = "";
  for (let i = 0; i < words.length; i++) {
    const next = line ? `${line} ${words[i]}` : words[i]!;
    if (widthOf(next) <= px || !line) {
      line = next;
      continue;
    }
    if (out.length === lines - 1) {
      // The last line: whatever is left, cut to fit.
      line = `${line} ${words.slice(i).join(" ")}`;
      break;
    }
    out.push(line);
    line = words[i]!;
  }
  if (line) out.push(line);
  return out.map((l) => fit(l, px));
}
