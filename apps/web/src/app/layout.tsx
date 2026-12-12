import type { Metadata, Viewport } from 'next';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'go-track', template: '%s · go-track' },
  description: 'Tickets, proyectos, horas, SLA y pagos de Go-SCM en un solo lugar.',
  applicationName: 'go-track',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'go-track', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#0b1f3a',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
