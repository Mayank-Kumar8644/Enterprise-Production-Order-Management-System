import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'InduBindu Admin and Manager Console',
  description: 'Web control center for order confirmation, manufacturing, QC, packing and analytics.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
