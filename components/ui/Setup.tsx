'use client';

/**
 * Every module's Setup page, one way (owner, Dec 15 2026: "Make all setup pages match, I keep on bumping
 * in to not matching setup pages"). docs/setup-pages-plan.md has the inventory this came from.
 *
 * - `SetupPage`: the form template, the head (Module › Setup, "<Module> setup", one line), the list of
 *   sections on the left (`Sections`), and the note for someone who may only look.
 * - `SetupCard`: one subject. Its title, one line on what it does, and its fields read as plain words
 *   (`view`) until its Edit (or Add, or Change) is pressed; then the fields (`children`) with Cancel and
 *   Save on the card. One card is open at a time on the page (owner, Dec 7 2026: "make all editable fields
 *   need an edit button, it looks better and prevents mistakes"). Save runs the server action through
 *   `useRun`, so "Saved." (or the action's own message) is a toast and a refusal says why in plain English;
 *   the card closes only when the save worked. Someone with View only on the card's part sees the words and
 *   "View only", never a button.
 *
 * Who may change a card is decided by the page from the card's part (`holds(p, part, 'edit')`), the same
 * part the server action checks (`refusal`) and, for a settings row split into sections, the database
 * trigger checks (`private.guard_settings_sections`, lib/*-settings-sections.ts). This file only draws it.
 */

import { createContext, useContext, useState } from 'react';
import { useRun, type Res } from '@/lib/useRun';
import { Badge, Button, Card, CardBody, CardHead, Footnote, Page, PageHead } from './core';
import { Sections, type SectionGroup } from './Sections';

export type SetupOpen = { open: string | null; setOpen: (id: string | null) => void };
type Open = SetupOpen;
const OpenCard = createContext<Open | null>(null);

/** The card open on this page, shared by every SetupCard under one SetupPage (one at a time). Exported for
 *  what sits outside a card but follows it (Inventory's units dialog changes only while its location's card is open). */
export function useSetupOpen(): Open {
  const page = useContext(OpenCard);
  const [open, setOpen] = useState<string | null>(null);
  return page ?? { open, setOpen };
}

/** For a page that must follow which card is open (a dialog outside the cards): hold it here, pass it to `SetupPage cards`. */
export function useSetupCards(): SetupOpen {
  const [open, setOpen] = useState<string | null>(null);
  return { open, setOpen };
}

export function SetupPage({ module, href, title, lede, actions, groups, canEditAny = true, note, cards, back, children }: {
  /** The module's name, as in the menu ("Leasing"); the crumb and the title come from it. */
  module: string; href: string;
  /** Only where the page is not "<Module> setup" (Administration's pages). */
  title?: React.ReactNode;
  /** One sentence: what is set up here. */
  lede: React.ReactNode;
  /** The page's one action that is not a setting (Read Rent Manager now), at the right of the head. */
  actions?: React.ReactNode;
  groups: SectionGroup[];
  /** False when this person may change no card on the page: one line says so under the head. */
  canEditAny?: boolean;
  /** Anything that belongs above every section (a connection not set up yet). */
  note?: React.ReactNode;
  /** The open card, when the page holds it itself (`useSetupCards`). */
  cards?: SetupOpen;
  /** A way back that is not the crumb above (PageHead `back`): Payroll setup opened from a run's step. */
  back?: { label: React.ReactNode; href: string };
  children: React.ReactNode;
}) {
  const own = useSetupCards();
  const { open, setOpen } = cards ?? own;
  return (
    <Page template="form">
      <PageHead crumbs={[{ label: module, href }, { label: 'Setup' }]} title={title ?? `${module} setup`} lede={lede} actions={actions} back={back} />
      {!canEditAny && <Footnote>You can see this setup but not change it. Ask an admin for Edit on the part you need.</Footnote>}
      {note}
      <OpenCard.Provider value={{ open, setOpen }}>
        <Sections groups={groups} label={`${module} setup sections`}>{children}</Sections>
      </OpenCard.Provider>
    </Page>
  );
}

export function SetupCard({ id, title, sub, canEdit, word = 'Edit', dirty = true, onSave, onCancel, onOpen, view, children, actions, clip, saveLabel = 'Save', nothingYet, meta }: {
  /** Unique on the page: which card is open. */
  id: string;
  title: React.ReactNode;
  /** One line: what this card sets. */
  sub?: React.ReactNode;
  /** Edit on the card's part. Without it the card reads as words, marked View only. */
  canEdit: boolean;
  /** The button's word: Add while nothing is set, Edit otherwise, Change for one choice; or the words the
   *  owner chose for a card (Leasing's listings: "Assign a property"). */
  word?: 'Add' | 'Edit' | 'Change' | (string & {});
  /** Nothing to change yet (no listing has come in): the button waits. */
  nothingYet?: boolean;
  /** Save waits until something has changed. */
  dirty?: boolean;
  /** The server action (a `Result`). The card closes when it worked; its message, or "Saved.", is the toast. */
  onSave?: () => Promise<Res>;
  /** Put the fields back as they were saved. */
  onCancel?: () => void;
  /** Read what the fields need when the card opens (a location's own Rent Manager lists). */
  onOpen?: () => void;
  /** The card closed: its settings as plain words. Left out, `children` shows either way and reads which card is
   *  open itself (`useSetupCards` / `useSetupOpen`). */
  view?: React.ReactNode;
  /** The card open: its fields. A card with no `onSave` (a list whose rows act on their own) shows these always. */
  children?: React.ReactNode;
  /** Buttons that are not Edit (Add an item) on a card with no `onSave`. */
  actions?: React.ReactNode;
  clip?: boolean;
  saveLabel?: string;
  /** Shown in the head before the button, open or closed (a Ready / Not ready badge; a switch for the whole card while it is open). */
  meta?: React.ReactNode;
}) {
  const { open, setOpen } = useSetupOpen();
  const { run, busy } = useRun();
  const editable = Boolean(onSave);
  const isOpen = editable && open === id;
  const save = async () => {
    if (!onSave) return;
    const r = await run(onSave);
    if (r.ok) setOpen(null);
  };
  const cancel = () => { onCancel?.(); setOpen(null); };
  const button = !canEdit ? <Badge tone="outline">View only</Badge>
    : !editable ? actions
    : isOpen ? <><Button size="sm" onClick={cancel} disabled={busy}>Cancel</Button>
        <Button size="sm" variant="primary" busy={busy} disabled={!dirty} onClick={save}>{saveLabel}</Button></>
    : <Button size="sm" disabled={open !== null || nothingYet} onClick={() => { onOpen?.(); setOpen(id); }}>{word}</Button>;
  const head = meta ? <>{meta}{button}</> : button;
  // Without `view`, the same content shows open and closed, and locks itself from which card is open (Collections, Payroll's employees).
  const body = editable ? (isOpen || view === undefined ? children : view) : (children ?? view);
  return (
    <Card clip={clip} data-setup-card={id} data-open={isOpen || undefined}>
      <CardHead title={title} sub={sub} level={3} actions={head} />
      {body == null || body === false ? null : clip ? body : <CardBody>{body}</CardBody>}
    </Card>
  );
}

/** A setting's value as words on a closed card: the value, or "Not set" in the quiet colour. */
export function orNotSet(x: React.ReactNode | string | number | null | undefined, none = 'Not set'): React.ReactNode {
  return x === '' || x == null ? <span className="n-sub">{none}</span> : x;
}
