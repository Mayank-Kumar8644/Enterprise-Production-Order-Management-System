import { redirect } from 'next/navigation';

export default function ManufacturingRoute() {
  redirect('/dashboard?tab=manufacturing');
}
