import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'AIOS · J.A.R.V.I.S.',
  description: "Roman's mission control: a voice-first neural HUD over LifeSwitch, GoMojo, the Roblox kit, Cleo and the rest of the portfolio.",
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
