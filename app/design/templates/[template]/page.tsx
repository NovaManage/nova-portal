import { notFound } from 'next/navigation';
import type { PageTemplate } from '@/components/ui';
import TemplateExample from './TemplateExample';

// `setup` is the form template as every Setup page uses it (SetupPage, components/ui/Setup.tsx).
const TEMPLATES: (PageTemplate | 'setup')[] = ['list', 'detail', 'beside', 'dashboard', 'flow', 'form', 'setup', 'reading'];

export const metadata = { title: 'Page templates\u00a0· Design system\u00a0· Nova' };

/**
 * Each page template drawn full-size with invented figures (/design/templates/list and so on),
 * so it can be looked at, and checked by npm run check:layout, at every width.
 */
export default async function TemplatePage({ params }: { params: Promise<{ template: string }> }) {
  const { template } = await params;
  if (!TEMPLATES.includes(template as PageTemplate)) notFound();
  return <TemplateExample template={template as PageTemplate | 'setup'} />;
}
