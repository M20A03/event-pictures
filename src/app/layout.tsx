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
      <body className="relative min-h-screen bg-[#f6f2e9] text-[#131614] font-sans selection:bg-[#123528]/15 selection:text-[#123528]">
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <img
            src="/campus-bg.jpg"
            alt=""
            className="h-full w-full object-cover object-center opacity-[0.42] saturate-[0.85]"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#f6f2e9]/40 via-[#f6f2e9]/55 to-[#f6f2e9]/75" />
        </div>
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
