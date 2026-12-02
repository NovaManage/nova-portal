import type { Tone } from '@/components/ui';

/** The category colour of a policy type. Category hues only: green, amber and brick mean a
 *  state, and gold is the main action, so a type of cover never borrows them. */
export const CATEGORY_TONE: Record<string, Tone> = {
  package: 'teal', liability: 'slate', umbrella: 'plum', property: 'rose', property_extra: 'neutral', corporate: 'outline',
};
export const categoryTone = (c: string | null | undefined): Tone => CATEGORY_TONE[c ?? ''] ?? 'neutral';
