import { redirect } from 'next/navigation';

export default function OrdersRoute() {
  redirect('/dashboard?tab=orders');
}
