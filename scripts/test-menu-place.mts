/**
 * A <Menu> opens wholly inside the window (components/ui/place.ts placeMenu).
 *
 * Dec 2 2026: on a phone the Actions button of a Collections case wraps to the left of the head,
 * and the menu, which always kept its right edge on the button's, ran off the left of the screen.
 *
 * Run with: npm run test:menu-place
 */
import assert from 'node:assert/strict';
import { placeMenu } from '../components/ui/place.ts';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('ok  ', name); } catch (e: any) { failures++; console.log('FAIL', name, '—', e.message); }
};

const btn = (left: number, top: number, width = 100, height = 36) => ({ left, top, right: left + width, bottom: top + height });
const inside = (p: { top: number; left: number; maxHeight: number }, menu: { width: number; height: number }, view: { width: number; height: number }) => {
  const w = Math.min(menu.width, view.width - 16);
  const h = Math.min(menu.height, p.maxHeight);
  assert.ok(p.left >= 8, `left ${p.left} is past the left edge`);
  assert.ok(p.left + w <= view.width - 8, `right ${p.left + w} is past the right edge of ${view.width}`);
  assert.ok(p.top >= 8, `top ${p.top} is above the window`);
  assert.ok(p.top + h <= view.height - 8, `bottom ${p.top + h} is below the window of ${view.height}`);
};

const desk = { width: 1440, height: 900 };
const phone = { width: 390, height: 664 };
const menu = { width: 260, height: 320 };

check('a desk: a button at the right of the head keeps the menu under it, right edges together', () => {
  const b = btn(1300, 120);
  const p = placeMenu(b, menu, desk);
  assert.equal(p.left + menu.width, b.right);
  assert.equal(p.top, b.bottom + 4);
  inside(p, menu, desk);
});

check('a phone: a button wrapped to the left opens its menu from its left edge, on screen', () => {
  const b = btn(16, 200, 110);
  const p = placeMenu(b, menu, phone);
  assert.equal(p.left, 16);
  inside(p, menu, phone);
});

check('a phone at 160% text: a menu wider than the room either side is held to the window', () => {
  const wide = { width: 360, height: 400 };
  const p = placeMenu(btn(150, 150, 120), wide, phone);
  inside(p, wide, phone);
});

check('a menu wider than the window is as wide as the window allows, from its left margin', () => {
  const huge = { width: 600, height: 200 };
  const p = placeMenu(btn(16, 100), huge, phone);
  assert.equal(p.left, 8);
  inside(p, huge, phone);
});

check('near the bottom with room above, it opens above the button', () => {
  const b = btn(200, 560);
  const p = placeMenu(b, menu, phone);
  assert.equal(p.top + menu.height, b.top - 4);
  inside(p, menu, phone);
});

check('room neither below nor above (a phone at 160% text): it slides over the button and every item shows', () => {
  const long = { width: 270, height: 412 };
  const b = btn(16, 316);
  const p = placeMenu(b, long, phone);
  assert.ok(p.maxHeight >= long.height, `cut to ${p.maxHeight}px of ${long.height}px`);
  assert.equal(p.top + long.height, phone.height - 8);
  inside(p, long, phone);
});

check('taller than the window, it fills the window and scrolls in itself', () => {
  const tall = { width: 260, height: 1200 };
  const p = placeMenu(btn(16, 300), tall, phone);
  assert.equal(p.top, 8);
  assert.equal(p.maxHeight, phone.height - 16);
  inside(p, tall, phone);
});

check('room below: it never opens above just because there is more room up there', () => {
  const b = btn(200, 400);
  const p = placeMenu(b, { width: 200, height: 100 }, desk);
  assert.equal(p.top, b.bottom + 4);
});

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nall passed');
