'use client';

/**
 * One long page in sections, with the list of sections beside it to jump to (owner, Nov 23 2026:
 * Payroll setup as "one long running page with sections on the side to jump to"). The list stays in
 * view while the page scrolls and marks the section on screen; on a tablet or phone it sits above
 * the sections as a row of links. Each section has an address of its own (#id), so a link from
 * anywhere lands on it.
 */

import { useEffect, useState } from 'react';

export type SectionGroup = { title: string; items: { id: string; label: string; count?: number | string | null }[] };

export function Sections({ groups, label = 'On this page', children }: { groups: SectionGroup[]; label?: string; children: React.ReactNode }) {
  const ids = groups.flatMap((g) => g.items.map((i) => i.id));
  const [on, setOn] = useState<string | null>(ids[0] ?? null);
  useEffect(() => {
    /* The section on screen is the last one whose head has passed the top third of the window. */
    const look = () => {
      let cur: string | null = ids[0] ?? null;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top < window.innerHeight / 3) cur = id;
      }
      setOn(cur);
    };
    look();
    window.addEventListener('scroll', look, { passive: true });
    return () => window.removeEventListener('scroll', look);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join('|')]);
  /* A link to #section from another page lands after the page has drawn. */
  useEffect(() => {
    const h = decodeURIComponent(window.location.hash.slice(1));
    if (h && ids.includes(h)) setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: 'start' }), 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="n-sections">
      <nav className="n-sections-nav" aria-label={label}>
        {groups.filter((g) => g.items.length).map((g) => (
          <div key={g.title} className="n-sections-group">
            <div className="n-sections-title">{g.title}</div>
            <ul>
              {g.items.map((i) => (
                <li key={i.id}>
                  <a href={`#${i.id}`} className="n-sections-link" aria-current={on === i.id ? 'location' : undefined}
                    onClick={() => setOn(i.id)}>
                    <span>{i.label}</span>
                    {i.count != null && i.count !== '' && <span className="n-sections-count">{i.count}</span>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="n-sections-main">{children}</div>
    </div>
  );
}

/** One section of a `Sections` page (core `Section` is a titled group inside a page): its title (an h2), a line under it, its actions, then its content. */
export function PageSection({ id, title, sub, actions, children }: {
  id: string; title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section id={id} className="n-section" aria-labelledby={`${id}-title`}>
      <header className="n-section-head">
        <div className="n-stack tight">
          <h2 id={`${id}-title`} className="n-h2">{title}</h2>
          {sub && <p className="n-sub n-measure n-m0">{sub}</p>}
        </div>
        {actions && <div className="n-row">{actions}</div>}
      </header>
      {children}
    </section>
  );
}
