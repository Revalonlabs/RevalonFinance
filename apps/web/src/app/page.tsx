import { redirect } from 'next/navigation';

/** Landing route forwards to the unified Portfolio + capital dashboard. */
export default function HomePage() {
  redirect('/portfolio');
}
