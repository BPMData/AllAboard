/**
 * First-fit packing for the wrapping toolbars. Each group goes on the first line that still has room for it, so a
 * small group later in the bar fills a gap at the end of an earlier line instead of that space going to waste.
 * Groups keep their usual order within each line, and a group never moves ahead of the ones before it on its line.
 */
export function firstFitLines(widths: readonly number[], lineWidth: number, gap: number): number[] {
  const used: number[] = []; // width taken on each line so far
  return widths.map((w) => {
    const width = Math.min(w, lineWidth); // a group wider than the bar wraps inside itself on a line of its own
    for (let line = 0; line < used.length; line++) {
      if (used[line] + gap + width <= lineWidth) {
        used[line] += gap + width;
        return line;
      }
    }
    used.push(width);
    return used.length - 1;
  });
}
