import { isLang, type Lang } from '@/lib/inventory-words';

/**
 * The person's language for the field pages, kept on their profile so it follows them to any phone.
 * Read after the page's own permission check.
 */
export async function myLang(sb: any, id: string): Promise<Lang> {
  const { data } = await sb.from('profiles').select('language').eq('id', id).maybeSingle();
  return isLang(data?.language) ? data.language : 'en';
}

/** An item's name in the person's language. */
export const itemName = (i: { name: string; name_es: string }, lang: Lang) => (lang === 'es' ? i.name_es : i.name);
