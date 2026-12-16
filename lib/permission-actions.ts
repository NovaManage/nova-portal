'use server';

/**
 * Changing someone's access: their template, one area / field / action, or a job.
 *
 * The database decides who may do this (the perm_* policies allow only people who
 * hold Permissions › Edit). These actions also check first, so a refusal says why
 * instead of "succeeding" over nothing, and every change is written to perm_audit.
 */
import { isEmail } from '@/lib/notify/address';
import { JOB_KEYS } from '@/lib/permissions/jobs';
import { revalidatePath } from 'next/cache';
import { supabaseServer } from '@/lib/supabase/server';
import { draftProblem, modulesFor, settingsProblem, partsAbovePage, type ScopeItem } from '@/lib/permissions/draft-check';
import { PAGES } from '@/lib/permissions/pages';
import { roleKeyOf } from '@/lib/permissions/role-key';

export type Result = { ok: true; message?: string } | { ok: false; error: string };

async function manager(sb: any): Promise<{ id: string } | string> {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return 'Not signed in.';
  const { data: ok, error } = await sb.rpc('can_manage_permissions');
  if (error) return error.message;
  if (!ok) return 'Only someone who manages permissions can change access.';
  return { id: user.id };
}

/**
 * The database refuses any change that would leave nobody able to manage permissions,
 * or that takes it away from the person making the change (check_perm_managers), and
 * undoes the whole statement. Its message is already plain, so it is passed on as is.
 */
const dbError = (e: any) => String(e?.message ?? e).replace(/^.*?ERROR:\s*/, '');

/** Moves one person onto a role; their own differences stay. */
export async function setTemplate(profileId: string, templateKey: string): Promise<Result> {
  return applyDraft(profileId, templateKey, {});
}

/** One setting for one person; level null clears it, so they follow their role again. */
export async function setOverride(profileId: string, permKey: string, level: string | null): Promise<Result> {
  return applyDraft(profileId, null, { [permKey]: level });
}

/** Puts one person back on their role: clears all their own differences. */
export async function resetToTemplate(profileId: string): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data: rows } = await sb.from('perm_overrides').select('perm_key, level, note').eq('profile_id', profileId);
  if (!rows?.length) return { ok: true, message: 'Already matches their role.' };

  const { error } = await sb.from('perm_overrides').delete().eq('profile_id', profileId);
  if (error) return { ok: false, error: dbError(error) };
  const { count } = await sb.from('perm_overrides').select('perm_key', { count: 'exact', head: true }).eq('profile_id', profileId);
  if (count) return { ok: false, error: 'The change was not saved. You may no longer manage permissions.' };

  await sb.from('perm_audit').insert(rows.map((r: any) => ({ actor: me.id, profile_id: profileId,
    what: 'override_cleared', perm_key: r.perm_key, before: r.level, after: null, note: 'Back to their role' })));
  revalidatePath('/users');
  return { ok: true, message: `${rows.length} difference${rows.length === 1 ? '' : 's'} removed. Matches their role now.` };
}

/**
 * Applies a reviewed draft for one person: an optional new template and any number of
 * settings (a level, or null to follow the template again). One database call, so it
 * all saves or none of it does — a refusal anywhere (for example removing your own
 * right to manage permissions) leaves the person exactly as they were.
 */
export type { ScopeItem } from '@/lib/permissions/draft-check';

export async function applyDraft(profileId: string, template: string | null,
  changes: Record<string, string | null>,
  /** undefined or null: leave the property limit as it is; []: every property. */
  scope?: ScopeItem[] | null,
  /** The time-card reviewer switch; undefined or null leaves it as it is. */
  reviewer?: boolean | null): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };

  const [{ data: prof }, { data: own }] = await Promise.all([
    sb.from('profiles').select('perm_template, full_name').eq('id', profileId).maybeSingle(),
    sb.from('perm_overrides').select('perm_key, level').eq('profile_id', profileId),
  ]);
  if (!prof) return { ok: false, error: 'No such person.' };
  // Role, levels and limit checked the same way as an invitation's planned access.
  const problem = await draftProblem(sb, template, changes, scope,
    { template: prof.perm_template, own: Object.fromEntries(((own ?? []) as any[]).map((o) => [o.perm_key, o.level])) });
  if (problem) return { ok: false, error: problem };

  // One call, one transaction: the role, own settings, property limit and reviewer switch stick together or not at all.
  const { data: n, error } = await sb.rpc('apply_access_changes',
    { p_profile: profileId, p_template: template, p_changes: changes,
      p_scope: scope ? scope.map((x) => ({ kind: x.kind, ref: String(x.ref) })) : null,
      p_note: null, p_reviewer: typeof reviewer === 'boolean' ? reviewer : null });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath('/users');
  revalidatePath('/users/permissions');
  return { ok: true, message: n ? `${n} change${n === 1 ? '' : 's'} saved for ${prof.full_name ?? 'this person'}.` : 'Nothing to save.' };
}

/**
 * The access an invitation will apply when the person accepts (owner, Nov 2026; ADM-10): a
 * template, own settings and a property limit, the same draft Permissions applies. Only for an
 * invitation not used or withdrawn yet; the database records who planned it and applies it as
 * them on acceptance (scripts/sql/2026-11-24-invite-access.sql).
 */
export async function planInviteAccess(inviteId: string, template: string, changes: Record<string, string>,
  scope: ScopeItem[], reviewer = false): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const problem = await draftProblem(sb, template, changes ?? {}, scope ?? []);
  if (problem) return { ok: false, error: problem };
  const { data: inv, error: readErr } = await sb.from('signup_invites').select('id, email, claimed_at, revoked_at, expires_at')
    .eq('id', inviteId).maybeSingle();
  // A read that failed is not a missing invitation (see inviteToHandOut in lib/actions.ts).
  if (readErr) return { ok: false, error: dbError(readErr) };
  if (!inv) return { ok: false, error: 'That invitation is gone. Refresh the page.' };
  if (inv.claimed_at) return { ok: false, error: `${inv.email} has already joined. Change their access on Permissions.` };
  if (inv.revoked_at || new Date(inv.expires_at) < new Date()) return { ok: false, error: 'That invitation no longer works. Invite them again.' };
  const { data: took, error } = await sb.from('signup_invites')
    // A new link: whoever made the invitation knows the old one, and it now gives this access
    // (security review C2, Nov 2026). Only someone who manages permissions may change it.
    .update({ perm_template: template, perm_changes: cleanChanges(changes), perm_scope: scope ?? [], time_card_reviewer: !!reviewer,
      modules: await modulesFor(sb, template, changes, !!reviewer), token: newInviteToken() })
    .eq('id', inviteId).select('id');
  if (error) return { ok: false, error: dbError(error) };
  if (!took?.length) return { ok: false, error: 'Nothing was changed: you may not change invitations. Refresh the page.' };
  revalidatePath('/users');
  return { ok: true, message: `Saved. ${inv.email} will have this access when they accept. The invitation has a new link: copy or email it again.` };
}

/** A fresh join token, as inviteUser makes them. */
function newInviteToken() {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Only real levels are stored; a setting equal to the template is left out by the screen. */
const cleanChanges = (c: Record<string, string>) =>
  Object.fromEntries(Object.entries(c ?? {}).filter(([, v]) => typeof v === 'string'));

export async function clearJob(jobKey: string): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  if (!JOB_KEYS.includes(jobKey)) return { ok: false, error: 'No such job.' };
  const { error } = await sb.rpc('clear_job', { p_job: jobKey });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath('/users/permissions');
  return { ok: true, message: 'Nobody holds that job now.' };
}

export async function setJob(jobKey: string, who: { profileId?: string; name?: string; email?: string }):
  Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  if (!JOB_KEYS.includes(jobKey)) return { ok: false, error: 'No such job.' };
  const email = who.email?.trim().toLowerCase() || null;
  if (!who.profileId && !email) return { ok: false, error: 'Pick a person or enter an email address.' };
  if (email && !isEmail(email)) return { ok: false, error: 'That email address does not look right.' };

  const { data: prev } = await sb.from('job_assignments').select('profile_id, external_email').eq('job_key', jobKey).maybeSingle();
  const { error } = await sb.from('job_assignments').upsert({
    job_key: jobKey, profile_id: who.profileId ?? null,
    external_name: who.profileId ? null : (who.name?.trim() || null),
    external_email: who.profileId ? null : email,
    set_by: me.id, set_at: new Date().toISOString(),
  });
  if (error) return { ok: false, error: error.message };
  await sb.from('perm_audit').insert({ actor: me.id, profile_id: who.profileId ?? null, what: 'job', perm_key: jobKey,
    before: prev?.profile_id ?? prev?.external_email ?? null, after: who.profileId ?? email });
  revalidatePath('/users');
  return { ok: true, message: 'Saved.' };
}

/* ------------------------------------------------------------------ roles */

/** A role's key from its name: lower case, words joined by _, made unique by the caller's check. */

/** Who is on a role, by name: shown before any change to it is saved (owner, answer 2). */
export async function peopleOnRole(roleKey: string): Promise<{ ok: true; people: { id: string; name: string; active: boolean }[] } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data, error } = await sb.from('profiles').select('id, full_name, active').eq('perm_template', roleKey).order('full_name');
  if (error) return { ok: false, error: dbError(error) };
  return { ok: true, people: ((data ?? []) as any[]).map((p) => ({ id: p.id, name: p.full_name, active: p.active !== false })) };
}

/**
 * Saves a role: its name, description and every setting. Editing a role changes everyone on it;
 * their own differences stay (owner, answer 2). A new role gets a key from its name.
 */
export async function saveRole(roleKey: string | null, label: string, description: string,
  grants: Record<string, string>): Promise<Result & { key?: string }> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const name = String(label ?? '').trim();
  if (!name) return { ok: false, error: 'Give the role a name.' };
  const clean = Object.fromEntries(Object.entries(grants ?? {}).filter(([, v]) => typeof v === 'string'));
  const bad = settingsProblem(clean);
  if (bad) return { ok: false, error: bad };
  const above = partsAbovePage(Object.fromEntries([...PAGES.map((p) => [p.key, clean[p.key] ?? 'none']), ...Object.entries(clean)]));
  if (above.length) return { ok: false, error: above[0] };
  let key = roleKey;
  if (!key) {
    key = roleKeyOf(name);
    const { data: taken } = await sb.from('perm_templates').select('key').like('key', `${key}%`);
    const keys = new Set(((taken ?? []) as any[]).map((t) => t.key));
    for (let i = 2; keys.has(key); i++) key = `${roleKeyOf(name)}_${i}`;
  }
  const { error } = await sb.rpc('save_role', { p_key: key, p_label: name, p_description: description?.trim() || null, p_grants: clean, p_note: null });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath('/users/roles');
  revalidatePath('/users/permissions');
  return { ok: true, key, message: roleKey ? `${name} saved.` : `${name} added.` };
}

/** A person's current settings become a new role, and they move onto it with no differences. */
export async function saveRoleFromPerson(profileId: string, label: string, description = ''): Promise<Result & { key?: string }> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const name = String(label ?? '').trim();
  if (!name) return { ok: false, error: 'Give the role a name.' };
  let key = roleKeyOf(name);
  const { data: taken } = await sb.from('perm_templates').select('key').like('key', `${key}%`);
  const keys = new Set(((taken ?? []) as any[]).map((t) => t.key));
  for (let i = 2; keys.has(key); i++) key = `${roleKeyOf(name)}_${i}`;
  const { error } = await sb.rpc('save_role_from_person', { p_profile: profileId, p_key: key, p_label: name, p_description: description.trim() || null });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath('/users/roles');
  revalidatePath('/users/permissions');
  return { ok: true, key, message: `${name} saved as a role, and they are on it now.` };
}

/** Deletes a role made here; anyone on it moves to `moveTo` first. Built-in roles stay. */
export async function deleteRole(roleKey: string, moveTo: string | null): Promise<Result> {
  const sb = await supabaseServer();
  const me = await manager(sb);
  if (typeof me === 'string') return { ok: false, error: me };
  const { data: n, error } = await sb.rpc('delete_role', { p_key: roleKey, p_move_to: moveTo });
  if (error) return { ok: false, error: dbError(error) };
  revalidatePath('/users/roles');
  revalidatePath('/users/permissions');
  return { ok: true, message: n ? `Role deleted. ${n} ${n === 1 ? 'person' : 'people'} moved.` : 'Role deleted.' };
}

