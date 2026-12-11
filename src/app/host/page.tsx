"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { Leaderboard } from "@/components/leaderboard/Leaderboard";
import { DepartmentStandings } from "@/components/leaderboard/DepartmentStandings";
import type { DepartmentInfo, HostState } from "@/lib/types";

export default function HostPage() {
  const [sessionId, setSessionId] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [hostState, setHostState] = useState<HostState | null>(null);
  const [departments, setDepartments] = useState<DepartmentInfo[]>([]);
  const [deptFilter, setDeptFilter] = useState("");
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [hostKey, setHostKey] = useState("");
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    fetch("/api/departments")
      .then((r) => r.json())
      .then((d) => setDepartments((d.departments || []).filter((x: DepartmentInfo) => x.has_target)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const sid = (params.get("session") || sessionStorage.getItem("ep_session_id") || "")
      .trim()
      .toUpperCase();
    if (sid) {
      setSessionId(sid);
      setCodeInput(sid);
      setHostKey(sessionStorage.getItem(`ep_host_key_${sid}`) || "");
    }
  }, []);

  const fetchHostState = useCallback(async (sid: string): Promise<boolean> => {
    if (!sid) return false;
    try {
      const res = await fetch(`/api/host/state?session_id=${encodeURIComponent(sid)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Session not found");
      setHostState(data);
      setError("");
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load host state");
      return false;
    }
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    fetchHostState(sessionId);
    const timer = setInterval(() => fetchHostState(sessionId), 3000);
    return () => clearInterval(timer);
  }, [sessionId, fetchHostState]);

  const handleLoadCode = async () => {
    const clean = codeInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!clean) {
      setError("Enter a 6-character session code.");
      return;
    }
    setConnecting(true);
    setStatusMsg("");
    setError("");
    const ok = await fetchHostState(clean);
    if (ok) {
      setSessionId(clean);
      setCodeInput(clean);
      if (typeof window !== "undefined") {
        sessionStorage.setItem("ep_session_id", clean);
        setHostKey(sessionStorage.getItem(`ep_host_key_${clean}`) || "");
        window.history.replaceState({}, "", `/host?session=${encodeURIComponent(clean)}`);
      }
      setStatusMsg(`Connected to session ${clean}`);
      setTimeout(() => setStatusMsg(""), 2500);
    }
    setConnecting(false);
  };

  const handleCreateSession = async () => {
    setCreating(true);
    setStatusMsg("");
    setError("");
    try {
      const res = await fetch("/api/session/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok || !data?.session_id) throw new Error(data?.error || "Failed to create session");
      const code = String(data.session_id).toUpperCase();
      const newHostKey = String(data.host_key || "");
      setSessionId(code);
      setCodeInput(code);
      setHostKey(newHostKey);
      if (typeof window !== "undefined") {
        sessionStorage.setItem("ep_session_id", code);
        if (newHostKey) {
          sessionStorage.setItem(`ep_host_key_${code}`, newHostKey);
        }
        window.history.replaceState({}, "", `/host?session=${encodeURIComponent(code)}`);
      }
      await fetchHostState(code);
      setStatusMsg(`New session ${code} created (Host reset key active)`);
      setTimeout(() => setStatusMsg(""), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create session");
    } finally {
      setCreating(false);
    }
  };

  const handleHostReset = async () => {
    if (!sessionId || !hostKey) return;
    setResetting(true);
    setStatusMsg("");
    setError("");
    try {
      const res = await fetch("/api/host/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, host_key: hostKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to reset room");
      await fetchHostState(sessionId);
      setStatusMsg(`Cleared rounds for room ${sessionId}`);
      setTimeout(() => setStatusMsg(""), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset room");
    } finally {
      setResetting(false);
    }
  };

  const rawLeaderboard = hostState?.leaderboard || [];
  const leaderboard = deptFilter
    ? rawLeaderboard.filter((r) => r.department === deptFilter)
    : rawLeaderboard;
  const active = hostState?.active_round || null;
  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?session=${sessionId}`
      : `https://event-pictures.vercel.app/?session=${sessionId}`;

  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-[1240px] px-4 py-6 pb-16 sm:px-6 sm:py-8">
        <SpotlightCard className="p-5 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-5 border-b border-[#123528]/10 pb-6">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-1 font-mono text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-[#123528]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#1b7a4e]" />
                {hostState?.config?.event_title || "Christmas Faculty Challenge"} · Projector Mode
              </span>
              <h1 className="mt-2.5 font-serif text-3xl text-[#131614] sm:text-5xl">
                Session:{" "}
                <span className="rounded-xl border border-[#a67c37]/40 bg-[#efe9db] px-4 py-1 font-mono text-2xl tracking-widest text-[#123528] sm:text-4xl">
                  {sessionId || "NONE"}
                </span>
              </h1>
              <p className="mt-2 text-sm text-[#656057] sm:text-base">
                Registered Players: <strong className="text-[#123528]">{hostState?.teams?.length ?? 0}</strong> ·
                Join at <strong className="text-[#123528]">event-pictures.vercel.app</strong>
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleLoadCode();
                  }}
                  placeholder="Enter Session Code..."
                  className="w-full rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3.5 py-2 text-base uppercase outline-none focus:border-[#a67c37] sm:w-auto sm:py-1.5 sm:text-sm"
                />
                <button
                  type="button"
                  onClick={handleLoadCode}
                  disabled={connecting || !codeInput.trim()}
                  className="rounded-full bg-[#123528] px-4 py-1.5 text-xs font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] disabled:opacity-50"
                >
                  {connecting ? "Connecting..." : "Connect Screen"}
                </button>
                <button
                  type="button"
                  onClick={handleCreateSession}
                  disabled={creating}
                  className="rounded-full border border-[#a67c37]/40 bg-[#f6efe0] px-4 py-1.5 text-xs font-semibold text-[#7a5820] transition hover:bg-[#efe4cc] disabled:opacity-50"
                >
                  {creating ? "Creating..." : "New Session"}
                </button>
                {sessionId && (
                  <Link
                    href={`/?session=${encodeURIComponent(sessionId)}`}
                    className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-4 py-1.5 text-xs font-semibold text-[#123528] no-underline transition hover:bg-[#ebe4d5]"
                  >
                    Play in Room
                  </Link>
                )}
                {sessionId && hostKey && (
                  <button
                    type="button"
                    onClick={handleHostReset}
                    disabled={resetting}
                    className="rounded-full border border-[#8c2d2d]/30 bg-[#fbecec] px-4 py-1.5 text-xs font-semibold text-[#8c2d2d] transition hover:bg-[#f7dada] disabled:opacity-50"
                  >
                    {resetting ? "Resetting..." : "Reset Room"}
                  </button>
                )}
              </div>
              {statusMsg && <p className="mt-2 text-xs font-medium text-[#1b4d38]">{statusMsg}</p>}
              {error && <p className="mt-2 text-xs font-medium text-[#8c2d2d]">{error}</p>}
            </div>

            {sessionId && (
              <div className="h-32 w-32 shrink-0 rounded-2xl border border-[#123528]/15 bg-[#fffdf8] p-2 shadow-sm sm:h-40 sm:w-40">
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=6&color=123528&bgcolor=fffdf8&data=${encodeURIComponent(
                    shareUrl
                  )}`}
                  alt={`QR code for session ${sessionId}`}
                  className="h-full w-full rounded-xl object-contain"
                />
              </div>
            )}
          </div>

          {/* Live Active Round Banner */}
          <div className="mt-6 rounded-2xl border border-[#123528]/15 bg-[#123528] p-5 text-[#f6f2e9]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#e7cf8b]">
                Live Round Status
              </div>
              <span className="rounded-full bg-white/10 px-3 py-0.5 font-mono text-xs text-[#e7cf8b]">
                {hostState?.active_count ?? (active ? 1 : 0)} Playing Live
              </span>
            </div>
            {(hostState?.active_rounds && hostState.active_rounds.length > 0) ? (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {hostState.active_rounds.map((rnd, idx) => (
                  <div
                    key={`${rnd.player_name}-${rnd.department}-${idx}`}
                    className="rounded-xl border border-white/10 bg-white/5 p-3.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-serif text-xl text-white">{rnd.player_name}</span>
                      <span
                        className={`font-mono text-sm font-bold ${
                          rnd.remaining_seconds <= 15 ? "text-[#ffb8b8]" : "text-[#e7cf8b]"
                        }`}
                      >
                        {rnd.remaining_seconds}s
                      </span>
                    </div>
                    <div className="mt-1 truncate text-xs text-[#c7c0b2]">{rnd.department}</div>
                    <div className="mt-2 flex items-center justify-between font-mono text-xs text-[#f6f2e9]">
                      <span>
                        Tiles: {rnd.tiles_revealed}/{rnd.total_tiles}
                      </span>
                      <span className="text-[#e7cf8b]">{rnd.score} pts</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : active ? (
              <div className="mt-2 grid grid-cols-2 gap-4 sm:grid-cols-5">
                <div>
                  <div className="text-xs text-[#c7c0b2]">Active Player</div>
                  <div className="font-serif text-2xl">{active.player_name}</div>
                </div>
                <div>
                  <div className="text-xs text-[#c7c0b2]">Department</div>
                  <div className="font-serif text-xl">{active.department}</div>
                </div>
                <div>
                  <div className="text-xs text-[#c7c0b2]">Tiles Revealed</div>
                  <div className="font-mono text-2xl font-semibold">
                    {active.tiles_revealed} / {active.total_tiles}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-[#c7c0b2]">Current Score</div>
                  <div className="font-mono text-2xl font-semibold text-[#e7cf8b]">{active.score}</div>
                </div>
                <div>
                  <div className="text-xs text-[#c7c0b2]">Timer</div>
                  <div
                    className={`font-mono text-2xl font-bold ${
                      active.remaining_seconds <= 15 ? "text-[#ffb8b8]" : "text-white"
                    }`}
                  >
                    {active.remaining_seconds}s
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-1.5 text-sm text-[#c7c0b2]">
                Waiting for the next player to start a round...
              </p>
            )}
          </div>

          {/* Winner Podium */}
          {leaderboard.length > 0 && (
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {leaderboard.slice(0, 3).map((row, idx) => (
                <div
                  key={`host-podium-${row.round_id || row.player_name}-${idx}`}
                  className={`rounded-2xl border p-5 ${
                    idx === 0
                      ? "border-[#c9a45c]/70 bg-[#f6efe0]"
                      : "border-[#123528]/12 bg-[#f6f2e9]"
                  }`}
                >
                  <div className="font-mono text-xs uppercase tracking-[0.12em] text-[#7a5820]">
                    {idx === 0 ? "1st Place · Leader" : idx === 1 ? "2nd Place" : "3rd Place"}
                  </div>
                  <div className="mt-1 truncate font-serif text-3xl text-[#131614]">{row.player_name}</div>
                  <div className="mt-2 flex items-center justify-between font-mono text-sm text-[#656057]">
                    <span className="truncate">{row.department}</span>
                    <strong className="text-lg text-[#123528]">{row.score} pts</strong>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SpotlightCard>

        <Leaderboard
          leaderboard={leaderboard}
          sessionId={sessionId}
          onRefresh={() => fetchHostState(sessionId)}
          departments={departments}
          deptFilter={deptFilter}
          onDeptFilterChange={setDeptFilter}
        />
        <DepartmentStandings standings={hostState?.department_standings || []} sessionId={sessionId} />
      </main>
    </>
  );
}
