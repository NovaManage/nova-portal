'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';

/**
 * A map of places, each a pin that can be picked (owner, Dec 30 2026: the units for outside brokers "on a map view too,
 * by town"; then "I want the map to look nicer"). A full-colour street map (CARTO's Voyager tiles, drawn from
 * OpenStreetMap, sharp on a high-density screen), with no map library: the tiles are laid out here from Web Mercator,
 * which is all a pin map needs. Google's maps would need a paid key; these need only their attribution.
 *
 * It opens fitted to every pin, or to `focus` (the ids of a town's pins, say). Zoom with the buttons or the wheel, move
 * it by dragging. A pin carries a short label (a price, a count); the one picked is drawn dark, with `popup` (a short
 * card about it) above it.
 */
export type MapPin = { id: string; lat: number; lng: number; label: string; title: string };

const TILE = 256;
const MIN_Z = 8, MAX_Z = 17;
/* CARTO's Voyager basemap (OpenStreetMap's data in a clear, coloured style), free with its attribution for light use
   such as the broker page; a busier map would move to a paid tile plan. Fetched through the portal
   (app/api/map-tile), never from CARTO in the browser: straight from CARTO, the office's browsers got no streets
   (owner, Dec 30 2026). @2x on sharp screens. */
const TILE_URL = (z: number, x: number, y: number, sharp: boolean) => `/api/map-tile/${z}/${x}/${y}${sharp ? '?r=2' : ''}`;

/** World pixel position at zoom z (Web Mercator). */
function project(lat: number, lng: number, z: number) {
  const s = TILE * 2 ** z;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}

/** The zoom and centre that fit these pins in a box w × h, with a margin. */
function fit(pins: MapPin[], w: number, h: number) {
  if (!pins.length) return { z: 10, cx: project(41.76, -72.68, 10).x, cy: project(41.76, -72.68, 10).y };
  for (let z = Math.min(MAX_Z - 2, 15); z >= MIN_Z; z--) {
    const ps = pins.map((p) => project(p.lat, p.lng, z));
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    if (maxX - minX <= w - 120 && maxY - minY <= h - 100) return { z, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }
  const ps = pins.map((p) => project(p.lat, p.lng, MIN_Z));
  return { z: MIN_Z, cx: ps.reduce((t, p) => t + p.x, 0) / ps.length, cy: ps.reduce((t, p) => t + p.y, 0) / ps.length };
}

export function PlaceMap({ pins, selected, onSelect, focus, label, popup }: {
  pins: MapPin[]; selected?: string | null; onSelect?: (id: string | null) => void;
  /** The pins to fit the map to; every pin when none. Changing it moves the map. */
  focus?: string[] | null; label: string;
  /** A short card about the picked pin, drawn above it on the map. */
  popup?: React.ReactNode;
}) {
  const [sharp, setSharp] = useState(false);
  useEffect(() => { setSharp((window.devicePixelRatio ?? 1) > 1); }, []);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<{ z: number; cx: number; cy: number } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const focusKey = (focus ?? []).join(',');

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Fitted again when the size is first known, and whenever the focus or the pins change.
  const pinKey = pins.map((p) => p.id).join(',');
  useEffect(() => {
    if (!size.w) return;
    const shown = focus?.length ? pins.filter((p) => focus.includes(p.id)) : pins;
    setView(fit(shown.length ? shown : pins, size.w, size.h));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w > 0, focusKey, pinKey]);

  const zoomTo = (dz: number, at?: { x: number; y: number }) => setView((v) => {
    if (!v) return v;
    const z = Math.max(MIN_Z, Math.min(MAX_Z, v.z + dz));
    if (z === v.z) return v;
    const k = 2 ** (z - v.z);
    // Zooming at a point keeps that point under the pointer.
    const ax = at ? v.cx + at.x - size.w / 2 : v.cx, ay = at ? v.cy + at.y - size.h / 2 : v.cy;
    return { z, cx: ax * k - (ax - v.cx), cy: ay * k - (ay - v.cy) };
  });
  // The wheel zooms without scrolling the page; a listener that isn't passive is needed for that.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomTo(e.deltaY < 0 ? 1 : -1, { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.w, size.h]);

  const tiles = useMemo(() => {
    if (!view || !size.w) return [];
    const n = 2 ** view.z;
    const x0 = Math.floor((view.cx - size.w / 2) / TILE), x1 = Math.floor((view.cx + size.w / 2) / TILE);
    const y0 = Math.max(0, Math.floor((view.cy - size.h / 2) / TILE)), y1 = Math.min(n - 1, Math.floor((view.cy + size.h / 2) / TILE));
    const out: Array<{ key: string; src: string; left: number; top: number }> = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const wx = ((x % n) + n) % n;
      out.push({ key: `${view.z}/${x}/${y}`, src: TILE_URL(view.z, wx, y, sharp), left: x * TILE - view.cx + size.w / 2, top: y * TILE - view.cy + size.h / 2 });
    }
    return out;
  }, [view, size.w, size.h, sharp]);

  /* Pins closer than a pin's width are drawn as one, which zooms in on them when picked: neighbouring buildings
     otherwise sat on top of each other (the first look, Dec 30 2026). */
  const placed = useMemo(() => {
    if (!view) return [];
    const at = pins.map((p) => { const q = project(p.lat, p.lng, view.z); return { pin: p, left: q.x - view.cx + size.w / 2, top: q.y - view.cy + size.h / 2 }; })
      .filter((p) => p.left > -80 && p.left < size.w + 80 && p.top > -40 && p.top < size.h + 40);
    const groups: Array<{ members: typeof at; left: number; top: number }> = [];
    for (const p of at) {
      const near = groups.find((g) => Math.abs(g.left - p.left) < 64 && Math.abs(g.top - p.top) < 30);
      if (near) { near.members.push(p); near.left = near.members.reduce((t, m) => t + m.left, 0) / near.members.length; near.top = near.members.reduce((t, m) => t + m.top, 0) / near.members.length; }
      else groups.push({ members: [p], left: p.left, top: p.top });
    }
    return groups.map((g) => g.members.length === 1
      ? { key: g.members[0].pin.id, ids: [g.members[0].pin.id], left: g.left, top: g.top, label: g.members[0].pin.label, title: g.members[0].pin.title }
      : { key: g.members.map((m) => m.pin.id).join('|'), ids: g.members.map((m) => m.pin.id), left: g.left, top: g.top,
          label: `${g.members.length} buildings`, title: `${g.members.length} buildings close together: pick to zoom in` })
      // The one picked is drawn last, so it sits on top of its neighbours.
      .sort((a, b) => Number(a.ids.includes(selected ?? '')) - Number(b.ids.includes(selected ?? '')) || a.top - b.top);
  }, [view, size.w, size.h, pins, selected]);
  /** Zoom to fit a group of pins (at least two zoom steps closer), so they come apart. */
  const openGroup = (ids: string[]) => setView((v) => {
    if (!v) return v;
    const f = fit(pins.filter((p) => ids.includes(p.id)), size.w, size.h);
    const z = Math.min(MAX_Z, Math.max(f.z, v.z + 2));
    const k = 2 ** (z - f.z);
    return { z, cx: f.cx * k, cy: f.cy * k };
  });

  return (
    <div ref={box} className="n-map" role="region" aria-label={label}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button, .n-map-pop')) return;
        if (!view) return;
        drag.current = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
        setView((v) => (v ? { ...v, cx: d.cx - dx, cy: d.cy - dy } : v));
      }}
      onPointerUp={() => {
        // A click on the map itself, not a drag, lets the picked pin go.
        if (drag.current && !drag.current.moved) onSelect?.(null);
        drag.current = null;
      }}>
      <div className="n-map-tiles" aria-hidden="true">
        {tiles.map((t) => <img key={t.key} src={t.src} alt="" draggable={false} className="n-map-tile"
          // A tile that can't load is left blank, not drawn as a broken picture.
          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
          style={{ '--x': `${t.left}px`, '--y': `${t.top}px`, '--s': `${TILE}px` } as React.CSSProperties} />)}
      </div>
      {placed.map((p) => (
        <button key={p.key} type="button" className={`n-map-pin${p.ids.length > 1 ? ' group' : ''}`} title={p.title} aria-label={p.title}
          aria-pressed={p.ids.length === 1 ? p.ids[0] === selected : undefined}
          style={{ '--x': `${p.left}px`, '--y': `${p.top}px` } as React.CSSProperties}
          onClick={() => (p.ids.length > 1 ? openGroup(p.ids) : onSelect?.(p.ids[0] === selected ? null : p.ids[0]))}>{p.label}</button>
      ))}
      {popup && selected && (() => {
        const at = placed.find((p) => p.ids.length === 1 && p.ids[0] === selected);
        if (!at) return null;
        // Below the pin when it is near the top, so the card stays inside the map.
        const below = at.top < size.h * 0.55;
        return <div className={`n-map-pop${below ? ' below' : ''}`} role="dialog" aria-label="The units here"
          style={{ '--x': `${Math.max(150, Math.min(size.w - 150, at.left))}px`, '--y': `${at.top}px` } as React.CSSProperties}>
          <button type="button" className="n-map-pop-close" aria-label="Close" onClick={() => onSelect?.(null)}><Icon name="close" size={14} /></button>
          {popup}
        </div>;
      })()}
      <div className="n-map-zoom">
        <button type="button" className="n-map-btn" aria-label="Zoom in" onClick={() => zoomTo(1)}><Icon name="plus" size={16} /></button>
        <button type="button" className="n-map-btn" aria-label="Zoom out" onClick={() => zoomTo(-1)}><span aria-hidden="true">−</span></button>
      </div>
      <div className="n-map-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
        © <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a></div>
    </div>
  );
}
