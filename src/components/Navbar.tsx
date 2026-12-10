"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function Navbar() {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin");

  return (
    <header className="sticky top-0 z-40 border-b border-[#141413]/10 bg-[#f7f5f0]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex items-baseline gap-3">
          <Link
            href="/"
            className="font-serif text-[1.65rem] font-normal tracking-tight text-[#141413] no-underline"
          >
            Event Pictures
          </Link>
          <span className="font-mono text-[0.72rem] uppercase tracking-[0.12em] text-[#9a7b4f]">
            Christ Yeshwanthpur
          </span>
        </div>
        <nav className="flex items-center gap-2">
          <Link
            href="/"
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
              !isAdmin
                ? "border border-[#141413]/10 bg-white text-[#141413]"
                : "text-[#6b665e] hover:bg-[#ece8df] hover:text-[#141413]"
            }`}
          >
            Play
          </Link>
          <Link
            href="/admin"
            className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition ${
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
