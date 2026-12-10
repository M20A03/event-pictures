import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Event Pictures — Faculty Grid Challenge",
  description:
    "Christmas Faculty Photo Guessing Game for CHRIST (Deemed to be University) Bangalore Yeshwanthpur Campus.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="antialiased">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#f6f2e9] text-[#131614] font-sans selection:bg-[#123528]/15 selection:text-[#123528]">
        {children}
      </body>
    </html>
  );
}
