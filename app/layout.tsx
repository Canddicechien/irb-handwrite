import type { Metadata, Viewport } from "next";
import "./globals.css";

// The PDF has its own pinch zoom; page zoom would scale the toolbar off-screen.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: "同意書簽署",
  description: "PDF 閱讀、手寫簽名與日期填寫。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className="antialiased">{children}</body>
    </html>
  );
}
