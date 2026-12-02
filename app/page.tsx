import { redirect } from 'next/navigation';

/* The portal opens on Home: what needs you today across every module you can open.
   Each module keeps its own overview (Insurance's is at /insurance). */
export default function Root() {
  redirect('/home');
}
