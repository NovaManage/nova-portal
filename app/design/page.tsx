import DesignGallery from './DesignGallery';

export const metadata = { title: 'Design system\u00a0· Nova' };

/**
 * The design system, live: every token, component, state and template the portal is built
 * from, drawn by the real components with invented data. When a page needs something new,
 * it is added to the system and shown here first. Open to anyone signed in; it holds no data.
 */
export default function DesignPage() {
  return <DesignGallery />;
}
