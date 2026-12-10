"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import gsap from "gsap";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { MagneticButton } from "@/components/MagneticButton";

interface DepartmentInfo {
  name: string;
  grid_size: number;
  faculty_count: number;
  has_target: boolean;
}

interface FacultyOption {
  id: string;
  name: string;
  department: string;
  designation: string;
}

interface LeaderboardRow {
  player_name: string;
  department: string;
  grid_size: number;
  tiles_used: number;
  score: number;
}

export default function PlayPage() {
  const containerRef = useRef<HTMLDivElement>(null);

  const [playerName, setPlayerName] = useState("Team Pine");
  const [departments, setDepartments] = useState<DepartmentInfo[]>([]);
  const [completedDepts, setCompletedDepts] = useState<Set<string>>(new Set());
  const [selectedDept, setSelectedDept] = useState("");
  const [gridOverride, setGridOverride] = useState("default");

  const [roundId, setRoundId] = useState<string | null>(null);
  const [activeDept, setActiveDept] = useState("");
  const [gridSize, setGridSize] = useState(4);
  const [totalTiles, setTotalTiles] = useState(16);
  const [penaltyPerExtra, setPenaltyPerExtra] = useState(10);
  const [score, setScore] = useState(100);
  const [revealedTiles, setRevealedTiles] = useState<Record<number, string>>({});
  const [pendingTiles, setPendingTiles] = useState<Set<number>>(new Set());
  const [canGuess, setCanGuess] = useState(false);
  const [status, setStatus] = useState<"idle" | "active" | "won" | "forfeited">("idle");

  const [facultyOptions, setFacultyOptions] = useState<FacultyOption[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedFacultyId, setSelectedFacultyId] = useState("");
  const [feedback, setFeedback] = useState<{ msg: string; tone: "neutral" | "error" | "success" }>({
    msg: "Flip any tile to begin. Your first clue has no deduction.",
    tone: "neutral",
  });
  const [clueLog, setClueLog] = useState<string[]>([]);
  const [resultInfo, setResultInfo] = useState<{
    photoUrl: string;
    title: string;
    meta: string;
  } | null>(null);

  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [starting, setStarting] = useState(false);

  const loadDepartments = useCallback(async (nameOverride?: string) => {
    const pName = (nameOverride ?? playerName).trim() || "Guest Team";
    const [dRes, pRes] = await Promise.all([
      fetch("/api/departments").then((r) => r.json()),
      fetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player_name: pName }),
      })
        .then((r) => r.json())
        .catch(() => ({ completed_departments: [] })),
    ]);
    const avail: DepartmentInfo[] = (dRes.departments || []).filter((d: DepartmentInfo) => d.has_target);
    setDepartments(avail);
    setCompletedDepts(new Set(pRes.completed_departments || []));
    setSelectedDept((prev) => (prev && avail.some((a) => a.name === prev) ? prev : avail[0]?.name || ""));
  }, [playerName]);

  const loadLeaderboard = useCallback(async () => {
    const res = await fetch("/api/leaderboard").then((r) => r.json());
    setLeaderboard(res.leaderboard || []);
  }, []);

  useEffect(() => {
    loadDepartments();
    loadLeaderboard();
  }, [loadDepartments, loadLeaderboard]);

  useEffect(() => {
    if (!containerRef.current) return;
    const ctx = gsap.context(() => {
      gsap.from(".gsap-reveal", {
        y: 16,
        opacity: 0,
        duration: 0.55,
        stagger: 0.08,
        ease: "power2.out",
        clearProps: "transform,opacity",
      });
    }, containerRef);
    return () => ctx.revert();
  }, []);

  const filteredFaculty = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return facultyOptions;
    return facultyOptions.filter(
      (f) => f.name.toLowerCase().includes(q) || f.designation.toLowerCase().includes(q)
    );
  }, [facultyOptions, searchQuery]);

  useEffect(() => {
    setSelectedFacultyId(filteredFaculty[0]?.id || "");
  }, [filteredFaculty]);

  const startRound = async (deptToPlay?: string) => {
    const dept = deptToPlay || selectedDept;
    if (!dept) return;
    setStarting(true);
    try {
      const payload: Record<string, unknown> = {
        player_name: playerName.trim() || "Guest Team",
        department: dept,
      };
      if (gridOverride === "4" || gridOverride === "5") {
        payload.grid_size = Number(gridOverride);
      }
      const res = await fetch("/api/round/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to start round");

      setRoundId(data.round_id);
      setActiveDept(data.department);
      setGridSize(data.grid_size);
      setTotalTiles(data.total_tiles);
      setPenaltyPerExtra(data.penalty_per_extra_tile);
      setScore(data.score);
      setRevealedTiles({});
      setPendingTiles(new Set());
      setCanGuess(false);
      setStatus("active");
      setFacultyOptions(data.faculty_options || []);
      setSearchQuery("");
      setClueLog([]);
      setResultInfo(null);
      setFeedback({
        msg: "Flip any tile to begin. Your first clue has no deduction.",
        tone: "neutral",
      });
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to start round");
    } finally {
      setStarting(false);
    }
  };

  const pickRandomDepartment = () => {
    if (departments.length === 0) return;
    const unplayed = departments.filter((d) => !completedDepts.has(d.name));
    const pool = unplayed.length > 0 ? unplayed : departments;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setSelectedDept(pick.name);
    startRound(pick.name);
  };

  const handleTileClick = async (idx: number) => {
    if (status !== "active" || revealedTiles[idx] || pendingTiles.has(idx) || !roundId) return;
    setPendingTiles((prev) => new Set(prev).add(idx));
    try {
      const res = await fetch("/api/round/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId, tile_index: idx }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reveal failed");

      setRevealedTiles((prev) => ({ ...prev, [idx]: data.data_url }));
      setCanGuess(data.can_guess);
      setScore(data.score);
      if (data.deduction === 0) {
        setClueLog((prev) => [...prev, `Tile #${idx + 1} flipped (Free first clue · Score: ${data.score})`]);
        setFeedback({
          msg: "First clue revealed with 0 deduction. Make your guess or flip another tile.",
          tone: "neutral",
        });
      } else {
        setClueLog((prev) => [...prev, `Tile #${idx + 1} flipped (-${data.deduction} pts · Score: ${data.score})`]);
        setFeedback({
          msg: `Tile #${idx + 1} revealed (-${data.deduction} pts). You may submit a guess now.`,
          tone: "neutral",
        });
      }
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Reveal failed", tone: "error" });
    } finally {
      setPendingTiles((prev) => {
        const next = new Set(prev);
        next.delete(idx);
        return next;
      });
    }
  };

  const handleGuess = async () => {
    if (!selectedFacultyId || status !== "active" || !roundId) return;
    setCanGuess(false);
    try {
      const res = await fetch("/api/round/guess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId, guessed_faculty_id: selectedFacultyId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Guess failed");

      const facLabel = facultyOptions.find((f) => f.id === selectedFacultyId)?.name || "";
      if (data.correct) {
        setStatus("won");
        setScore(data.score);
        setClueLog((prev) => [...prev, `Guessed ${facLabel} — CORRECT (${data.score} pts)`]);
        const title = `Correct! ${data.correct_faculty.name}`;
        setResultInfo({
          photoUrl: data.full_photo_data_url,
          title,
          meta: `${data.correct_faculty.designation} · ${activeDept} · Final Score: ${data.score} (${data.revealed_count} tiles)`,
        });
        setFeedback({ msg: title, tone: "success" });
        loadLeaderboard();
      } else {
        setCanGuess(data.can_guess);
        setClueLog((prev) => [...prev, `Guessed ${facLabel} — Incorrect`]);
        setFeedback({
          msg: `Not quite! Flip another tile for your next clue (-${penaltyPerExtra} pts).`,
          tone: "error",
        });
      }
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Guess failed", tone: "error" });
    }
  };

  const handleForfeit = async () => {
    if (status !== "active" || !roundId) return;
    try {
      const res = await fetch("/api/round/forfeit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Forfeit failed");
      setStatus("forfeited");
      setScore(0);
      const title = `Answer: ${data.correct_faculty.name}`;
      setResultInfo({
        photoUrl: data.full_photo_data_url,
        title,
        meta: `${data.correct_faculty.designation} · ${activeDept} · Round Forfeited (0 pts)`,
      });
      setFeedback({ msg: title, tone: "error" });
    } catch (err) {
      setFeedback({ msg: err instanceof Error ? err.message : "Forfeit failed", tone: "error" });
    }
  };

  const revealedCount = Object.keys(revealedTiles).length;

  return (
    <>
      <Navbar />
      <main ref={containerRef} className="mx-auto max-w-[1180px] px-6 py-8 pb-16">
        <AnimatePresence mode="wait">
          {status === "idle" ? (
            <motion.div
              key="setup"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <SpotlightCard className="gsap-reveal p-7">
                <div className="mb-2 font-mono text-[0.74rem] uppercase tracking-[0.14em] text-[#9a7b4f]">
                  Christmas Faculty Challenge
                </div>
                <h1 className="font-serif text-[clamp(2rem,4vw,2.75rem)] leading-[1.08] tracking-tight text-[#141413]">
                  Reveal one patch. <em className="italic text-[#1b7a4e]">Name the faculty.</em>
                </h1>
                <p className="mt-2 max-w-[64ch] text-[0.96rem] text-[#6b665e]">
                  Each department has one allotted mystery portrait. Your{" "}
                  <strong className="text-[#141413]">first tile flip is free</strong> (0 deduction); each
                  additional clue deducts points.
                </p>

                <div className="mt-6 grid grid-cols-1 items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Team / Player Name
                    </label>
                    <input
                      type="text"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      onBlur={() => loadDepartments()}
                      placeholder="e.g., Team Pine"
                      className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-sm text-[#141413] outline-none transition focus:border-[#9a7b4f] focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Department
                    </label>
                    <select
                      value={selectedDept}
                      onChange={(e) => setSelectedDept(e.target.value)}
                      className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-sm text-[#141413] outline-none transition focus:border-[#9a7b4f] focus:bg-white"
                    >
                      {departments.length === 0 ? (
                        <option value="">Loading departments...</option>
                      ) : (
                        departments.map((d) => (
                          <option key={d.name} value={d.name}>
                            {d.name} ({d.grid_size}×{d.grid_size}, {d.faculty_count} faculty)
                            {completedDepts.has(d.name) ? " [Completed]" : ""}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Grid Size
                    </label>
                    <select
                      value={gridOverride}
                      onChange={(e) => setGridOverride(e.target.value)}
                      className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-sm text-[#141413] outline-none transition focus:border-[#9a7b4f] focus:bg-white"
                    >
                      <option value="default">Department Default</option>
                      <option value="4">4 × 4 (16 Tiles, -10/extra)</option>
                      <option value="5">5 × 5 (25 Tiles, -8/extra)</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <MagneticButton
                      onClick={() => startRound()}
                      disabled={starting || !selectedDept}
                      className="rounded-full bg-[#141413] px-5 py-2.5 text-sm font-semibold text-[#f7f5f0] transition hover:bg-[#102a22] disabled:opacity-45"
                    >
                      {starting ? "Starting..." : "Start Round"}
                    </MagneticButton>
                    <MagneticButton
                      onClick={pickRandomDepartment}
                      disabled={starting || departments.length === 0}
                      title="Pick a random unplayed department"
                      className="rounded-full border border-[#141413]/15 px-4 py-2.5 text-sm font-semibold text-[#141413] transition hover:bg-[#ece8df] disabled:opacity-45"
                    >
                      Random
                    </MagneticButton>
                  </div>
                </div>
              </SpotlightCard>
            </motion.div>
          ) : (
            <motion.div
              key="board"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
              className="grid grid-cols-1 items-start gap-7 lg:grid-cols-[minmax(300px,510px)_1fr]"
            >
              {/* Left: Dark Editorial Tile Board */}
              <div className="rounded-[20px] border border-[#d4af37]/25 bg-[#0e0e14] p-5 text-[#f7f5f0] shadow-[0_24px_48px_-18px_rgba(14,14,20,0.35)]">
                <div className="mb-3.5 flex items-center justify-between font-mono text-xs text-[#b7b1a5]">
                  <span className="rounded-full border border-[#d4af37]/30 bg-[#d4af37]/15 px-3 py-1 text-[0.74rem] font-medium text-[#e7c96d]">
                    {activeDept}
                  </span>
                  <span>
                    {gridSize} × {gridSize} Grid
                  </span>
                </div>

                <div
                  className="tile-grid-perspective grid aspect-square w-full gap-[7px]"
                  style={{ gridTemplateColumns: `repeat(${gridSize}, 1fr)` }}
                >
                  {Array.from({ length: totalTiles }, (_, idx) => {
                    const imgUrl = revealedTiles[idx];
                    const isRevealed = Boolean(imgUrl);
                    const isPending = pendingTiles.has(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleTileClick(idx)}
                        aria-label={`Tile ${idx + 1}`}
                        className={`tile-card ${isRevealed ? "revealed cursor-default" : "cursor-pointer"}`}
                      >
                        <span
                          className={`tile-face flex items-center justify-center border font-mono text-sm font-medium tabular-nums transition ${
                            isPending
                              ? "animate-pulse border-[#d4af37] text-white"
                              : "border-[#d4af37]/25 text-[#f7f5f0]/80 hover:border-[#d4af37] hover:text-white"
                          }`}
                          style={{
                            background: "radial-gradient(circle at 30% 25%, #1c2420, #111513)",
                          }}
                        >
                          {idx + 1}
                        </span>
                        <span className="tile-face tile-back border border-white/15 bg-[#1a1a22]">
                          {imgUrl && (
                            <img
                              src={imgUrl}
                              alt={`Revealed tile ${idx + 1}`}
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Score, Guess Controls & Ledger */}
              <SpotlightCard className="p-7">
                <div className="mb-4 grid grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-3">
                    <div className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Score
                    </div>
                    <div className="mt-0.5 font-mono text-2xl font-medium tabular-nums text-[#141413]">
                      {score}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-3">
                    <div className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Tiles Flipped
                    </div>
                    <div className="mt-0.5 font-mono text-2xl font-medium tabular-nums text-[#141413]">
                      {revealedCount} / {totalTiles}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-3">
                    <div className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e]">
                      Next Flip
                    </div>
                    <div className="mt-0.5 font-mono text-2xl font-medium tabular-nums text-[#141413]">
                      {revealedCount === 0 ? "Free" : `-${penaltyPerExtra}`}
                    </div>
                  </div>
                </div>

                <div
                  className={`mb-4 rounded-xl border px-3.5 py-3 text-sm ${
                    feedback.tone === "error"
                      ? "border-[#8f2d2d]/25 bg-[#fbecec] text-[#8f2d2d]"
                      : feedback.tone === "success"
                      ? "border-[#1b7a4e]/30 bg-[#eaf5ef] text-[#102a22]"
                      : "border-[#141413]/10 bg-[#f7f5f0] text-[#141413]"
                  }`}
                >
                  {feedback.msg}
                </div>

                {status === "active" && (
                  <div>
                    <div className="mb-3">
                      <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                        Filter Faculty Name
                      </label>
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Type to filter department faculty..."
                        className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-sm text-[#141413] outline-none transition focus:border-[#9a7b4f] focus:bg-white"
                      />
                    </div>
                    <div className="mb-4">
                      <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                        Select Faculty Member
                      </label>
                      <select
                        value={selectedFacultyId}
                        onChange={(e) => setSelectedFacultyId(e.target.value)}
                        className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-sm text-[#141413] outline-none transition focus:border-[#9a7b4f] focus:bg-white"
                      >
                        {filteredFaculty.length === 0 ? (
                          <option value="">No matching faculty</option>
                        ) : (
                          filteredFaculty.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name} — {f.designation}
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <MagneticButton
                        onClick={handleGuess}
                        disabled={!canGuess || !selectedFacultyId}
                        className="rounded-full bg-[#1b7a4e] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#102a22] disabled:opacity-45"
                      >
                        Submit Guess
                      </MagneticButton>
                      <button
                        type="button"
                        onClick={handleForfeit}
                        className="rounded-full border border-[#141413]/15 px-4 py-2.5 text-sm font-semibold text-[#141413] transition hover:bg-[#ece8df]"
                      >
                        Reveal Answer
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStatus("idle");
                          loadDepartments();
                        }}
                        className="rounded-full border border-[#141413]/15 px-4 py-2.5 text-sm font-semibold text-[#141413] transition hover:bg-[#ece8df]"
                      >
                        Change Dept
                      </button>
                    </div>
                  </div>
                )}

                {resultInfo && (
                  <div className="mt-4 flex flex-col items-start gap-4 rounded-2xl border border-[#141413]/10 bg-[#f7f5f0] p-4 sm:flex-row sm:items-center">
                    <img
                      src={resultInfo.photoUrl}
                      alt="Faculty portrait"
                      className="animate-clockwise-open h-28 w-28 rounded-xl border-2 border-[#9a7b4f] object-cover"
                    />
                    <div>
                      <h3 className="font-serif text-2xl text-[#141413]">{resultInfo.title}</h3>
                      <p className="mt-1 mb-3 text-sm text-[#6b665e]">{resultInfo.meta}</p>
                      <MagneticButton
                        onClick={() => {
                          setStatus("idle");
                          loadDepartments();
                        }}
                        className="rounded-full bg-[#141413] px-5 py-2 text-sm font-semibold text-[#f7f5f0] transition hover:bg-[#102a22]"
                      >
                        Play Another Department
                      </MagneticButton>
                    </div>
                  </div>
                )}

                <div className="mt-5 border-t border-[#141413]/10 pt-3.5">
                  <div className="mb-1.5 font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Clue &amp; Guess Ledger
                  </div>
                  <ul className="m-0 list-disc pl-5 text-xs text-[#6b665e]">
                    {clueLog.map((entry, idx) => (
                      <li key={idx}>{entry}</li>
                    ))}
                  </ul>
                </div>
              </SpotlightCard>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Leaderboard */}
        <SpotlightCard className="gsap-reveal mt-7 p-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-serif text-[1.65rem] text-[#141413]">Event Leaderboard</h2>
            <button
              type="button"
              onClick={loadLeaderboard}
              className="rounded-full border border-[#141413]/15 px-4 py-1.5 text-sm font-medium text-[#141413] transition hover:bg-[#ece8df]"
            >
              Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-[#141413]/10 text-left font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                  <th className="px-3 py-2.5">#</th>
                  <th className="px-3 py-2.5">Player / Team</th>
                  <th className="px-3 py-2.5">Department</th>
                  <th className="px-3 py-2.5">Grid</th>
                  <th className="px-3 py-2.5">Tiles Used</th>
                  <th className="px-3 py-2.5">Score</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-[#6b665e]">
                      No completed rounds yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((row, idx) => (
                    <tr key={`${row.player_name}-${row.department}-${idx}`} className="border-b border-[#141413]/10">
                      <td className="px-3 py-2.5 font-mono">{idx + 1}</td>
                      <td className="px-3 py-2.5 font-semibold">{row.player_name}</td>
                      <td className="px-3 py-2.5">{row.department}</td>
                      <td className="px-3 py-2.5 font-mono">
                        {row.grid_size}×{row.grid_size}
                      </td>
                      <td className="px-3 py-2.5 font-mono">{row.tiles_used}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-[#1b7a4e]">{row.score}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SpotlightCard>
      </main>
    </>
  );
}
