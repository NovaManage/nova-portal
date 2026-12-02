/** Where a <Menu> opens (Menu.tsx): plain maths, so a Node test can check it without a browser. */

type Box = { width: number; height: number };
export type Place = { top: number; left: number; maxHeight: number };

/** Room kept between a menu and the window's edge. */
const EDGE = 8;
const GAP = 4;

/**
 * Where a menu opens, kept wholly inside the window. Under its button, its right edge on the
 * button's (the button usually ends a row); if that would run past the left edge, its left
 * edge on the button's instead, and failing both, as far over as the window allows. Below the
 * button if it fits, else above it; if it fits neither (a phone at large text), it slides up
 * over the button as far as it must, so every item still shows. Only a menu taller than the
 * window scrolls inside itself. Tested by scripts/test-menu-place.mts.
 */
export function placeMenu(button: { top: number; bottom: number; left: number; right: number }, menu: Box, view: Box): Place {
  const width = Math.min(menu.width, view.width - 2 * EDGE);
  let left = button.right - width;
  if (left < EDGE) left = button.left;
  left = Math.max(EDGE, Math.min(left, view.width - EDGE - width));
  const room = Math.max(0, view.height - 2 * EDGE);
  const height = Math.min(menu.height, room);
  let top: number;
  if (button.bottom + GAP + height <= view.height - EDGE) top = button.bottom + GAP;
  else if (button.top - GAP - height >= EDGE) top = button.top - GAP - height;
  else top = Math.max(EDGE, view.height - EDGE - height);
  return { top, left, maxHeight: room };
}
