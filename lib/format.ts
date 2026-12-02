/* Money and dates are formatted by components/ui/format (fmtMoney, fmtDate): one format, with
   cents, brackets for a negative and New York dates (PAY-01). The legacy money/shortDate are gone. */
export const monthLabel = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
export const PAY_TYPE_LABEL: Record<string, string> = {
  escrow: 'Escrow', financed: 'Financed',
  carrier_installment: 'Carrier installments', paid_in_full: 'Paid in full',
};

/** The office's classification of what a policy type actually is. */
export const CATEGORY_LABEL: Record<string, string> = {
  package:        'Package — property & liability together',
  liability:      'Liability',
  umbrella:       'Umbrella — additional liability',
  property:       'Property',
  property_extra: 'Additional property coverage',
  corporate:      'Nova Realty business policies',
};

export const CATEGORY_SHORT: Record<string, string> = {
  package: 'Package', liability: 'Liability', umbrella: 'Umbrella',
  property: 'Property', property_extra: 'Property extra', corporate: 'Business',
};

export const CATEGORY_ORDER = [
  'package', 'liability', 'umbrella', 'property', 'property_extra', 'corporate',
];

/** Groups policy types by category for a <select>. */
export function groupTypes<T extends { category?: string }>(types: T[]) {
  return CATEGORY_ORDER
    .map((c) => ({ category: c, types: types.filter((t) => t.category === c) }))
    .filter((g) => g.types.length > 0);
}

/** A colour per coverage class — the fastest way to read a dense list. */
/* Category hues only. Green, amber and brick mean a state (fine, needs attention,
   problem), so a type of cover never borrows them, and gold is kept for the main
   action. */
export const CATEGORY_CHIP: Record<string, string> = {
  package:        'teal',
  liability:      'info',
  umbrella:       'plum',
  property:       'umber',
  property_extra: 'mute',
  corporate:      'rose',
};

export const PAY_TYPE_CHIP: Record<string, string> = {
  escrow:              'teal',
  financed:            'plum',
  carrier_installment: 'info',
  paid_in_full:        'ok',
};
