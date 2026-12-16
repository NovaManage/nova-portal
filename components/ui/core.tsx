/**
 * The design system's presentational parts. No hooks, so server and client pages both
 * use them. Interactive parts (tables that sort, drawers, menus) live in their own files.
 * Every part draws with the `n-` classes in app/styles/system.css; see DESIGN.md.
 */
import { Fragment } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import { fmtMoney } from './format';

type Children = { children?: React.ReactNode };
const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ------------------------------------------------------------------ Money */
/** A money figure: mono, tabular, negatives in brackets, $0.00 for zero. */
export function Money({ value, whole, missing, sign, className }: {
  value: number | string | null | undefined; whole?: boolean; missing?: string; sign?: boolean; className?: string;
}) {
  return <span className={cx('n-tabular', className)}>{fmtMoney(value, { whole, missing, sign })}</span>;
}

/* ----------------------------------------------------------------- Button */
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet-danger';
type BtnSize = 'sm' | 'md' | 'lg';
const btnClass = (variant: BtnVariant = 'secondary', size: BtnSize = 'md', block?: boolean, icon?: boolean, extra?: string) =>
  cx('n-btn', variant !== 'secondary' && variant, size !== 'md' && size, block && 'block', icon && 'icon', extra);

/** A button. One `primary` per screen: the main action. `busy` keeps its size and shows it is working. */
export function Button({ variant, size, block, icon, busy, className, children, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: BtnSize; block?: boolean; icon?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...rest} className={btnClass(variant, size, block, icon, className)}
      data-busy={busy ? 'true' : undefined} aria-busy={busy || undefined} disabled={rest.disabled || busy}>
      {children}
    </button>
  );
}

/** A link that looks like a button (it goes somewhere rather than doing something). */
export function LinkButton({ href, variant, size, block, className, children, ...rest }:
  Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string; variant?: BtnVariant; size?: BtnSize; block?: boolean }) {
  return <Link href={href} {...rest} className={btnClass(variant, size, block, false, className)}>{children}</Link>;
}

/* ------------------------------------------------------------ Badge, Mark */
export type Tone = 'neutral' | 'ok' | 'warn' | 'stop' | 'info' | 'gold' | 'plum' | 'teal' | 'rose' | 'slate' | 'outline';
/** A short state or category word. State colours (ok/warn/stop) mean state, never category. */
/** `mute` is accepted as `neutral` (older pages and BarList say mute for "nothing to say"). */
export function Badge({ tone = 'neutral', children, className }: Children & { tone?: Tone | 'mute'; className?: string }) {
  const t = tone === 'mute' ? 'neutral' : tone;
  return <span className={cx('n-badge', t !== 'neutral' && t, className)}>{glue(children)}</span>;
}
/** A count beside a label: amber when it is work waiting, quiet otherwise. */
export function Count({ n, tone = 'warn', label }: { n: number; tone?: 'warn' | 'quiet' | 'stop'; label?: string }) {
  return <span className={cx('n-count', tone !== 'warn' && tone)} aria-label={label ?? `${n}`}>{n}</span>;
}
/** Every mark carries a shape that says what it means, never a plain dot (the owner, Nov 18 2026):
 *  done ✓ (green) · now: its step number, or → for "this one next" (ink) · today: a clock, due today
 *  (amber) · attention ! (amber) · blocked ! (brick, late) · todo: its number in an outline · locked: a lock. */
export type MarkState = 'done' | 'now' | 'today' | 'attention' | 'blocked' | 'todo' | 'locked';
/** The small shape that carries a state: done (green tick), now (ink), attention, blocked, not yet, locked. */
export function Mark({ state, children, label }: Children & { state: MarkState; label?: string }) {
  const inner = children ?? (state === 'done' ? <Icon name="check" size={11} strokeWidth={2.4} />
    : state === 'locked' ? <Icon name="lock" size={11} strokeWidth={2} />
    : state === 'now' ? <Icon name="arrowRight" size={11} strokeWidth={2.4} />
    : state === 'today' ? <Icon name="clock" size={11} strokeWidth={2.2} />
    : state === 'blocked' || state === 'attention' ? '!' : null);
  return <span className={cx('n-mark', state)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>{inner}</span>;
}

/** Glues every " · " in a plain string to the word before it (a non-breaking space), so a phone never
 *  starts a line with the separator. The parts below run their text through it, so a line built
 *  elsewhere (Home's queue, a module's status) keeps the rule too. Anything else passes through. */
export function glue(t: React.ReactNode): React.ReactNode {
  return typeof t === 'string' ? t.replace(/ +·/g, '\u00a0·') : t;
}

/** Items in a line joined by " · " (buttons, links, figures). Each item keeps its trailing dot with it, so
 *  the line breaks only after a dot, never before one: next to a button the browser may break even at a
 *  non-breaking space ("· January 2027 $9,000" started a line on a phone, Nov 18 2026). */
/** An item and its trailing dot. In text, the item's last few letters and the dot are one unbreakable
 *  piece, so even an item longer than the line (a long name broken to fit) never leaves the dot alone
 *  at the start of a line. */
function withDot(x: React.ReactNode): React.ReactNode {
  if (typeof x !== 'string') return <>{x}{'\u00a0·'}</>;
  const m = x.match(/^([\s\S]*?)(\S{0,12})$/)!;
  return <>{m[1]}<span className="n-nowrap">{m[2]}{'\u00a0·'}</span></>;
}
export function Joined({ items }: { items: Array<React.ReactNode | null | false | undefined> }) {
  const xs = items.filter((x) => x != null && x !== false && x !== '');
  return <>{xs.map((x, i) => (
    <Fragment key={i}>
      <span className="n-joined">{i < xs.length - 1 ? withDot(x) : x}</span>{i < xs.length - 1 && ' '}
    </Fragment>
  ))}</>;
}

/* -------------------------------------------------------------------- Card */
export function Card({ children, className, clip, as: As = 'section', ...rest }: Children & {
  className?: string; clip?: boolean; as?: 'section' | 'div' | 'article' | 'aside';
} & React.HTMLAttributes<HTMLElement>) {
  return <As {...rest} className={cx('n-card', clip && 'clip', className)}>{children}</As>;
}
/** A card's head: its title (h2), an optional line under it, and actions on the right. */
export function CardHead({ title, sub, actions, plain, id, level = 2 }: {
  title: React.ReactNode; sub?: React.ReactNode; actions?: React.ReactNode; plain?: boolean; id?: string; level?: 2 | 3;
}) {
  const H = level === 3 ? 'h3' : 'h2';
  return (
    <div className={cx('n-card-head', plain && 'plain')}>
      <div className="n-grow"><H id={id}>{title}</H>{sub && <div className="n-sub">{sub}</div>}</div>
      {actions && <div className="n-row">{actions}</div>}
    </div>
  );
}
export function CardBody({ children, flush }: Children & { flush?: boolean }) {
  return <div className={cx('n-card-body', flush && 'flush')}>{children}</div>;
}
export function CardFoot({ children }: Children) { return <div className="n-card-foot">{children}</div>; }
/** A heading band inside a card for a group of rows. */
export function Band({ children }: Children) { return <div className="n-band">{children}</div>; }
/** Label-over-value pairs. */
export function DL({ items, className }: { items: Array<{ label: React.ReactNode; value: React.ReactNode; mono?: boolean } | null | false>; className?: string }) {
  return (
    <dl className={cx('n-dl', className)}>
      {items.filter(Boolean).map((it, i) => it && (
        <div key={i}><dt>{glue(it.label)}</dt><dd className={it.mono ? 'n-tabular' : undefined}>{glue(it.value)}</dd></div>
      ))}
    </dl>
  );
}

/* ----------------------------------------------------------------- Figures */
export type FigureItem = {
  label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode;
  /** A word rather than a number (e.g. "Escrow"). */
  word?: boolean; tone?: 'stop' | 'warn';
  /** Opens a page: shown with an arrow. */
  href?: string;
  /** Filters the list below: shown pressed when in force. */
  onClick?: () => void; pressed?: boolean;
};
/** The figure rail: a row of key figures in one white strip, split by hairlines. */
export function Figures({ items, label }: { items: Array<FigureItem | null | false>; label?: string }) {
  return (
    <div className="n-figures" role="group" aria-label={label}>
      {items.filter(Boolean).map((f, i) => {
        const it = f as FigureItem;
        const inner = (
          <>
            <span className="n-figure-label">{glue(it.label)}</span>
            <span className={cx('n-figure-value', it.word && 'word')}>{glue(it.value)}</span>
            {it.sub && <span className="n-figure-sub">{glue(it.sub)}</span>}
          </>
        );
        const cls = cx('n-figure', it.tone);
        if (it.href) return <Link key={i} href={it.href} className={cls}>{inner}</Link>;
        if (it.onClick) return <button key={i} type="button" className={cls} aria-pressed={!!it.pressed} onClick={it.onClick}>{inner}</button>;
        return <div key={i} className={cls}>{inner}</div>;
      })}
    </div>
  );
}
/** A key figure on its own card, optionally with a meter (a share of a whole). */
export function Kpi({ label, value, sub, meter, word }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; meter?: number; word?: boolean }) {
  return (
    <div className="n-kpi">
      <div className="n-kpi-label">{glue(label)}</div>
      <div className={cx('n-kpi-value', word && 'word')}>{value}</div>
      {meter != null && <div className="n-meter" role="img" aria-label={`${Math.round(meter)}%`}><span style={{ '--w': `${Math.max(0, Math.min(100, meter))}%` } as React.CSSProperties} /></div>}
      {sub && <div className="n-kpi-sub">{glue(sub)}</div>}
    </div>
  );
}

/* ------------------------------------------------------------- Alert, Empty */
/** A message in the page: what is wrong (or right), and the way to deal with it. */
export function Alert({ tone = 'info', title, children, action, role, slim, tools }: Children & {
  tone?: 'stop' | 'warn' | 'ok' | 'info' | 'neutral'; title?: React.ReactNode;
  action?: { href?: string; label: string; onClick?: () => void }; role?: 'alert' | 'status';
  /** One line inside a card: the title alone, the rest (`children`) opened by clicking it. */
  slim?: boolean;
  /** A real button (or two) at the right of a slim alert, for the one thing to do about it. */
  tools?: React.ReactNode;
}) {
  const mark: MarkState | null = tone === 'stop' ? 'blocked' : tone === 'warn' ? 'attention' : tone === 'ok' ? 'done' : null;
  if (slim) return (
    <div className={cx('n-alert slim', tone !== 'neutral' && tone)} role={role ?? (tone === 'stop' ? 'alert' : undefined)}>
      {mark && <Mark state={mark} />}
      <div className="n-alert-body">{children
        ? <details className="n-alert-more"><summary className="n-alert-title">{title}</summary><div className="n-alert-detail">{children}</div></details>
        : <div className="n-alert-title">{title}</div>}</div>
      {tools && <div className="n-alert-tools">{tools}</div>}
    </div>
  );
  return (
    <div className={cx('n-alert', tone !== 'neutral' && tone)} role={role ?? (tone === 'stop' ? 'alert' : undefined)}>
      {mark && <Mark state={mark} />}
      <div className="n-alert-body">{title && <div className="n-alert-title">{title}</div>}{children}</div>
      {action && (action.href
        ? <Link href={action.href} className="n-alert-action">{action.label} &rarr;</Link>
        : <button type="button" className="n-link n-alert-action" onClick={action.onClick}>{action.label}</button>)}
    </div>
  );
}
/** Nothing to show: say so, say why if it helps, and offer the next step. */
export function Empty({ title, children, action, ok }: Children & { title: React.ReactNode; action?: React.ReactNode; ok?: boolean }) {
  return (
    <div className={cx('n-empty', ok && 'ok')} role="status">
      <div className="n-empty-title">{title}</div>
      {children && <div className="n-empty-line">{children}</div>}
      {action && <div className="n-empty-action">{action}</div>}
    </div>
  );
}
/** Loading placeholders in the shape of what is coming. */
export function Skeleton({ lines = 3, block }: { lines?: number; block?: boolean }) {
  if (block) return <span className="n-skel block" aria-hidden="true" />;
  return (
    <div className="n-stack tight" aria-hidden="true">
      <span className="n-skel title" />
      {Array.from({ length: lines }, (_, i) => <span key={i} className="n-skel line" style={{ '--w': `${92 - i * 11}%` } as React.CSSProperties} />)}
    </div>
  );
}

/* ------------------------------------------------------------ Page parts */
/**
 * The page templates (DESIGN.md, "Page templates at every width"). Each says how a page uses
 * the screen from a phone to an ultrawide:
 * - `list`: a register or queue across the full width (table, toolbar, figures).
 * - `detail`: one record, main column with Needs attention and actions beside it.
 * - `beside`: a record with its register beside it (RegList folds away on a laptop).
 * - `dashboard`: the work on the left, key figures beside it.
 * - `flow`: long work with gates, the map of steps beside the step in hand.
 * - `form`: settings and setup at reading width; `wide` lets its cards sit side by side.
 * - `reading`: long text (a letter, an explanation) at its measure.
 */
export type PageTemplate = 'list' | 'detail' | 'beside' | 'dashboard' | 'flow' | 'form' | 'reading';
/** Every page's root. `template` is required on every page (npm run check:design). */
export function Page({ children, className, label, template }: Children & { className?: string; label?: string; template?: PageTemplate }) {
  return <div className={cx('n-page', className)} aria-label={label} data-template={template}>{children}</div>;
}
export function Crumbs({ items, label = 'Breadcrumb', back }: {
  items: Array<{ label: React.ReactNode; href?: string }>; label?: string;
  /** The way back to where the person came from, when it is not the page above ("← Back to Step 2 of the
   *  run"): at the end of the crumbs' own row, after a hairline, so it never floats alone across the page. */
  back?: { label: React.ReactNode; href: string };
}) {
  return (
    <nav className="n-crumbs" aria-label={label}>
      {items.map((c, i) => (
        <span key={i} className="n-crumb">
          {i > 0 && <span className="sep" aria-hidden="true">/</span>}
          {c.href ? <Link href={c.href}>{c.label}</Link> : <span aria-current={i === items.length - 1 ? 'page' : undefined}>{c.label}</span>}
        </span>
      ))}
      {back && <Link className="n-crumbs-back" href={back.href}><span aria-hidden="true">&larr; </span>{back.label}</Link>}
    </nav>
  );
}
/**
 * The head of a page: crumbs, the title (with an optional status badge), one plain line,
 * and on the right either the record's key value (with its term) or the page's actions.
 */
export function PageHead({ crumbs, back, title, badge, lede, short, value, term, actions, display }: {
  crumbs?: Array<{ label: React.ReactNode; href?: string }>;
  /** A way back that is not the crumb above (Crumbs `back`): drawn in the crumbs' row. */
  back?: { label: React.ReactNode; href: string };
  title: React.ReactNode; badge?: React.ReactNode;
  /** One sentence, or a list of lines each kept on its own line (a record's who · where, then what it
   *  covers), so a phone never runs them together into one wrapped line. */
  lede?: React.ReactNode | React.ReactNode[];
  /** A shorter lede for a phone, shown there in place of `lede` so the work starts in the first screen. */
  short?: React.ReactNode;
  value?: React.ReactNode; term?: React.ReactNode; actions?: React.ReactNode; display?: boolean;
}) {
  const lines = Array.isArray(lede) ? lede.filter((x) => x != null && x !== false && x !== '') : null;
  return (
    <header className="n-stack tight">
      {crumbs && crumbs.length > 0 && <Crumbs items={crumbs} back={back} />}
      <div className="n-head">
        <div className="n-head-main">
          <div className="n-head-title"><h1 className={display ? 'n-display' : 'n-h1'}>{title}</h1>{badge}</div>
          {lines ? lines.length > 0 && <p className={cx('n-head-lede', short && 'long')}>{lines.map((l, i) => <span key={i} className="n-head-line">{l}</span>)}</p>
            : lede && <p className={cx('n-head-lede', short && 'long')}>{lede}</p>}
          {short && <p className="n-head-lede short">{short}</p>}
        </div>
        {(value || term || actions) && (
          <div className="n-head-aside">
            {value && <div className="n-head-value">{value}</div>}
            {term && <div className="n-head-term">{term}</div>}
            {/* The page's one main action, declared here: the module menu then leaves out its own (SH-09). */}
            {actions && <div className="n-head-actions" data-main-action="">{actions}</div>}
          </div>
        )}
      </div>
    </header>
  );
}
/** A titled section of a page (outside a card). */
export function Section({ title, actions, children, id }: Children & { title: React.ReactNode; actions?: React.ReactNode; id?: string }) {
  return (
    <section className="n-stack" aria-labelledby={id}>
      <div className="n-section-title"><h2 id={id}>{title}</h2>{actions}</div>
      {children}
    </section>
  );
}
/** The detail template: the record on the left, what needs attention and the actions on the right.
 *  `sideFirst` puts the side column first in the source, for a record whose side column often sits
 *  above it (a case beside its register): keyboard focus then follows what is seen, and where the
 *  side column sits beside the record the CSS moves it back to the right. */
export function Detail({ main, side, sideFirst }: { main: React.ReactNode; side?: React.ReactNode; sideFirst?: boolean }) {
  const aside = side && <aside className="n-detail-side" aria-label="Needs attention and actions">{side}</aside>;
  return (
    <div className={sideFirst && side ? 'n-detail side-first' : 'n-detail'}>
      {sideFirst && aside}
      <div className="n-detail-main">{main}</div>
      {!sideFirst && aside}
    </div>
  );
}
/** "Needs attention": a red head when something is wrong now, a green title when nothing is. */
export function Attention({ items }: { items: Array<{ title: React.ReactNode; line?: React.ReactNode; href?: string; linkLabel?: string; tone?: 'stop' | 'warn' }> }) {
  if (!items.length) {
    return (
      <Card className="n-attention clear"><CardHead title="Nothing needs attention" /></Card>
    );
  }
  return (
    <Card className="n-attention" aria-label="Needs attention">
      <CardHead title={`Needs attention\u00a0· ${items.length}`} />
      <ul>
        {items.map((it, i) => (
          <li key={i}>
            <Mark state={it.tone === 'warn' ? 'attention' : 'blocked'} />
            <div>
              <div className="t">{it.title}</div>
              {it.line && <div className="n-sub">{it.line}</div>}
              {it.href && <Link href={it.href} className="n-link arrow sm">{it.linkLabel ?? 'Open'}</Link>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
export function Footnote({ children }: Children) { return <p className="n-footnote">{children}</p>; }

/* -------------------------------------------------------------- Toolbar */
export function Toolbar({ children, end }: Children & { end?: React.ReactNode }) {
  return <div className="n-toolbar" role="group" aria-label="Filters">{children}{end && <div className="n-toolbar-end">{end}</div>}</div>;
}

/* ------------------------------------------------------------- Field */
/** A field: its label tied to the control, an optional hint and an error said in words. */
export function Field({ label, htmlFor, hint, error, optional, children, className }: Children & {
  label: React.ReactNode; htmlFor?: string; hint?: React.ReactNode; error?: React.ReactNode; optional?: boolean; className?: string;
}) {
  return (
    <div className={cx('n-field', className)}>
      <label htmlFor={htmlFor}>{label}{optional && <span className="n-opt"> (optional)</span>}</label>
      {children}
      {error ? <div className="n-error" role="alert">{error}</div> : hint ? <div className="n-hint">{hint}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------- Queue */
/** One row of work: what it is, one line of detail, how late, and the way to it. */
export function QueueRow({ state = 'todo', count, title, line, where, badge, href, go }: {
  state?: MarkState; count?: number; title: React.ReactNode;
  /** What to do: the instruction, one sentence. */
  line?: React.ReactNode;
  /** Where and who, on a quieter line of its own (unit · PM · stage), never run on after the instruction. */
  where?: Array<React.ReactNode | null | false | undefined> | React.ReactNode;
  badge?: React.ReactNode; href?: string; go?: string;
}) {
  const parts = Array.isArray(where) ? where.filter((x) => x != null && x !== false && x !== '') : where ? [where] : [];
  return (
    <div className="n-queue-row">
      <Mark state={state}>{count != null ? count : undefined}</Mark>
      <div className="n-grow"><div className="n-queue-title">{glue(title)}</div>{line && <div className="n-queue-line">{glue(line)}</div>}
        {parts.length > 0 && <div className="n-queue-where"><Joined items={parts.map(glue)} /></div>}</div>
      <div className="n-queue-end">{badge}{href && <Link href={href} className="n-queue-go">{go ?? 'Open'}</Link>}</div>
    </div>
  );
}

/* ------------------------------------------------------------- Timeline */
export function Timeline({ items }: { items: Array<{ when: React.ReactNode; what: React.ReactNode; who?: React.ReactNode }> }) {
  return (
    <ol className="n-timeline">
      {items.map((it, i) => (
        <li key={i}><span className="n-timeline-when">{it.when}</span><span>{it.what}{it.who && <div className="n-timeline-who">{it.who}</div>}</span></li>
      ))}
    </ol>
  );
}

/** A conversation with one person, oldest first: theirs on the left, ours (`mine`) on the right, who and when under each.
 *  `text` keeps its line breaks. For a record of everything that happened, use Timeline. */
export function Conversation({ items, label = 'Conversation' }: {
  items: Array<{ id: string; mine: boolean; text: React.ReactNode; meta: React.ReactNode }>; label?: string;
}) {
  return (
    <ol className="n-convo" aria-label={label}>
      {items.map((m) => (
        <li key={m.id} className={m.mine ? 'mine' : undefined}>
          <div className="n-convo-text">{m.text}</div>
          <div className="n-convo-meta">{m.meta}</div>
        </li>
      ))}
    </ol>
  );
}

/* --------------------------------------------------------------- Steps */
/** Step progress inside a dialog that works in stages. `at` is the step in hand; steps.length = all done. */
export function DialogSteps({ steps, at, label = 'Steps' }: { steps: string[]; at: number; label?: string }) {
  return (
    <ol className="n-steps" aria-label={label}>
      {steps.map((s, i) => {
        const st: MarkState = i < at ? 'done' : i === at ? 'now' : 'todo';
        return (
          <li key={s} aria-current={st === 'now' ? 'step' : undefined}>
            <Mark state={st}>{st === 'done' ? undefined : i + 1}</Mark>{s}
            <span className="n-sr">{st === 'done' ? ', done' : st === 'now' ? ', in hand' : ''}</span>
          </li>
        );
      })}
    </ol>
  );
}
/** The foot of a step: the way out on the left, reassurance in the middle, the real action on the right. */
export function StepFoot({ left, note = 'Your progress is saved as you go.', reason, action, actionId }: {
  left?: React.ReactNode; note?: React.ReactNode; reason?: React.ReactNode; action: React.ReactNode;
  /** An id on the action's place, so a problem's fix on the same step can take you to it (`Issue`). */
  actionId?: string;
}) {
  return (
    <div className="n-stepfoot">
      <div>{left}</div>
      <div className="n-stepfoot-note">{note}</div>
      <div id={actionId} tabIndex={actionId ? -1 : undefined}>{reason && <span className="n-gate-reason">{reason}</span>}{action}</div>
    </div>
  );
}
