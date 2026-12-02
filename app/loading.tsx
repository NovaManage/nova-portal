import { SkeletonPage } from '@/components/Skeleton';

/* Any page without its own loading state shows the page's shape the moment its link is
   clicked, inside the portal's frame, so a click never seems to do nothing while the server
   reads the figures. Modules with a shape of their own (a pay run) keep their own loading.tsx. */
export default function Loading() {
  return <SkeletonPage title="Loading the page…" />;
}
