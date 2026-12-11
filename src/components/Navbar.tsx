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
    <header className="sticky top-0 z-40 border-b border-[#123528]/10 bg-[#f6f2e9]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6 sm:py-3.5">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Link
            href={playHref}
            aria-label="Event Pictures Home"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#c9a45c]/50 bg-[#123528] font-serif text-base text-[#f6f2e9] shadow-sm no-underline sm:h-9 sm:w-9 sm:text-lg"
          >
            EP
          </Link>
          <div className="flex min-w-0 flex-col sm:flex-row sm:items-baseline sm:gap-3">
            <Link
              href={playHref}
              className="truncate font-serif text-xl font-normal tracking-tight text-[#131614] no-underline sm:text-[1.6rem]"
            >
              Event Pictures
            </Link>
            <span className="font-mono text-[0.6rem] uppercase tracking-[0.14em] text-[#a67c37] sm:text-[0.7rem]">
              Christ Yeshwanthpur
            </span>
          </div>
        </div>
        <nav className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Link
            href={playHref}
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
              !isAdmin && !isHost
                ? "bg-[#123528] text-[#f6f2e9] shadow-xs"
                : "text-[#656057] hover:bg-[#ebe4d5] hover:text-[#131614]"
            }`}
          >
            Play
          </Link>
          <Link
            href={hostHref}
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
              isHost
                ? "bg-[#123528] text-[#f6f2e9] shadow-xs"
                : "text-[#656057] hover:bg-[#ebe4d5] hover:text-[#131614]"
            }`}
          >
            Host Screen
          </Link>
          <Link
            href="/admin"
            className={`touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition sm:px-4 sm:text-sm ${
              isAdmin
                ? "bg-[#123528] text-[#f6f2e9] shadow-xs"
                : "text-[#656057] hover:bg-[#ebe4d5] hover:text-[#131614]"
            }`}
          >
            Organizer
          </Link>
        </nav>
      </div>
    </header>
  );
}
