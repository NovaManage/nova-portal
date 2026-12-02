'use client';

import { useEffect } from 'react';

/**
 * Ties each form label to the field it sits above.
 *
 * Across the portal a field is written as a bare `<label>` followed by its
 * `<input>`, `<select>` or `<textarea>`. That reads right on screen but the label
 * is not connected to the control, so a screen reader announces an unnamed field
 * and clicking the label does nothing. Rewriting several hundred fields by hand
 * would also disturb the CSS that styles labels by position, so this links them
 * where they stand: the control gets an id if it has none and the label points at
 * it. A label that already says what it is for, or wraps its control, is left alone.
 */
export default function LabelLinker() {
  useEffect(() => {
    let n = 0;
    const link = (root: ParentNode) => {
      root.querySelectorAll('label:not([for])').forEach((label) => {
        if (label.querySelector('input, select, textarea')) return;
        const next = label.nextElementSibling;
        if (!next || !/^(INPUT|SELECT|TEXTAREA)$/.test(next.tagName)) return;
        if ((next as HTMLInputElement).type === 'hidden') return;
        if (!next.id) next.id = `fld-${++n}-${Math.random().toString(36).slice(2, 7)}`;
        label.setAttribute('for', next.id);
      });
    };
    link(document);
    const mo = new MutationObserver((list) => {
      for (const m of list) if (m.addedNodes.length) { link(document); return; }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  return null;
}
