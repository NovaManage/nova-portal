'use client';

import { useState } from 'react';
import { plainError } from '@/lib/plain-error';
import { useRouter } from 'next/navigation';
import { DropZone, Alert } from '@/components/ui';
import { supabaseBrowser } from '@/lib/supabase/client';
import { uploadTicket } from '@/lib/inventory-actions';

/**
 * A vendor's document goes to storage first and is read from there (a 6 MB scan would be refused inside
 * the request), then the review opens. The same file twice opens the one already here.
 */
export default function UploadDocument() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(file: File) {
    setProblem(null);
    if (file.size > 20_000_000) { setProblem('That file is over 20 MB.'); return; }
    try {
      setBusy('Uploading…');
      const tk = await uploadTicket('document', file.name);
      if (!tk.ok) throw new Error(tk.error);
      const { error } = await supabaseBrowser().storage.from('inventory-files')
        .uploadToSignedUrl(tk.path, tk.token, file, { contentType: file.type || 'application/pdf' });
      if (error) throw new Error(error.message);
      setBusy('Reading the document… (about 20 seconds)');
      const res = await fetch('/api/inventory/read', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: tk.path, file_name: file.name }) });
      const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      router.push(r.status === 'saved' ? '/inventory/purchases' : `/inventory/purchases/review/${r.id}`);
    } catch (e: any) {
      setProblem(plainError(String(e?.message ?? e)));
      setBusy(null);
    }
  }

  return (
    <>
      <DropZone onFile={send} accept="application/pdf,image/jpeg,image/png,image/webp" what="the document" disabled={!!busy}>
        <label className="n-btn primary">
          {busy ?? 'Upload a document'}
          <input type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp" disabled={!!busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); e.target.value = ''; }} />
        </label>
      </DropZone>
      {problem && <Alert tone="stop" title="The document wasn’t read">{problem}</Alert>}
    </>
  );
}
