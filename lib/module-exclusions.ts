/**
 * Who may leave a property or unit out of each module (module_exclusions): Edit on the property list, or
 * on the module's own setup part, the one that already decides what that module covers. The database
 * says the same in private.module_exclusion_writer (2027-01-27-shared-module-exclusions.sql);
 * npm run test:property-foundation keeps the two in step.
 */
import type { ExclusionModule, OUR_OWN } from '@/lib/property-foundation';

export const MODULE_EXCLUSION_WRITER: Record<ExclusionModule | typeof OUR_OWN, string> = {
  insurance: 'insurance.lists.properties',
  payroll: 'payroll.setup.properties',
  collections: 'collections.settings.timeline',
  compliance: 'compliance.settings.move_outs',
  leasing: 'leasing.settings.general',
  inventory: 'inventory.setup.rm',
  // The company's own, left out of every module: set on Administration › Permissions (owner: "assign on the permissions").
  all: 'admin.permissions.ties',
};
