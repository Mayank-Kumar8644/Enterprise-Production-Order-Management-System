import { redirect } from 'next/navigation';

export default function InventoryRoute() {
  redirect('/dashboard?tab=inventory');
}
