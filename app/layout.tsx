import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { DesktopBridge } from "@/components/desktop-bridge";

// Fonts are bundled from the @fontsource packages (no download from Google at build time), so
// `npm run build:desktop` works on any network and the fonts ship inside the desktop bundle.
const fraunces = localFont({
  src: [
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-500-italic.woff2", weight: "500", style: "italic" },
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-600-italic.woff2", weight: "600", style: "italic" },
    { path: "../node_modules/@fontsource/fraunces/files/fraunces-latin-700-italic.woff2", weight: "700", style: "italic" },
  ],
  variable: "--font-fraunces",
  display: "swap",
});
const publicSans = localFont({
  src: [
    { path: "../node_modules/@fontsource/public-sans/files/public-sans-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../node_modules/@fontsource/public-sans/files/public-sans-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../node_modules/@fontsource/public-sans/files/public-sans-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "../node_modules/@fontsource/public-sans/files/public-sans-latin-700-normal.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-public-sans",
  display: "swap",
});
const plexMono = localFont({
  src: [
    { path: "../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2", weight: "400", style: "normal" },
    { path: "../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
});
// Urdu: used on screen (as the fallback for Urdu letters) and by lib/posPrint.ts when it draws Urdu lines for the thermal printer.
const naskh = localFont({
  src: "../node_modules/@fontsource-variable/noto-naskh-arabic/files/noto-naskh-arabic-arabic-wght-normal.woff2",
  weight: "400 700",
  variable: "--font-urdu",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Restro Pro",
  description: "Run your restaurant. Smarter.",
  manifest: "/manifest.json",
};

export const viewport = {
  themeColor: "#161310",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        {/* Applies the saved theme before first paint — avoids a flash of the wrong theme */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var saved = localStorage.getItem('rp_theme');
                  document.documentElement.setAttribute('data-theme', saved === 'light' ? 'light' : 'dark');
                } catch (e) {}
              })();
            `,
          }}
        />
      </head>
      <body className={`${fraunces.variable} ${publicSans.variable} ${plexMono.variable} ${naskh.variable} font-body`}>
        <DesktopBridge />
        {children}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', () => {
                  navigator.serviceWorker.register('/sw.js').catch(console.error);
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
