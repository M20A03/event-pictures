import type { Metadata } from "next";
import { SnowCanvas } from "@/components/SnowCanvas";
import "./globals.css";

export const metadata: Metadata = {
  title: "Faculty Grid Challenge — Event Pictures",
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
        <meta name="theme-color" content="#0d2b20" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="relative min-h-screen bg-[#0d2b20] text-[#1d2a24] font-sans selection:bg-[#b3232f]/20 selection:text-[#0d2b20]">
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
          <img
            src="/campus-bg.jpg"
            alt=""
            className="h-full w-full object-cover object-center opacity-[0.09] saturate-[0.6]"
          />
        </div>
        <SnowCanvas density={48} />
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
