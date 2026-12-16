import { useLayoutEffect } from 'react';
import { firstFitLines } from '../../lib/toolbarPacking';

/** The bar's flex items: its children, looking through `display: contents` wrappers and skipping hidden ones. */
function flexItems(bar: Element): HTMLElement[] {
  const items: HTMLElement[] = [];
  for (const child of Array.from(bar.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const display = getComputedStyle(child).display;
    if (display === 'none') continue;
    if (display === 'contents') items.push(...flexItems(child));
    else items.push(child);
  }
  return items;
}

/**
 * Packs a `flex flex-wrap` bar first-fit (see `firstFitLines`) by setting each group's CSS `order`. Pass the
 * bar element (from a callback ref held in state, so a bar that mounts later is still packed). Re-packs when
 * the bar or any group changes size, or groups come and go. Only `order` changes, so packing never resizes anything
 * and can't loop.
 */
export function useFirstFitWrap(bar: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!bar || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observed = new Set<Element>();

    const pack = () => {
      frame = 0;
      const items = flexItems(bar);
      const style = getComputedStyle(bar);
      const lineWidth = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(style.columnGap) || 0;
      if (lineWidth <= 0) return;
      const lines = firstFitLines(
        items.map((el) => el.getBoundingClientRect().width),
        lineWidth,
        gap
      );
      const current = new Set<Element>(items);
      for (const el of observed) {
        if (!current.has(el)) {
          resizeObserver.unobserve(el);
          observed.delete(el);
        }
      }
      items.forEach((el, i) => {
        const order = String(lines[i] * 1000 + i);
        if (el.style.order !== order) el.style.order = order;
        if (!observed.has(el)) {
          observed.add(el);
          resizeObserver.observe(el);
        }
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(pack);
    };

    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(bar);
    // Groups appear and disappear (stamp choices, Clear Mine's confirm, the phone Tools fold).
    const mutationObserver = new MutationObserver(schedule);
    mutationObserver.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    pack();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [bar]);
}
