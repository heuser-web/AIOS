import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AutoInherit HQ · J.A.R.V.I.S.',
  description: "The AutoInherit founders' command center: live sales against the kill criterion, a shared board, and a voice-first chief of staff.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#02070b',
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
