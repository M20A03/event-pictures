"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import gsap from "gsap";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { MagneticButton } from "@/components/MagneticButton";
import { launchConfetti, playFlipSound, playWinSound, playWrongSound } from "@/lib/gameEffects";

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
  round_id?: string;
  player_name: string;
  department: string;
  grid_size: number;
  tiles_used: number;
  score: number;
}

export default function PlayPage() {
  const containerRef = useRef<HTMLDivElement>(null);

  const [sessionId, setSessionId] = useState<string>("");
  const [joinCodeInput, setJoinCodeInput] = useState<string>("");
  const [copiedMsg, setCopiedMsg] = useState<string>("");
  const [teams, setTeams] = useState<string[]>(["Team 1"]);
  const [newTeamInput, setNewTeamInput] = useState("");
  const [playerName, setPlayerName] = useState("Team 1");
  const [departments, setDepartments] = useState<DepartmentInfo[]>([]);
  const [completedDepts, setCompletedDepts] = useState<Set<string>>(new Set());
  const [selectedDept, setSelectedDept] = useState("");
  const [gridOverride, setGridOverride] = useState("default");
  const [roundMode, setRoundMode] = useState<"random" | "allotted">("random");
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [roundId, setRoundId] = useState<string | null>(null);
  const [activeDept, setActiveDept] = useState("");
  const [gridSize, setGridSize] = useState(4);
  const [totalTiles, setTotalTiles] = useState(16);
  const [penaltyPerExtra, setPenaltyPerExtra] = useState(10);
  const [score, setScore] = useState(100);
  const [revealedTiles, setRevealedTiles] = useState<Record<number, string>>({});
  const [pendingTiles, setPendingTiles] = useState<Set<number>>(new Set());
  const [canGuess, setCanGuess] = useState(false);
  const [hintSpec, setHintSpec] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(90);
  const [status, setStatus] = useState<"idle" | "active" | "won" | "forfeited" | "expired">("idle");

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
  const [showQrModal, setShowQrModal] = useState(false);
  const [hostView, setHostView] = useState(false);

  function makeFallbackCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "";
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  const requestRailwaySessionCode = async (): Promise<string> => {
    try {
      const res = await fetch("/api/session/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.session_id) return String(data.session_id).toUpperCase();
      }
    } catch {
      // fallback only if backend unreachable
    }
    return makeFallbackCode();
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const initSession = async () => {
      const params = new URLSearchParams(window.location.search);
      const urlCode = (params.get("session") || "").trim().toUpperCase();
      const storedCode = sessionStorage.getItem("ep_session_id") || "";
      const sid = urlCode || storedCode || (await requestRailwaySessionCode());
      if (cancelled) return;
      sessionStorage.setItem("ep_session_id", sid);
      if (urlCode !== sid) {
        const nextUrl = `${window.location.pathname}?session=${encodeURIComponent(sid)}`;
        window.history.replaceState({}, "", nextUrl);
      }
      setSessionId(sid);
      setJoinCodeInput(sid);
    };
    initSession();

    const savedTeams = sessionStorage.getItem("ep_teams");
    if (savedTeams) {
      try {
        const parsed = JSON.parse(savedTeams);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setTeams(parsed);
          setPlayerName(parsed[0]);
        }
      } catch {
        // ignore invalid storage
      }
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const syncTeams = (next: string[], active?: string) => {
    setTeams(next);
    if (typeof window !== "undefined") {
      sessionStorage.setItem("ep_teams", JSON.stringify(next));
    }
    if (active) setPlayerName(active);
  };

  const handleAddTeam = () => {
    const clean = newTeamInput.trim();
    if (!clean || teams.length >= 10 || teams.includes(clean)) return;
    const next = [...teams, clean];
    syncTeams(next, clean);
    setNewTeamInput("");
  };

  const handleRemoveTeam = (name: string) => {
    const remaining = teams.filter((t) => t !== name);
    const next = remaining.length > 0 ? remaining : ["Team 1"];
    syncTeams(next, playerName === name ? next[0] : playerName);
  };

  const handleDeleteLeaderboardRow = async (roundIdToDelete?: string) => {
    if (!roundIdToDelete) return;
    const res = await fetch("/api/round/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ round_id: roundIdToDelete }),
    });
    if (res.ok) {
      loadLeaderboard();
      loadDepartments();
    }
  };

  const switchSessionCode = (code: string) => {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!clean) return;
    if (typeof window !== "undefined") {
      sessionStorage.setItem("ep_session_id", clean);
      window.history.replaceState({}, "", `${window.location.pathname}?session=${encodeURIComponent(clean)}`);
    }
    setSessionId(clean);
    setJoinCodeInput(clean);
    setCompletedDepts(new Set());
    setLeaderboard([]);
    setCopiedMsg(`Joined ${clean}`);
    setTimeout(() => setCopiedMsg(""), 2000);
  };

  const handleNewGameSession = async () => {
    const freshSid = await requestRailwaySessionCode();
    if (typeof window !== "undefined") {
      sessionStorage.setItem("ep_session_id", freshSid);
      sessionStorage.setItem("ep_teams", JSON.stringify(["Team 1"]));
      window.history.replaceState({}, "", `${window.location.pathname}?session=${encodeURIComponent(freshSid)}`);
    }
    setSessionId(freshSid);
    setJoinCodeInput(freshSid);
    setTeams(["Team 1"]);
    setPlayerName("Team 1");
    setCompletedDepts(new Set());
    setLeaderboard([]);
  };

  const handleCopyInvite = async () => {
    if (typeof window === "undefined" || !sessionId) return;
    const shareUrl = `${window.location.origin}/?session=${encodeURIComponent(sessionId)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedMsg("Link copied!");
      setTimeout(() => setCopiedMsg(""), 2000);
    } catch {
      setCopiedMsg(shareUrl);
    }
  };

  const handleClearSessionLeaderboard = async () => {
    if (!sessionId) return;
    const res = await fetch("/api/session/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
    });
    if (res.ok) {
      setLeaderboard([]);
      setCompletedDepts(new Set());
    }
  };

  const loadDepartments = useCallback(
    async (nameOverride?: string) => {
      if (!sessionId) return;
      const pName = (nameOverride ?? playerName).trim() || "Guest Team";
      const [dRes, pRes] = await Promise.all([
        fetch("/api/departments").then((r) => r.json()),
        fetch("/api/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ player_name: pName, session_id: sessionId }),
        })
          .then((r) => r.json())
          .catch(() => ({ completed_departments: [] })),
      ]);
      const avail: DepartmentInfo[] = (dRes.departments || []).filter((d: DepartmentInfo) => d.has_target);
      setDepartments(avail);
      setCompletedDepts(new Set(pRes.completed_departments || []));
      setSelectedDept((prev) => (prev && avail.some((a) => a.name === prev) ? prev : avail[0]?.name || ""));
    },
    [playerName, sessionId]
  );

  const loadLeaderboard = useCallback(async () => {
    if (!sessionId) return;
    const res = await fetch(`/api/leaderboard?session_id=${encodeURIComponent(sessionId)}`).then((r) =>
      r.json()
    );
    setLeaderboard(res.leaderboard || []);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    loadDepartments();
    loadLeaderboard();
  }, [sessionId, loadDepartments, loadLeaderboard]);

  useEffect(() => {
    if (!sessionId) return;
    const poll = setInterval(() => {
      loadLeaderboard();
    }, 5000);
    return () => clearInterval(poll);
  }, [sessionId, loadLeaderboard]);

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
    return () => {
      cancelled = true;
    };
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
        session_id: sessionId || "default",
        player_name: playerName.trim() || "Guest Team",
        department: dept,
        mode: roundMode,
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
      setHintSpec(null);
      setRemainingSeconds(data.remaining_seconds ?? 90);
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
    // Optimistic instant 3D flip + sound at 0ms
    playFlipSound(soundEnabled);
    setPendingTiles((prev) => new Set(prev).add(idx));
    try {
      const res = await fetch("/api/round/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ round_id: roundId, tile_index: idx }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Reveal failed");

      if (data.status === "expired") {
        setStatus("expired");
        setScore(0);
        setRemainingSeconds(0);
        setResultInfo({
          photoUrl: data.full_photo_data_url,
          title: `Time's Up! ${data.correct_faculty.name}`,
          meta: `${data.correct_faculty.designation} · ${activeDept} · 0 pts`,
        });
        setFeedback({ msg: `Time's up! Answer: ${data.correct_faculty.name}`, tone: "error" });
        return;
      }

      setRevealedTiles((prev) => ({ ...prev, [idx]: data.data_url }));
      setCanGuess(data.can_guess);
      setScore(data.score);
      if (typeof data.remaining_seconds === "number") {
        setRemainingSeconds(data.remaining_seconds);
      }
      if (data.hint_specialization) {
        setHintSpec(data.hint_specialization);
      }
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

      if (data.status === "expired") {
        setStatus("expired");
        setScore(0);
        setRemainingSeconds(0);
        setResultInfo({
          photoUrl: data.full_photo_data_url,
          title: `Time's Up! ${data.correct_faculty.name}`,
          meta: `${data.correct_faculty.designation} · ${activeDept} · 0 pts`,
        });
        setFeedback({ msg: `Time's up! Answer: ${data.correct_faculty.name}`, tone: "error" });
        return;
      }

      const facLabel = facultyOptions.find((f) => f.id === selectedFacultyId)?.name || "";
      if (data.correct) {
        setStatus("won");
        setScore(data.score);
        playWinSound(soundEnabled);
        launchConfetti();
        const bonusNote = data.speed_bonus ? ` (incl. +${data.speed_bonus} speed bonus)` : "";
        setClueLog((prev) => [...prev, `Guessed ${facLabel} — CORRECT (${data.score} pts${bonusNote})`]);
        const title = `Correct! ${data.correct_faculty.name}`;
        setResultInfo({
          photoUrl: data.full_photo_data_url,
          title,
          meta: `${data.correct_faculty.designation} · ${activeDept} · Final Score: ${data.score}${bonusNote} (${data.revealed_count} tiles)`,
        });
        setFeedback({ msg: title, tone: "success" });
        loadLeaderboard();
      } else {
        playWrongSound(soundEnabled);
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

  useEffect(() => {
    if (status !== "active" || revealedCount === 0) return;
    if (remainingSeconds <= 0) {
      handleForfeit();
      return;
    }
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, revealedCount, remainingSeconds]);

  const handleShareResult = async () => {
    if (!resultInfo) return;
    const text = `Event Pictures (${activeDept}): ${resultInfo.title} — ${resultInfo.meta} | Join session ${sessionId}`;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "Event Pictures Result", text, url: window.location.href });
        return;
      } catch {
        // fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg("Result copied!");
      setTimeout(() => setCopiedMsg(""), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <>
      <Navbar />
      <main ref={containerRef} className="mx-auto max-w-[1180px] px-3.5 py-5 pb-12 sm:px-6 sm:py-8 sm:pb-16">
        <AnimatePresence mode="wait">
          {hostView ? (
            <motion.div
              key="host-view"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <SpotlightCard className="p-5 sm:p-8">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#123528]/10 pb-5">
                  <div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-1 font-mono text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-[#123528]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#1b7a4e]" />
                      Host Projector View
                    </span>
                    <h1 className="mt-2 font-serif text-3xl text-[#131614] sm:text-4xl">
                      Join Session:{" "}
                      <span className="rounded-xl border border-[#a67c37]/35 bg-[#efe9db] px-3 py-0.5 font-mono text-2xl tracking-widest text-[#123528] sm:text-3xl">
                        {sessionId || "..."}
                      </span>
                    </h1>
                    <p className="mt-1.5 text-sm text-[#656057]">
                      Scan the QR code or enter the 6-character code at{" "}
                      <strong className="text-[#123528]">event-pictures.vercel.app</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="h-28 w-28 shrink-0 rounded-2xl border border-[#123528]/15 bg-[#fffdf8] p-1.5 shadow-xs sm:h-32 sm:w-32">
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=6&color=123528&bgcolor=fffdf8&data=${encodeURIComponent(
                          typeof window !== "undefined"
                            ? `${window.location.origin}/?session=${sessionId}`
                            : `https://event-pictures.vercel.app/?session=${sessionId}`
                        )}`}
                        alt={`QR code for session ${sessionId}`}
                        className="h-full w-full rounded-xl object-contain"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setHostView(false)}
                      className="touch-manipulation rounded-full bg-[#123528] px-4 py-2.5 text-xs font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] sm:text-sm"
                    >
                      Back to Game
                    </button>
                  </div>
                </div>

                {leaderboard.length > 0 && (
                  <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {leaderboard.slice(0, 3).map((row, idx) => (
                      <div
                        key={`podium-${row.round_id || row.player_name}-${idx}`}
                        className={`rounded-2xl border p-4 ${
                          idx === 0
                            ? "border-[#c9a45c]/60 bg-[#f6efe0]"
                            : "border-[#123528]/12 bg-[#f6f2e9]"
                        }`}
                      >
                        <div className="font-mono text-[0.68rem] uppercase tracking-[0.1em] text-[#7a5820]">
                          {idx === 0 ? "1st Place" : idx === 1 ? "2nd Place" : "3rd Place"}
                        </div>
                        <div className="mt-1 truncate font-serif text-2xl text-[#131614]">{row.player_name}</div>
                        <div className="mt-1 flex items-center justify-between font-mono text-xs text-[#656057]">
                          <span className="truncate">{row.department}</span>
                          <strong className="text-sm text-[#123528]">{row.score} pts</strong>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SpotlightCard>
            </motion.div>
          ) : status === "idle" ? (
            <motion.div
              key="setup"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <SpotlightCard className="gsap-reveal p-4 sm:p-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded-full border border-[#123528]/15 bg-[#123528]/8 px-3 py-1 font-mono text-[0.68rem] font-medium uppercase tracking-[0.14em] text-[#123528] sm:text-[0.72rem]">
                    Christmas Faculty Challenge
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleNewGameSession}
                      className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1 font-mono text-[0.7rem] font-medium text-[#131614] transition hover:bg-[#ebe4d5]"
                    >
                      New Game Session
                    </button>
                    <button
                      type="button"
                      onClick={() => setSoundEnabled((s) => !s)}
                      className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1 font-mono text-[0.7rem] text-[#656057] transition hover:bg-[#ebe4d5]"
                    >
                      Sound: {soundEnabled ? "ON" : "OFF"}
                    </button>
                  </div>
                </div>
                <h1 className="font-serif text-[1.95rem] leading-[1.06] tracking-tight text-[#131614] sm:text-[clamp(2.1rem,4.2vw,2.9rem)]">
                  Reveal one patch. <em className="italic text-[#1b4d38]">Name the faculty.</em>
                </h1>
                <p className="mt-2 max-w-[64ch] text-sm text-[#656057] sm:text-[0.96rem]">
                  Add up to 10 teams for your session, flip a tile, and identify the faculty member.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-1 font-mono text-[0.68rem] font-medium text-[#123528]">
                    1st Tile Free (0 pts)
                  </span>
                  <span className="rounded-full border border-[#a67c37]/25 bg-[#f6efe0] px-3 py-1 font-mono text-[0.68rem] font-medium text-[#7a5820]">
                    Extra Tiles: -10 (4×4) / -8 (5×5)
                  </span>
                  <span className="rounded-full border border-[#123528]/12 bg-[#f6f2e9] px-3 py-1 font-mono text-[0.68rem] text-[#656057]">
                    90s Clock · +10 Speed Bonus (≥30s left)
                  </span>
                </div>

                {/* Shared Session Code & Invite Bar */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#a67c37]/30 bg-[#efe9db]/80 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                      Session Code:
                    </span>
                    <strong className="rounded-lg border border-[#123528]/15 bg-[#fffdf8] px-2.5 py-1 font-mono text-xs tracking-widest text-[#123528]">
                      {sessionId || "..."}
                    </strong>
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#fffdf8] px-3 py-1 text-xs font-medium text-[#131614] transition hover:bg-[#f6f2e9]"
                    >
                      {copiedMsg || "Copy Invite Link"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowQrModal(true)}
                      className="touch-manipulation rounded-full border border-[#a67c37]/40 bg-[#fffdf8] px-3 py-1 text-xs font-medium text-[#7a5820] transition hover:bg-[#f6efe0]"
                    >
                      Show QR
                    </button>
                    <button
                      type="button"
                      onClick={() => setHostView(true)}
                      className="touch-manipulation rounded-full border border-[#123528]/20 bg-[#eaf3ee] px-3 py-1 text-xs font-semibold text-[#123528] transition hover:bg-[#dcebe2]"
                    >
                      Host View
                    </button>
                  </div>
                  <div className="flex w-full items-center gap-1.5 sm:w-auto">
                    <input
                      type="text"
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      placeholder="Join code..."
                      className="min-w-0 flex-1 rounded-full border border-[#123528]/15 bg-[#fffdf8] px-3 py-1 font-mono text-base uppercase outline-none focus:border-[#a67c37] sm:w-28 sm:text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => switchSessionCode(joinCodeInput)}
                      className="touch-manipulation shrink-0 rounded-full bg-[#123528] px-3.5 py-1 text-xs font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38]"
                    >
                      Join
                    </button>
                  </div>
                </div>

                {/* Multi-Team Roster (Up to 10 Teams) */}
                <div className="mt-4 rounded-2xl border border-[#123528]/10 bg-[#f6f2e9] p-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                      Session Teams ({teams.length} / 10)
                    </span>
                    <div className="flex w-full gap-1.5 sm:w-auto">
                      <input
                        type="text"
                        value={newTeamInput}
                        onChange={(e) => setNewTeamInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleAddTeam();
                        }}
                        placeholder="Add team name..."
                        disabled={teams.length >= 10}
                        className="min-w-0 flex-1 rounded-full border border-[#123528]/15 bg-[#fffdf8] px-3 py-1.5 text-base outline-none focus:border-[#a67c37] sm:w-44 sm:text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddTeam}
                        disabled={teams.length >= 10 || !newTeamInput.trim()}
                        className="touch-manipulation shrink-0 rounded-full bg-[#123528] px-3.5 py-1.5 text-xs font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] disabled:opacity-40"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {teams.map((t) => {
                      const active = playerName === t;
                      return (
                        <div
                          key={t}
                          className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition ${
                            active
                              ? "border-[#123528] bg-[#123528] text-[#f6f2e9] ring-2 ring-[#c9a45c]/35"
                              : "border-[#123528]/15 bg-[#fffdf8] text-[#131614] hover:border-[#a67c37]/50"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPlayerName(t);
                              loadDepartments(t);
                            }}
                            className="touch-manipulation cursor-pointer bg-transparent p-0 text-inherit"
                          >
                            {t}
                          </button>
                          {(teams.length > 1 || t !== "Team 1") && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTeam(t)}
                              aria-label={`Remove ${t}`}
                              className="ml-0.5 opacity-75 hover:opacity-100"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-1 items-end gap-3.5 sm:mt-6 sm:grid-cols-2 sm:gap-4 lg:grid-cols-5">
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Team / Player Name
                    </label>
                    <input
                      type="text"
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      onBlur={() => loadDepartments()}
                      placeholder="e.g., Team Pine"
                      className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Department
                    </label>
                    <select
                      value={selectedDept}
                      onChange={(e) => setSelectedDept(e.target.value)}
                      className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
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
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Grid Size
                    </label>
                    <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#123528]/12 bg-[#f6f2e9] p-1">
                      {[
                        { val: "default", label: "Auto" },
                        { val: "4", label: "4×4" },
                        { val: "5", label: "5×5" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => setGridOverride(opt.val)}
                          className={`touch-manipulation rounded-lg py-2 font-mono text-xs font-semibold transition ${
                            gridOverride === opt.val
                              ? "bg-[#123528] text-[#f6f2e9] shadow-xs"
                              : "text-[#656057] hover:text-[#131614]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Selection Mode
                    </label>
                    <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#123528]/12 bg-[#f6f2e9] p-1">
                      {[
                        { val: "random", label: "Random" },
                        { val: "allotted", label: "Allotted" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => setRoundMode(opt.val as "random" | "allotted")}
                          className={`touch-manipulation rounded-lg py-2 text-xs font-semibold transition ${
                            roundMode === opt.val
                              ? "bg-[#123528] text-[#f6f2e9] shadow-xs"
                              : "text-[#656057] hover:text-[#131614]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <MagneticButton
                      wrapperClassName="flex-1"
                      onClick={() => startRound()}
                      disabled={starting || !selectedDept}
                      className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] shadow-sm transition hover:bg-[#1b4d38] disabled:opacity-45 sm:py-2.5"
                    >
                      {starting ? "Starting..." : "Start Round"}
                    </MagneticButton>
                    <MagneticButton
                      onClick={pickRandomDepartment}
                      disabled={starting || departments.length === 0}
                      title="Pick a random unplayed department"
                      className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-4 py-3 text-sm font-semibold text-[#131614] transition hover:bg-[#ebe4d5] disabled:opacity-45 sm:py-2.5"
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
              className="grid grid-cols-1 items-start gap-5 sm:gap-7 lg:grid-cols-[minmax(300px,510px)_1fr]"
            >
              {/* Left: Deep Evergreen Editorial Tile Board */}
              <div className="rounded-[20px] border border-[#c9a45c]/30 bg-gradient-to-b from-[#102920] to-[#0a1a14] p-3.5 text-[#f6f2e9] shadow-[0_24px_48px_-18px_rgba(10,26,20,0.45)] sm:rounded-[22px] sm:p-5">
                <div className="mb-2.5 flex items-center justify-between gap-2 font-mono text-[0.7rem] text-[#c7c0b2] sm:text-xs">
                  <span className="truncate rounded-full border border-[#c9a45c]/35 bg-[#c9a45c]/15 px-2.5 py-1 text-[0.7rem] font-medium text-[#e7cf8b] sm:px-3 sm:text-[0.74rem]">
                    {activeDept}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 font-mono text-[0.72rem] font-semibold tabular-nums ${
                        remainingSeconds <= 15
                          ? "border-[#b83b3b]/70 bg-[#8c2d2d]/40 text-[#ffb8b8]"
                          : "border-[#c9a45c]/35 bg-[#c9a45c]/15 text-[#e7cf8b]"
                      }`}
                    >
                      {remainingSeconds}s
                    </span>
                    <button
                      type="button"
                      onClick={() => setSoundEnabled((s) => !s)}
                      className="touch-manipulation rounded-full border border-white/15 px-2.5 py-0.5 text-[0.68rem] text-[#c7c0b2] transition hover:border-[#c9a45c] hover:text-white"
                    >
                      {soundEnabled ? "Sound On" : "Muted"}
                    </button>
                    <span>
                      {gridSize} × {gridSize}
                    </span>
                  </div>
                </div>
                <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full transition-all duration-500 ${
                      remainingSeconds <= 15 ? "bg-[#c84b4b]" : "bg-[#c9a45c]"
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, (remainingSeconds / 90) * 100))}%` }}
                  />
                </div>

                <div
                  className="tile-grid-perspective grid aspect-square w-full gap-[4px] sm:gap-[7px]"
                  style={{ gridTemplateColumns: `repeat(${gridSize}, 1fr)` }}
                >
                  {Array.from({ length: totalTiles }, (_, idx) => {
                    const imgUrl = revealedTiles[idx];
                    const isPending = pendingTiles.has(idx);
                    const isFlipped = Boolean(imgUrl) || isPending;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleTileClick(idx)}
                        aria-label={`Tile ${idx + 1}`}
                        className={`tile-card touch-manipulation ${isFlipped ? "revealed cursor-default" : "cursor-pointer"}`}
                      >
                        <span
                          className="tile-face flex items-center justify-center rounded-[7px] border border-[#c9a45c]/25 font-mono text-xs font-medium tabular-nums text-[#e7cf8b]/85 transition hover:border-[#c9a45c] hover:text-white sm:rounded-[10px] sm:text-sm"
                          style={{
                            background: "radial-gradient(circle at 30% 25%, #194233, #0e241c)",
                          }}
                        >
                          {idx + 1}
                        </span>
                        <span className="tile-face tile-back rounded-[7px] border border-[#c9a45c]/30 bg-[#132b22] sm:rounded-[10px]">
                          {imgUrl ? (
                            <img
                              src={imgUrl}
                              alt={`Revealed tile ${idx + 1}`}
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="flex h-full w-full animate-pulse items-center justify-center bg-[#153126] font-mono text-[0.65rem] text-[#e7cf8b]">
                              ...
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Score, Hint, Guess Controls & Ledger */}
              <SpotlightCard className="p-4 sm:p-7">
                <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-2.5 py-2.5 sm:rounded-2xl sm:px-3.5 sm:py-3">
                    <div className="font-mono text-[0.62rem] uppercase tracking-[0.08em] text-[#656057] sm:text-[0.68rem]">
                      Score
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#123528] sm:text-2xl">
                      {score}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-2.5 py-2.5 sm:rounded-2xl sm:px-3.5 sm:py-3">
                    <div className="font-mono text-[0.62rem] uppercase tracking-[0.08em] text-[#656057] sm:text-[0.68rem]">
                      Tiles
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-medium tabular-nums text-[#131614] sm:text-2xl">
                      {revealedCount}/{totalTiles}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-2.5 py-2.5 sm:rounded-2xl sm:px-3.5 sm:py-3">
                    <div className="font-mono text-[0.62rem] uppercase tracking-[0.08em] text-[#656057] sm:text-[0.68rem]">
                      Next Flip
                    </div>
                    <div className="mt-0.5 font-mono text-lg font-medium tabular-nums text-[#1b4d38] sm:text-2xl">
                      {revealedCount === 0 ? "Free" : `-${penaltyPerExtra}`}
                    </div>
                  </div>
                </div>

                {hintSpec && (
                  <div className="mb-3 rounded-xl border border-[#a67c37]/30 bg-[#efe9db]/70 px-3.5 py-2 font-mono text-xs text-[#6e501b]">
                    Clue Unlocked · Specialization: <strong>{hintSpec}</strong>
                  </div>
                )}

                <div
                  className={`mb-4 rounded-xl border px-3.5 py-3 text-sm ${
                    feedback.tone === "error"
                      ? "border-[#8c2d2d]/25 bg-[#fbecec] text-[#8c2d2d]"
                      : feedback.tone === "success"
                      ? "border-[#123528]/25 bg-[#eaf3ee] text-[#123528]"
                      : "border-[#123528]/10 bg-[#f6f2e9] text-[#131614]"
                  }`}
                >
                  {feedback.msg}
                </div>

                {status === "active" && (
                  <div>
                    <div className="mb-3">
                      <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                        Filter Faculty Name
                      </label>
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Type to filter department faculty..."
                        className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                      />
                    </div>
                    <div className="mb-4">
                      <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                        Select Faculty Member
                      </label>
                      <select
                        value={selectedFacultyId}
                        onChange={(e) => setSelectedFacultyId(e.target.value)}
                        className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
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
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-2.5">
                      <MagneticButton
                        wrapperClassName="w-full sm:w-auto"
                        onClick={handleGuess}
                        disabled={!canGuess || !selectedFacultyId}
                        className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] shadow-sm transition hover:bg-[#1b4d38] disabled:opacity-45 sm:w-auto sm:py-2.5"
                      >
                        Submit Guess
                      </MagneticButton>
                      <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-2.5">
                        <button
                          type="button"
                          onClick={handleForfeit}
                          className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-4 py-2.5 text-sm font-semibold text-[#131614] transition hover:bg-[#ebe4d5]"
                        >
                          Reveal Answer
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStatus("idle");
                            loadDepartments();
                          }}
                          className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-4 py-2.5 text-sm font-semibold text-[#131614] transition hover:bg-[#ebe4d5]"
                        >
                          Change Dept
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {resultInfo && (
                  <div className="mt-4 flex flex-col items-center gap-4 rounded-2xl border border-[#a67c37]/35 bg-[#f6f2e9] p-4 text-center sm:flex-row sm:items-center sm:text-left">
                    <img
                      src={resultInfo.photoUrl}
                      alt="Faculty portrait"
                      className="animate-clockwise-open h-28 w-28 shrink-0 rounded-xl border-2 border-[#a67c37] object-cover shadow-sm"
                    />
                    <div className="w-full">
                      <h3 className="font-serif text-2xl text-[#131614]">{resultInfo.title}</h3>
                      <p className="mt-1 mb-3 text-sm text-[#656057]">{resultInfo.meta}</p>
                      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                        {roundMode === "random" && (
                          <MagneticButton
                            wrapperClassName="w-full sm:w-auto"
                            onClick={() => startRound(activeDept)}
                            className="w-full rounded-full bg-[#123528] px-5 py-2.5 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] sm:w-auto sm:py-2"
                          >
                            Next Person ({activeDept})
                          </MagneticButton>
                        )}
                        <button
                          type="button"
                          onClick={handleShareResult}
                          className="touch-manipulation rounded-full border border-[#a67c37]/45 bg-[#fffdf8] px-4 py-2 text-sm font-semibold text-[#131614] transition hover:bg-[#efe9db]"
                        >
                          {copiedMsg || "Share Result"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStatus("idle");
                            loadDepartments();
                          }}
                          className="touch-manipulation rounded-full border border-[#123528]/15 px-4 py-2 text-sm font-semibold text-[#131614] transition hover:bg-[#ebe4d5]"
                        >
                          {roundMode === "allotted" ? "Play Another Department" : "Switch Dept"}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-5 border-t border-[#123528]/10 pt-3.5">
                  <div className="mb-1.5 font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                    Clue &amp; Guess Ledger
                  </div>
                  <ul className="m-0 list-disc pl-5 text-xs text-[#656057]">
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleClearSessionLeaderboard}
                className="touch-manipulation rounded-full border border-[#8c2d2d]/30 px-3 py-1.5 text-xs font-medium text-[#8c2d2d] transition hover:bg-[#fbecec] sm:px-3.5 sm:text-sm"
              >
                Clear Session
              </button>
              <button
                type="button"
                onClick={loadLeaderboard}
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
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-4 text-[#656057]">
                      No completed rounds yet.
                    </td>
                  </tr>
                ) : (
                  leaderboard.map((row, idx) => (
                    <tr key={`${row.round_id || row.player_name}-${idx}`} className="border-b border-[#123528]/10 transition hover:bg-[#f6f2e9]/70">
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
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-semibold text-[#131614] sm:px-3">{row.player_name}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 text-[#656057] sm:px-3">{row.department}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">
                        {row.grid_size}×{row.grid_size}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{row.tiles_used}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono font-semibold text-[#1b4d38] sm:px-3">
                        {row.score}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">
                        <button
                          type="button"
                          onClick={() => handleDeleteLeaderboardRow(row.round_id)}
                          className="touch-manipulation rounded-full border border-[#8c2d2d]/30 px-2.5 py-0.5 text-xs font-medium text-[#8c2d2d] transition hover:bg-[#fbecec]"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </SpotlightCard>
      </main>

      {showQrModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#123528]/45 p-4 backdrop-blur-xs"
          onClick={() => setShowQrModal(false)}
        >
          <div
            className="w-full max-w-xs rounded-[22px] border border-[#a67c37]/40 bg-[#fffdf8] p-6 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="inline-flex rounded-full border border-[#123528]/15 bg-[#eaf3ee] px-3 py-0.5 font-mono text-[0.66rem] font-semibold uppercase tracking-[0.12em] text-[#123528]">
              Scan to Join Session
            </span>
            <h3 className="mt-2 font-serif text-2xl text-[#131614]">
              Code: <span className="font-mono tracking-wider text-[#123528]">{sessionId}</span>
            </h3>
            <div className="mx-auto my-4 flex h-56 w-56 items-center justify-center rounded-2xl border border-[#123528]/12 bg-[#fffdf8] p-2">
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&color=123528&bgcolor=fffdf8&data=${encodeURIComponent(
                  typeof window !== "undefined"
                    ? `${window.location.origin}/?session=${sessionId}`
                    : `https://event-pictures.vercel.app/?session=${sessionId}`
                )}`}
                alt={`QR code for session ${sessionId}`}
                className="h-full w-full rounded-xl object-contain"
              />
            </div>
            <p className="mb-4 text-xs text-[#656057]">
              Teams scanning this QR code will automatically join your shared leaderboard.
            </p>
            <button
              type="button"
              onClick={() => setShowQrModal(false)}
              className="touch-manipulation w-full rounded-full bg-[#123528] px-4 py-2.5 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
