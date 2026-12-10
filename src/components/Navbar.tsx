"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function Navbar() {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin");

  return (
    <header className="sticky top-0 z-40 border-b border-[#141413]/10 bg-[#f7f5f0]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6 sm:py-3.5">
        <div className="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-3">
          <Link
            href="/"
            className="truncate font-serif text-2xl font-normal tracking-tight text-[#141413] no-underline sm:text-[1.65rem]"
          >
            Event Pictures
          </Link>
          <span className="font-mono text-[0.62rem] uppercase tracking-[0.12em] text-[#9a7b4f] sm:text-[0.72rem]">
            Christ Yeshwanthpur
          </span>
        </div>
        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Link
            href="/"
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-medium transition sm:px-3.5 sm:text-sm ${
              !isAdmin
                ? "border border-[#141413]/10 bg-white text-[#141413]"
                : "text-[#6b665e] hover:bg-[#ece8df] hover:text-[#141413]"
            }`}
          >
            Play
          </Link>
          <Link
            href="/admin"
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-medium transition sm:px-3.5 sm:text-sm ${
              isAdmin
                ? "border border-[#141413]/10 bg-white text-[#141413]"
                : "text-[#6b665e] hover:bg-[#ece8df] hover:text-[#141413]"
            }`}
          >
            Admin
          </Link>
        </nav>
      </div>
    </header>
  );
}
