/**
 * AppWork itself not answering, told apart from AppWork refusing the portal (Jan 1 2027: AppWork's servers
 * gave everyone a bare "403 Forbidden" page, and the portal said its tokens were wrong and its sign-in page
 * had changed). Pure: lib/appwork and lib/appwork-board say it, the Overseer's watcher reads it.
 */
const START = 'AppWork is not answering';

/** What is said when AppWork is down; `why` is what came back. */
export const appworkDown = (why: string) =>
  `${START} (${why}). The trouble is at AppWork, not the portal: nothing needs changing here, and the portal tries again by itself.`;

export const saysAppworkDown = (error: unknown): boolean => String(error ?? '').startsWith(START);

/** A web page where AppWork's API always answers with data: its servers turned the request away before AppWork saw it. */
export const isWebPage = (body: string): boolean => /^\s*<(!doctype|html)\b/i.test(body);
