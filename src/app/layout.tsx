import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'GTM Radar', description: 'Personal career intelligence — private', robots: { index: false, follow: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

// Applies the saved theme before first paint (no flash). Falls back to the OS setting.
const themeScript = `try{var t=localStorage.getItem('gtmr-theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}</body>
    </html>
  );
}
