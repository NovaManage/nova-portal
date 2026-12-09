'use client';

import React from 'react';
import { Button, LinkButton, Mark, type MarkState } from './core';
import { TextButton } from './TextButton';

/**
 * A problem and its fix (owner, Dec 8 2026: "every error and alert shows properly, explains what the
 * issue is, and tells you how to resolve it … a simple error and fix"). One shape everywhere:
 *
 * - `what`: one plain line saying what is wrong ("Bills against invoices don’t match").
 * - `item`: the one thing it concerns (which check, person, property or bill), and a figure only
 *   when the figure is the point ("Out by $11.73").
 * - `fix`: the one thing to do, as a real button that goes to the exact place it is done.
 * - `skip`: where skipping is allowed, the reminder that it can be skipped with a reason.
 * - `figures`: any working behind it, folded under "Show the figures", never in the list itself.
 *
 * `wait` is not a problem but the reason a step is held (the period has not ended, the portal is
 * looking for the checks): said the same way, with nothing to press.
 */
export type IssueTone = 'stop' | 'warn' | 'wait';
export type IssueFix = { label: string; href?: string; onClick?: () => void; external?: boolean; busy?: boolean };

const MARK: Record<IssueTone, MarkState> = { stop: 'blocked', warn: 'attention', wait: 'locked' };

export function Issues({ label, title, children, foot, max = 4 }: {
  /** The list's name for a screen reader when it has no visible title. */
  label?: string;
  /** A short heading over the list ("What stops this step"). */
  title?: React.ReactNode;
  children: React.ReactNode;
  /** One line under the list: a note that applies to every item (that the step can be skipped). */
  foot?: React.ReactNode;
  /** How many show before "Show all": a long list is the first few, the rest a click away (less noise). */
  max?: number;
}) {
  const id = React.useId();
  const [all, setAll] = React.useState(false);
  const items = React.Children.toArray(children).filter(Boolean);
  const cut = !all && items.length > max + 1;
  return (
    <div className="n-issues-wrap">
      {title && <h3 className="n-h3" id={id}>{title}</h3>}
      <ul className="n-issues" aria-labelledby={title ? id : undefined} aria-label={title ? undefined : label}>{cut ? items.slice(0, max) : items}</ul>
      {cut && <TextButton onClick={() => setAll(true)}>Show all {items.length}</TextButton>}
      {foot && <p className="n-issues-foot">{foot}</p>}
    </div>
  );
}

export function Issue({ tone = 'stop', what, item, fix, skip, figures, figuresLabel = 'Show the figures' }: {
  tone?: IssueTone; what: React.ReactNode; item?: React.ReactNode; fix?: IssueFix | null;
  skip?: boolean | React.ReactNode; figures?: React.ReactNode; figuresLabel?: string;
}) {
  const button = !fix ? null
    : fix.href && fix.external
      ? <a className="n-btn sm" href={fix.href} target="_blank" rel="noreferrer">{fix.label} ↗</a>
    : fix.href
      ? <LinkButton size="sm" href={fix.href}>{fix.label}</LinkButton>
    : <Button size="sm" busy={fix.busy} onClick={fix.onClick}>{fix.label}</Button>;
  return (
    <li className={`n-issue ${tone}`}>
      <Mark state={MARK[tone]} label={tone === 'stop' ? 'Blocks' : tone === 'warn' ? 'Needs a look' : 'Waiting'} />
      <div className="n-issue-body">
        <div className="n-issue-what">{what}</div>
        {item && <div className="n-issue-item">{item}</div>}
        {skip && <div className="n-issue-skip">{skip === true ? 'Can be skipped with a reason.' : skip}</div>}
        {figures && (
          <details className="n-issue-figures">
            <summary>{figuresLabel}</summary>
            <div className="n-issue-figures-body">{figures}</div>
          </details>
        )}
      </div>
      {button ? <div className="n-issue-fix">{button}</div> : <span />}
    </li>
  );
}
