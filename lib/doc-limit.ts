/**
 * The largest file a policy, quote, claim or recommendation document can be (owner, Nov 26
 * 2026): the policy-documents bucket's own limit (scripts/sql/2026-12-13-policy-documents-50mb.sql).
 * Checked in the browser before uploading, so a big file is turned away with what to do instead
 * of storage's "exceeds the maximum allowed size".
 */
export const MAX_DOC_BYTES = 50 * 1024 * 1024;

/** Why a file can't be uploaded, or null when it can. */
export function docTooBig(file: { size: number; name: string }): string | null {
  if (file.size <= MAX_DOC_BYTES) return null;
  const mb = (file.size / 1024 / 1024).toFixed(1);
  return `${file.name} is ${mb} MB, and the most one file can be is 50 MB. Save it again as a smaller PDF `
    + '(in Acrobat: File › Reduce File Size, or print it to PDF), or split it and attach the parts.';
}
