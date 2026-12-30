import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabase/server';
import { refusalAny } from '@/lib/permissions/server';
import { portalUrl } from '@/lib/portal-url';

export const dynamic = 'force-dynamic';

/**
 * One street-map tile for the portal's maps (PlaceMap), through the portal (owner, Dec 30 2026: "the map does not show
 * streets"). The browser now asks only the portal, and the server fetches the tile from OpenStreetMap's own tile service,
 * with the identifying name and site its tile policy asks for. CARTO's free tiles were tried first and now answer
 * "API key required" (Dec 30 2026), so they are not used. Only someone who may see a page with a map gets tiles; nothing
 * of theirs is sent on. Tiles are the same for everyone and change rarely, so the browser keeps each for a week, which
 * also keeps the portal's use of OpenStreetMap light.
 */
const SOURCES = [
  (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
];

export async function GET(_req: Request, { params }: { params: Promise<{ z: string; x: string; y: string }> }) {
  const p = await params;
  const z = Number(p.z), x = Number(p.x), y = Number(p.y);
  if (![z, x, y].every(Number.isInteger) || z < 0 || z > 19 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return new NextResponse('Not found', { status: 404 });

  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return new NextResponse('Not signed in', { status: 401 });
  const refused = await refusalAny(sb, [['leasing.brokers.units', 'view'], ['leasing.units.units', 'view']]);
  if (refused) return new NextResponse('Not found', { status: 404 });

  // The tile services ask callers to say who they are (OpenStreetMap's tile policy); no person's details go with it.
  const headers = { 'User-Agent': `NovaPortal/1.0 (+${portalUrl()})`, Referer: portalUrl() };
  const failed: string[] = [];
  for (const src of SOURCES) {
    const url = src(z, x, y);
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      const type = res.headers.get('content-type') ?? '';
      if (res.ok && type.startsWith('image/')) {
        return new NextResponse(await res.arrayBuffer(), { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=604800' } });
      }
      failed.push(`${new URL(url).hostname} ${res.status}`);
    } catch (e: any) {
      failed.push(`${new URL(url).hostname} ${String(e?.name ?? e)}`);
    }
  }
  console.warn('map-tile: no source answered', z, x, y, failed.join('; '));
  return new NextResponse('No tile', { status: 502 });
}
