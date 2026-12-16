'use client';

import { useState } from 'react';
import type { ModuleKey } from '@/lib/permissions/catalog';
import { PAGES, type Page, type Part } from '@/lib/permissions/pages';
import { capFor, type Resolved } from '@/lib/permissions/resolve';
import {
  Badge, Card, CardBody, CardHead, Disclosure, Empty, Icon, Levels, Seg, SettingRow, TextButton, Toolbar, useSticky,
} from '@/components/ui';
import { MODULES, MODULE_LABEL, levelWord, optionsFor } from './perm-view';

/**
 * Every page, grouped by module, each with Edit / View / None (owner, Nov 2026: never side by side, and
 * the parts and actions out of the way). Each module is one folded row saying what it opens ("6 of 8
 * pages · Edit 4 · View 2") and how many settings differ from the role, so the whole list fits on a
 * screen (owner, Dec 16 2026: "easier to edit and not have to scroll so much"); opening a module shows
 * its pages, and with `pickMany`, one row that sets every page of the module at once. Finding a page or
 * showing only what differs opens the modules that hold a match. A page's parts follow it on their own;
 * the detail sits behind one closed "Fine-tune" per page: its parts (each with its one line) and its
 * actions. Used for a person (Permissions › By person, an invitation) and for a role (Roles), so all
 * three read and work the same way.
 *
 * For a person, `differs` marks what is their own setting rather than their role's: it is badged
 * with what the role gives, can be put back to the role, and can be filtered to; a page whose
 * Fine-tune holds a difference says so on its own row. For a role, `isSet` marks a part the role
 * sets apart from its page.
 *
 * A level that can't be had is not offered (a part above its page, an action without the page level
 * it needs, a pay part without Pay and rates): the option says why on hover.
 */
export default function AccessEditor({ levels, pick, pickMany, readOnly, idPrefix, title, sub, roleLevels, roleLabel, differs,
  back, isSet, limited, resetKey }: {
  /** Every key's level as it stands in the draft, before any property limit. */
  levels: Resolved;
  pick: (key: string, level: string) => void;
  /**
   * Several pages at once, [key, level] pairs: offers "Every page in <module>" inside each module. Only for
   * an editor whose `pick` can be called several times in a row (it updates from the latest draft).
   */
  pickMany?: (changes: Array<[string, string]>) => void;
  readOnly: boolean;
  idPrefix: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** A person: what their role alone gives, its name, and which keys are their own. */
  roleLevels?: Resolved; roleLabel?: string; differs?: (key: string) => boolean;
  /** A person: put one key back to what the role gives. */
  back?: (key: string) => void;
  /** A role: whether it sets this part itself rather than letting it follow its page. */
  isSet?: (key: string) => boolean;
  /** Limited to some properties: say where the limit lowers a level. */
  limited?: boolean;
  /** Changing it closes every Fine-tune that was opened (another person or role). */
  resetKey?: string;
}) {
  const [find, setFind] = useState('');
  const [onlyDiff, setOnlyDiff] = useSticky(`${idPrefix}.onlyDiff`, false);

  const own = (k: string) => !!differs?.(k);
  const diffMode = onlyDiff && !!differs;
  const q = find.trim().toLowerCase();
  const filtering = !!q || diffMode;

  const partHit = (x: Part) => (!q || `${x.label} ${x.what}`.toLowerCase().includes(q)) && (!diffMode || own(x.key));
  const partsShown = (p: Page) => filtering ? p.parts.filter(partHit) : p.parts;
  const pageShown = (p: Page) => {
    if (!filtering) return true;
    const hit = !q || `${p.label} ${p.what}`.toLowerCase().includes(q);
    const diff = !diffMode || own(p.key);
    return (hit && diff) || partsShown(p).length > 0;
  };
  const mods = MODULES.map((m) => ({ m, pages: PAGES.filter((p) => p.module === m && pageShown(p)) })).filter((x) => x.pages.length);
  const ownIn = (pages: Page[]) => pages.reduce((n, p) => n + (own(p.key) ? 1 : 0) + p.parts.filter((x) => own(x.key)).length, 0);

  /** The badges beside a page or part: how it differs from the role, and what a property limit does to it. */
  const meta = (k: string, isAction: boolean) => {
    const cap = limited && levels[k]?.level !== 'none' ? capFor(k) : null;
    return (
      <>
        {own(k) && roleLevels && (
          <Badge tone="warn">Differs from {roleLabel ?? 'their role'}: role gives {levelWord(k, roleLevels[k]?.level)}</Badge>
        )}
        {isSet?.(k) && <Badge tone="outline">Set on this role</Badge>}
        {cap && cap !== 'open' && (
          <Badge>{cap === 'none' || isAction ? 'Off while limited to some properties'
            : cap === 'part' ? 'Their properties only, View at most' : 'View at most while limited'}</Badge>
        )}
      </>
    );
  };

  /** The level, and the way back to the role when this person differs from it. */
  const control = (k: string, label: string, locked?: boolean) => (
    <>
      {own(k) && back && (
        <TextButton disabled={readOnly} onClick={() => back(k)}
          aria-label={`${label}: back to the role (${levelWord(k, roleLevels?.[k]?.level)})`}>Back to the role</TextButton>
      )}
      <Levels label={label} options={optionsFor(k, levels)} value={levels[k]?.level ?? 'none'} disabled={readOnly}
        locked={locked && (levels[k]?.level ?? 'none') === 'none'} onChange={(l) => pick(k, l)} />
    </>
  );

  const partRow = (p: Page, x: Part) => (
    <SettingRow key={x.key} sub title={x.label}
      hint={<>{x.what}{x.kind === 'action' && <> Needs {x.needs === 'edit' ? 'Edit' : 'View'} on {p.label}.</>}
        {x.defaultOff && <> Off unless turned on: it doesn&rsquo;t follow the page.</>}
        {x.sensitive && <> Shown only with Pay and rates.</>}</>}
      meta={meta(x.key, x.kind === 'action')}
      control={control(x.key, `${p.label}: ${x.label}`, x.sensitive)} />
  );

  const fineTune = (p: Page) => {
    const shown = partsShown(p);
    const parts = shown.filter((x) => x.kind === 'part');
    const acts = shown.filter((x) => x.kind === 'action');
    const inside = p.parts.filter((x) => own(x.key) || isSet?.(x.key)).length;
    return (
      <Disclosure open={filtering && shown.length > 0 ? true : undefined}
        summary={<>Fine-tune{inside > 0 && <Badge tone={differs ? 'warn' : 'outline'}>
          {inside} {differs ? `differ${inside === 1 ? 's' : ''} from the role` : `set on this role`}</Badge>}</>}>
        <div className="n-setnest">
          {parts.length > 0 && (
            <>
              <span className="n-label">Parts: each follows the page unless set lower</span>
              <div>{parts.map((x) => partRow(p, x))}</div>
            </>
          )}
          {acts.length > 0 && (
            <>
              <span className="n-label">Actions: off unless allowed</span>
              <div>{acts.map((x) => partRow(p, x))}</div>
            </>
          )}
        </div>
      </Disclosure>
    );
  };

  return (
    <Card aria-labelledby={`${idPrefix}-h`}>
      <CardHead id={`${idPrefix}-h`} title={title} sub={sub} />
      <Toolbar>
        <div className="n-search">
          <Icon name="search" />
          <input className="n-input" type="search" placeholder="Find a page or part, e.g. documents" value={find}
            onChange={(e) => setFind(e.target.value)} aria-label="Find a page, part or action" />
        </div>
        {differs && (
          <label className="n-check">
            <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
            Only what differs from the role
          </label>
        )}
      </Toolbar>
      {!mods.length ? (
        <CardBody>
          <Empty title={q ? `No page or part matches “${find}”` : 'Matches the role everywhere'}>
            {q ? 'Try “documents”, “pay” or “cases”.' : 'Nothing is set for them on their own.'}
          </Empty>
        </CardBody>
      ) : (
        <div key={resetKey}>
          {mods.map(({ m, pages }) => {
            const n = differs ? ownIn(pages) : 0;
            const all = PAGES.filter((p) => p.module === m);
            const at = (l: string) => all.filter((p) => (levels[p.key]?.level ?? 'none') === l).length;
            const opens = all.length - at('none');
            const same = ['none', 'view', 'edit'].find((l) => at(l) === all.length) ?? '';
            const name = MODULE_LABEL[m as ModuleKey];
            return (
              <Disclosure row key={m} open={filtering ? true : undefined}
                summary={<span className="n-row between n-grow" id={`${idPrefix}-mod-${m}`}>
                  <span><span className="n-strong">{name}</span>{' '}
                    {n > 0 && <Badge tone="warn">{n} differ{n === 1 ? 's' : ''} from the role</Badge>}</span>
                  <span className="n-sub n-tabular">{opens ? `${opens} of ${all.length} page${all.length === 1 ? '' : 's'}` : 'No page'}
                    {at('edit') > 0 && ` · Edit ${at('edit')}`}{at('view') > 0 && ` · View ${at('view')}`}</span>
                </span>}>
                <section aria-labelledby={`${idPrefix}-mod-${m}`}>
                  {pickMany && !filtering && all.length > 1 && (
                    <SettingRow sub title={`Every page in ${name}`}
                      hint={same ? `Every page is ${levelWord(all[0].key, same)}. Pick another level to set them all; parts follow their page.`
                        : 'The pages differ. Pick a level to set every page to it; parts follow their page.'}
                      control={<Seg label={`Every page in ${name}`} value={same || null} disabled={readOnly}
                        items={[{ key: 'none', label: 'None' }, { key: 'view', label: 'View' }, { key: 'edit', label: 'Edit' }]}
                        onChange={(l) => pickMany(all.filter((p) => (levels[p.key]?.level ?? 'none') !== l).map((p) => [p.key, l]))} />} />
                  )}
                  {pages.map((p) => (
                    <SettingRow key={p.key} title={p.label} hint={p.what} meta={meta(p.key, false)}
                      control={control(p.key, p.label)}
                      more={p.parts.length > 0 && fineTune(p)} />
                  ))}
                </section>
              </Disclosure>
            );
          })}
        </div>
      )}
    </Card>
  );
}
