"use client";

import { SpotlightCard } from "@/components/SpotlightCard";
import type { DepartmentStanding } from "@/lib/types";

interface DepartmentStandingsProps {
  standings: DepartmentStanding[];
  sessionId: string;
}

export function DepartmentStandings({ standings, sessionId }: DepartmentStandingsProps) {
  return (
    <SpotlightCard className="gsap-reveal mt-6 p-4 sm:mt-7 sm:p-7">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif text-2xl text-[#131614] sm:text-[1.7rem]">
              Department Championship
            </h2>
            {standings.length > 0 && (
              <span className="rounded-full border border-[#c9a45c]/60 bg-[#f6efe0] px-3 py-0.5 font-mono text-[0.68rem] font-semibold text-[#7a5820]">
                Leading Dept: {standings[0].department} · {standings[0].total_score} pts
              </span>
            )}
          </div>
          <p className="font-mono text-[0.68rem] text-[#656057]">
            Combined points by each player&apos;s / team&apos;s own department · Session{" "}
            <strong className="text-[#123528]">{sessionId || "..."}</strong>
          </p>
        </div>
      </div>
      <div className="-mx-2 overflow-x-auto px-2">
        <table className="w-full border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-[#123528]/12 text-left font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057] sm:text-[0.72rem]">
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">#</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Department</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Players / Teams</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Wins</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Best</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Total Score</th>
            </tr>
          </thead>
          <tbody>
            {standings.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-[#656057]">
                  Complete rounds to rank departments.
                </td>
              </tr>
            ) : (
              standings.map((row, idx) => (
                <tr
                  key={row.department}
                  className="border-b border-[#123528]/10 transition hover:bg-[#f6f2e9]/70"
                >
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">
                    {idx === 0 ? (
                      <span className="rounded-full border border-[#c9a45c]/50 bg-[#f6efe0] px-2.5 py-0.5 text-xs font-semibold text-[#7a5820]">
                        1st
                      </span>
                    ) : idx === 1 ? (
                      <span className="rounded-full bg-[#123528]/10 px-2.5 py-0.5 text-xs font-semibold text-[#123528]">
                        2nd
                      </span>
                    ) : idx === 2 ? (
                      <span className="rounded-full bg-[#a67c37]/15 px-2.5 py-0.5 text-xs font-semibold text-[#6e501b]">
                        3rd
                      </span>
                    ) : (
                      idx + 1
                    )}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-semibold text-[#131614] sm:px-3">
                    {row.department}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{row.participants}</td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{row.wins}</td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{row.best_score}</td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono font-bold text-[#1b4d38] sm:px-3">
                    {row.total_score}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </SpotlightCard>
  );
}
