"use client";

import { SpotlightCard } from "@/components/SpotlightCard";
import type { DepartmentInfo, LeaderboardRow } from "@/lib/types";

interface LeaderboardProps {
  leaderboard: LeaderboardRow[];
  sessionId: string;
  onRefresh: () => void;
  departments?: DepartmentInfo[];
  deptFilter?: string;
  onDeptFilterChange?: (dept: string) => void;
}

export function Leaderboard({
  leaderboard,
  sessionId,
  onRefresh,
  departments = [],
  deptFilter = "",
  onDeptFilterChange,
}: LeaderboardProps) {
  const handleExportCsv = () => {
    const header = ["Rank", "Team", "Department", "Grid", "Tiles Used", "Score"];
    const rows = leaderboard.map((r, i) => [
      String(i + 1),
      `"${r.player_name.replace(/"/g, '""')}"`,
      `"${r.department.replace(/"/g, '""')}"`,
      `${r.grid_size}x${r.grid_size}`,
      String(r.tiles_used),
      String(r.score),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `event-pictures-${sessionId || "session"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SpotlightCard className="gsap-reveal mt-6 p-4 sm:mt-7 sm:p-7">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif text-2xl text-[#131614] sm:text-[1.7rem]">Event Leaderboard</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-2.5 py-0.5 font-mono text-[0.65rem] font-medium text-[#123528]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#1b7a4e]" />
              Live
            </span>
            {leaderboard.length > 0 && (
              <span className="rounded-full border border-[#c9a45c]/50 bg-[#f6efe0] px-2.5 py-0.5 font-mono text-[0.65rem] font-semibold text-[#7a5820]">
                Leader: {leaderboard[0].player_name} · {leaderboard[0].score} pts
              </span>
            )}
          </div>
          <p className="font-mono text-[0.68rem] text-[#656057]">
            Shared Session: <strong className="text-[#123528]">{sessionId || "..."}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onDeptFilterChange && departments.length > 0 && (
            <select
              value={deptFilter}
              onChange={(e) => onDeptFilterChange(e.target.value)}
              aria-label="Filter scoreboard by department"
              className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1.5 text-xs font-medium text-[#131614] outline-none focus:border-[#a67c37] sm:text-sm"
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
          {leaderboard.length > 0 && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="touch-manipulation rounded-full border border-[#a67c37]/35 bg-[#f6efe0] px-3.5 py-1.5 text-xs font-medium text-[#7a5820] transition hover:bg-[#efe4cc] sm:text-sm"
            >
              Export CSV
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3.5 py-1.5 text-xs font-medium text-[#131614] transition hover:bg-[#ebe4d5] sm:px-4 sm:text-sm"
          >
            Refresh
          </button>
        </div>
      </div>
      <div className="-mx-2 overflow-x-auto px-2">
        <table className="w-full border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="border-b border-[#123528]/12 text-left font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057] sm:text-[0.72rem]">
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">#</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Player / Team</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Department</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Grid</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Tiles</th>
              <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Score</th>
            </tr>
          </thead>
          <tbody>
            {leaderboard.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-[#656057]">
                  No completed rounds yet.
                </td>
              </tr>
            ) : (
              leaderboard.map((row, idx) => (
                <tr
                  key={`${row.round_id || row.player_name}-${idx}`}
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
                    {row.player_name}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 text-[#656057] sm:px-3">{row.department}</td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">
                    {row.grid_size}×{row.grid_size}
                  </td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{row.tiles_used}</td>
                  <td className="whitespace-nowrap px-2.5 py-2.5 font-mono font-semibold text-[#1b4d38] sm:px-3">
                    {row.score}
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
