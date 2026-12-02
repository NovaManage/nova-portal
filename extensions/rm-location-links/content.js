// Nova – Rent Manager Location Links
// A portal link like  https://redev.rmx.rentmanager.com/#/tenants/482/details?novaLoc=12
// switches the Rent Manager session to location 12 (if it isn't already there),
// clears Rent Manager's location cache the same way its own Change Location dialog does,
// then opens the tenant without the novaLoc parameter.
(function () {
  const PARAM = 'novaLoc';
  const LOOP_KEY = 'novaLocSwitchAttempt';

  function parseHash(hash) {
    const h = hash || '';
    const q = h.indexOf('?');
    if (q < 0) return null;
    const params = new URLSearchParams(h.slice(q + 1));
    const raw = params.get(PARAM);
    if (!raw) return null;
    const target = Number(raw);
    params.delete(PARAM);
    const rest = params.toString();
    const cleanHash = h.slice(0, q) + (rest ? '?' + rest : '');
    return { target: Number.isInteger(target) && target > 0 ? target : null, cleanHash };
  }

  function cleanUrl(cleanHash) {
    return location.origin + location.pathname + location.search + cleanHash;
  }

  function banner(text, isError) {
    const show = () => {
      let el = document.getElementById('nova-loc-banner');
      if (!el) {
        el = document.createElement('div');
        el.id = 'nova-loc-banner';
        el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;padding:10px 16px;' +
          'font:14px/1.4 Segoe UI,Arial,sans-serif;color:#fff;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.25)';
        (document.body || document.documentElement).appendChild(el);
      }
      el.style.background = isError ? '#b3261e' : '#1f4e79';
      el.textContent = text;
      if (isError) setTimeout(() => el.remove(), 10000);
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true });
  }

  async function currentLocation() {
    const r = await fetch('/api/ExpressSessionInformation/SessionStatus', {
      credentials: 'include', headers: { Accept: 'application/json' }
    });
    if (!r.ok) return null; // not logged in: let Rent Manager show its login page
    const j = await r.json();
    return typeof j.LocationID === 'number' ? j.LocationID : null;
  }

  function clearRmCache() {
    // Mirrors what Rent Manager does after its own Change Location call.
    try { localStorage.clear(); } catch (e) {}
    return new Promise(resolve => {
      try {
        const req = indexedDB.open('RMX');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('IDBLocalStorage')) { db.close(); return resolve(); }
          const tx = db.transaction('IDBLocalStorage', 'readwrite');
          tx.objectStore('IDBLocalStorage').clear();
          tx.oncomplete = tx.onerror = tx.onabort = () => { db.close(); resolve(); };
        };
        req.onerror = req.onblocked = () => resolve();
      } catch (e) { resolve(); }
    });
  }

  async function handle(atStart) {
    const parsed = parseHash(location.hash);
    if (!parsed) return;
    const { target, cleanHash } = parsed;

    if (!target) {
      history.replaceState(null, '', cleanUrl(cleanHash));
      return;
    }

    let current;
    try { current = await currentLocation(); } catch (e) { current = null; }
    if (current === null) return; // logged out: after login Rent Manager returns here and we run again

    if (current === target) {
      sessionStorage.removeItem(LOOP_KEY);
      history.replaceState(null, '', cleanUrl(cleanHash));
      return;
    }

    // Loop guard: never try the same switch twice in a row.
    const attemptKey = target + '|' + cleanHash;
    let prev = null;
    try { prev = JSON.parse(sessionStorage.getItem(LOOP_KEY) || 'null'); } catch (e) {}
    if (prev && prev.k === attemptKey && Date.now() - prev.t < 15000) {
      sessionStorage.removeItem(LOOP_KEY);
      banner('Could not switch Rent Manager to location ' + target + '. Check that your user has access to that location.', true);
      history.replaceState(null, '', cleanUrl(cleanHash));
      return;
    }
    sessionStorage.setItem(LOOP_KEY, JSON.stringify({ k: attemptKey, t: Date.now() }));

    if (atStart) { try { window.stop(); } catch (e) {} }
    banner('Switching Rent Manager location…');

    let ok = false;
    try {
      const r = await fetch('/api/ExpressAuthentication/ChangeLocation?locationID=' + encodeURIComponent(target), {
        method: 'POST', credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' }
      });
      ok = r.ok;
    } catch (e) { ok = false; }

    if (!ok) {
      sessionStorage.removeItem(LOOP_KEY);
      banner('Could not switch Rent Manager to location ' + target + '. Check that your user has access to that location.', true);
      history.replaceState(null, '', cleanUrl(cleanHash));
      if (atStart) location.reload();
      return;
    }

    await clearRmCache();
    // Keep the loop-guard key until the reloaded page confirms the new location.
    location.replace(cleanUrl(cleanHash));
    location.reload();
  }

  handle(true);
  window.addEventListener('hashchange', () => handle(false));
})();
