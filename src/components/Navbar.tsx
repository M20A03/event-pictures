"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export function Navbar() {
  const pathname = usePathname();
  const isAdmin = pathname?.startsWith("/admin");
  const isHost = pathname?.startsWith("/host");
  const [sessionCode, setSessionCode] = useState("");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const fromUrl = (params.get("session") || "").trim().toUpperCase();
    const fromStore = (sessionStorage.getItem("ep_session_id") || "").trim().toUpperCase();
    setSessionCode(fromUrl || fromStore);
  }, [pathname]);

  const playHref = sessionCode ? `/?session=${encodeURIComponent(sessionCode)}` : "/";
  const hostHref = sessionCode ? `/host?session=${encodeURIComponent(sessionCode)}` : "/host";

  return (
    <header className="sticky top-0 z-40 border-b border-[#d9a93d]/20 bg-[#0d2b20]/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1140px] items-center justify-between gap-2 px-3.5 py-3 sm:gap-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={playHref}
            aria-label="Faculty Grid Challenge Home"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#d9a93d] bg-[#b3232f] font-serif text-xl font-bold text-[#f1cf7a] shadow-[0_4px_14px_rgba(0,0,0,0.3)] no-underline sm:h-11 sm:w-11"
          >
            ✦
          </Link>
          <div className="flex min-w-0 flex-col">
            <Link
              href={playHref}
              className="truncate font-serif text-lg font-bold leading-tight text-[#fffaf0] no-underline sm:text-xl"
            >
              Faculty Grid Challenge
            </Link>
            <span className="truncate text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-[#f1cf7a]/90 sm:text-[0.7rem]">
              Christmas · CHRIST Yeshwanthpur
            </span>
          </div>
        </div>
        <nav className="flex shrink-0 items-center gap-1 sm:gap-1.5">
          <Link
            href={playHref}
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:text-sm ${
              !isAdmin && !isHost
                ? "bg-[#b3232f] text-white shadow-sm"
                : "text-[#fffaf0]/80 hover:bg-white/10 hover:text-[#fffaf0]"
            }`}
          >
            Play
          </Link>
          <Link
            href={hostHref}
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:text-sm ${
              isHost
                ? "bg-[#b3232f] text-white shadow-sm"
                : "text-[#fffaf0]/80 hover:bg-white/10 hover:text-[#fffaf0]"
            }`}
          >
            Host
          </Link>
          <Link
            href="/admin"
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-bold transition sm:px-4 sm:text-sm ${
              isAdmin
                ? "bg-[#b3232f] text-white shadow-sm"
                : "text-[#fffaf0]/80 hover:bg-white/10 hover:text-[#fffaf0]"
            }`}
          >
            Admin
          </Link>
        </nav>
      </div>
    </header>
  );
}
