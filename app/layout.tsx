import type { Metadata } from 'next';
import './eri.css';

export const metadata: Metadata = {
  title: 'Eri · downloader',
  description:
    'Tempel link TikTok, Instagram, atau Facebook. Videonya pulang dengan kualitas terbaik yang tersedia.',
  icons: {
    icon: '/favicon.jpg',
    shortcut: '/favicon.jpg',
    apple: '/favicon.jpg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=DotGothic16&family=Shippori+Mincho+B1:wght@500;800&family=Zen+Kaku+Gothic+New:wght@500;700&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
