"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import gsap from "gsap";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { MagneticButton } from "@/components/MagneticButton";
import { Leaderboard } from "@/components/leaderboard/Leaderboard";
import { DepartmentStandings } from "@/components/leaderboard/DepartmentStandings";
import { QRCodeModal } from "@/components/session/QRCodeModal";
import { HowToPlayModal } from "@/components/game/HowToPlayModal";
import { launchConfetti, playFlipSound, playWinSound, playWrongSound } from "@/lib/gameEffects";
import type { DepartmentInfo, DepartmentStanding, FacultyOption, LeaderboardRow } from "@/lib/types";

export default function PlayPage() {
  const containerRef = useRef<HTMLDivElement>(null);

  const [sessionId, setSessionId] = useState<string>("");
  const [joinCodeInput, setJoinCodeInput] = useState<string>("");
  const [copiedMsg, setCopiedMsg] = useState<string>("");
  const [teams, setTeams] = useState<string[]>([]);
  const [newTeamInput, setNewTeamInput] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [playerDept, setPlayerDept] = useState("");
  const [participantType, setParticipantType] = useState<"faculty" | "team">("faculty");
  const [departments, setDepartments] = useState<DepartmentInfo[]>([]);
  const [completedDepts, setCompletedDepts] = useState<Set<string>>(new Set());
  const [selectedDept, setSelectedDept] = useState("");
  const [leaderboardDept, setLeaderboardDept] = useState("");
  const [deptStandings, setDeptStandings] = useState<DepartmentStanding[]>([]);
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
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [showRoomOptions, setShowRoomOptions] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const timerDeadlineRef = useRef<number | null>(null);

  const requestRailwaySessionCode = async (): Promise<{ session_id: string; teams: string[] }> => {
    const res = await fetch("/api/session/new", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.session_id) {
      throw new Error(data?.error || "Unable to create session on backend");
    }
    return {
      session_id: String(data.session_id).toUpperCase(),
      teams: Array.isArray(data.teams) ? data.teams : [],
    };
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const initSession = async () => {
      setSessionError("");
      try {
        const params = new URLSearchParams(window.location.search);
        const urlCode = (params.get("session") || "").trim().toUpperCase();
        const storedCode = sessionStorage.getItem("ep_session_id") || "";
        const targetCode = urlCode || storedCode;

        let sid = "";
        let serverTeams: string[] = [];

        if (targetCode) {
          const joinRes = await fetch("/api/session/join", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ session_id: targetCode }),
          });
          const joinData = await joinRes.json().catch(() => ({}));
          if (joinRes.ok && joinData?.session_id) {
            sid = String(joinData.session_id).toUpperCase();
            serverTeams = Array.isArray(joinData.teams) ? joinData.teams : [];
          } else {
            const created = await requestRailwaySessionCode();
            sid = created.session_id;
            serverTeams = created.teams;
            if (urlCode) {
              setCopiedMsg(`New session ${sid} started`);
              setTimeout(() => setCopiedMsg(""), 3000);
            }
          }
        } else {
          const created = await requestRailwaySessionCode();
          sid = created.session_id;
          serverTeams = created.teams;
        }

        if (cancelled) return;
        sessionStorage.setItem("ep_session_id", sid);
        if (urlCode !== sid) {
          const nextUrl = `${window.location.pathname}?session=${encodeURIComponent(sid)}`;
          window.history.replaceState({}, "", nextUrl);
        }
        setSessionId(sid);
        setJoinCodeInput(sid);
        setTeams(serverTeams);
        setPlayerName((prev) => (serverTeams.includes(prev) ? prev : serverTeams[0] || ""));

        // Recover active round if participant refreshed mid-game
        const savedRoundId = sessionStorage.getItem("ep_active_round_id");
        if (savedRoundId) {
          const stRes = await fetch(
            `/api/round/state?round_id=${encodeURIComponent(savedRoundId)}&session_id=${encodeURIComponent(sid)}`
          );
          if (stRes.ok) {
            const st = await stRes.json();
            if (!cancelled && st?.round_id) {
              setRoundId(st.round_id);
              setActiveDept(st.department);
              setPlayerName(st.player_name);
              setGridSize(st.grid_size);
              setPenaltyPerExtra(st.penalty_per_extra_tile);
              setScore(st.score);
              setRemainingSeconds(st.remaining_seconds ?? 90);
              setCanGuess(Boolean(st.can_guess));
              setHintSpec(st.hint_specialization || null);
              setFacultyOptions(st.faculty_options || []);
              const tileMap: Record<number, string> = {};
              for (const t of st.revealed_tiles || []) {
                tileMap[t.tile_index] = t.data_url;
              }
              setRevealedTiles(tileMap);
              if (st.status === "won" || st.status === "forfeited" || st.status === "expired") {
                setStatus(st.status);
                if (st.correct_faculty && st.full_photo_data_url) {
                  setResultInfo({
                    photoUrl: st.full_photo_data_url,
                    title: st.status === "won" ? `Correct! ${st.correct_faculty.name}` : `Answer: ${st.correct_faculty.name}`,
                    meta: `${st.correct_faculty.designation} · ${st.department} · Final Score: ${st.score}`,
                  });
                }
              } else {
                setStatus("active");
                setFeedback({ msg: "Round restored from server.", tone: "neutral" });
              }
            }
          } else {
            sessionStorage.removeItem("ep_active_round_id");
          }
        }
      } catch (err) {
        if (!cancelled) {
          setSessionError(err instanceof Error ? err.message : "Failed to initialize session");
        }
      }
    };
    initSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAddTeam = async () => {
    const clean = newTeamInput.trim();
    if (!clean || !sessionId || teams.length >= 500) return;
    setSessionError("");
    try {
      const res = await fetch("/api/session/teams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: sessionId,
          action: "add",
          team_name: clean,
          player_department: playerDept || selectedDept,
          participant_type: participantType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add team");
      setTeams(data.teams || []);
      setPlayerName(clean);
      setNewTeamInput("");
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : "Failed to add team");
    }
  };

  const handleRemoveTeam = async (name: string) => {
    if (!sessionId) return;
    setSessionError("");
    try {
      const res = await fetch("/api/session/teams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, action: "remove", team_name: name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to remove team");
      const next: string[] = data.teams || [];
      setTeams(next);
      if (playerName === name) setPlayerName(next[0] || "");
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : "Failed to remove team");
    }
  };

  const switchSessionCode = async (code: string) => {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!clean) return;
    setSessionError("");
    try {
      const res = await fetch("/api/session/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: clean }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Session not found or expired");
      if (typeof window !== "undefined") {
        sessionStorage.setItem("ep_session_id", clean);
        sessionStorage.removeItem("ep_active_round_id");
        window.history.replaceState({}, "", `${window.location.pathname}?session=${encodeURIComponent(clean)}`);
      }
      const nextTeams: string[] = data.teams || [];
      setSessionId(clean);
      setJoinCodeInput(clean);
      setTeams(nextTeams);
      setPlayerName(nextTeams[0] || "");
      setCompletedDepts(new Set());
      setLeaderboard([]);
      setCopiedMsg(`Joined ${clean}`);
      setTimeout(() => setCopiedMsg(""), 2000);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : "Failed to join session");
    }
  };

  const handleNewGameSession = async () => {
    setSessionError("");
    try {
      const created = await requestRailwaySessionCode();
      const freshSid = created.session_id;
      if (typeof window !== "undefined") {
        sessionStorage.setItem("ep_session_id", freshSid);
        sessionStorage.removeItem("ep_active_round_id");
        window.history.replaceState({}, "", `${window.location.pathname}?session=${encodeURIComponent(freshSid)}`);
      }
      setSessionId(freshSid);
      setJoinCodeInput(freshSid);
      setTeams(created.teams);
      setPlayerName(created.teams[0] || "");
      setCompletedDepts(new Set());
      setLeaderboard([]);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : "Failed to create new session");
    }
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

  const loadDepartments = useCallback(
    async (nameOverride?: string) => {
      const pName = (nameOverride ?? playerName).trim();
      const [dRes, pRes] = await Promise.all([
        fetch("/api/departments")
          .then((r) => r.json())
          .catch(() => ({ departments: [] })),
        sessionId && pName
          ? fetch("/api/progress", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ player_name: pName, session_id: sessionId }),
            })
              .then((r) => r.json())
              .catch(() => ({ completed_departments: [] }))
          : Promise.resolve({ completed_departments: [] }),
      ]);
      const avail: DepartmentInfo[] = (dRes.departments || []).filter((d: DepartmentInfo) => d.has_target);
      setDepartments(avail);
      setCompletedDepts(new Set(pRes.completed_departments || []));
      setSelectedDept((prev) => (prev && avail.some((a) => a.name === prev) ? prev : ""));
    },
    [playerName, sessionId]
  );

  const loadLeaderboard = useCallback(async () => {
    if (!sessionId) return;
    const deptQuery = leaderboardDept ? `&department=${encodeURIComponent(leaderboardDept)}` : "";
    const [lbRes, stRes] = await Promise.all([
      fetch(`/api/leaderboard?session_id=${encodeURIComponent(sessionId)}${deptQuery}`).then((r) => r.json()),
      fetch(`/api/leaderboard/departments?session_id=${encodeURIComponent(sessionId)}`)
        .then((r) => r.json())
        .catch(() => ({ standings: [] })),
    ]);
    setLeaderboard(lbRes.leaderboard || []);
    setDeptStandings(stRes.standings || []);
  }, [sessionId, leaderboardDept]);

  useEffect(() => {
    loadDepartments();
    if (sessionId) {
      loadLeaderboard();
    }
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
    const cleanName = playerName.trim();
    const myDept = (playerDept || selectedDept).trim();
    const dept = deptToPlay || selectedDept;
    if (!cleanName || !myDept || !dept) {
      setSessionError("Please enter your name and select your department before playing.");
      return;
    }
    setSessionError("");
    setStarting(true);
    try {
      // Auto-register player/team in backend session if not already listed
      if (sessionId && !teams.some((t) => t.toLowerCase() === cleanName.toLowerCase())) {
        const tRes = await fetch("/api/session/teams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            session_id: sessionId,
            action: "add",
            team_name: cleanName,
            player_department: myDept,
            participant_type: participantType,
          }),
        });
        if (tRes.ok) {
          const tData = await tRes.json();
          setTeams(tData.teams || []);
        }
      }
      const payload: Record<string, unknown> = {
        session_id: sessionId || "default",
        player_name: cleanName,
        department: dept,
        player_department: myDept,
        participant_type: participantType,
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
      setLeaderboardDept(data.department);
      setGridSize(data.grid_size);
      setTotalTiles(data.total_tiles);
      setPenaltyPerExtra(data.penalty_per_extra_tile);
      if (typeof window !== "undefined" && data.round_id) {
        sessionStorage.setItem("ep_active_round_id", data.round_id);
      }
      setScore(data.score);
      setRevealedTiles({});
      setPendingTiles(new Set());
      setCanGuess(false);
      setHintSpec(null);
      setRemainingSeconds(data.remaining_seconds ?? 90);
      timerDeadlineRef.current = null;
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
      if (typeof window !== "undefined" && data.round_id) {
        sessionStorage.setItem("ep_active_round_id", data.round_id);
      }
      setScore(data.score);
      if (typeof data.remaining_seconds === "number") {
        setRemainingSeconds(data.remaining_seconds);
        timerDeadlineRef.current = Date.now() + data.remaining_seconds * 1000;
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
        if (typeof window !== "undefined" && data.round_id) {
        sessionStorage.setItem("ep_active_round_id", data.round_id);
      }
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
    if (status !== "active" || revealedCount === 0) {
      timerDeadlineRef.current = null;
      return;
    }
    if (!timerDeadlineRef.current) {
      timerDeadlineRef.current = Date.now() + remainingSeconds * 1000;
    }
    const tick = () => {
      if (!timerDeadlineRef.current) return;
      const left = Math.max(0, Math.ceil((timerDeadlineRef.current - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left <= 0) {
        handleForfeit();
      }
    };
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, revealedCount]);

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
          {status === "idle" ? (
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
                      onClick={() => setShowHowToPlay(true)}
                      className="touch-manipulation rounded-full border border-[#a67c37]/35 bg-[#f6efe0] px-3 py-1 font-mono text-[0.7rem] font-medium text-[#7a5820] transition hover:bg-[#efe4cc]"
                    >
                      How to Play
                    </button>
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

                {sessionError && (
                  <div className="mt-3 rounded-xl border border-[#8c2d2d]/30 bg-[#fbecec] px-3.5 py-2 text-xs font-medium text-[#8c2d2d]">
                    {sessionError}
                  </div>
                )}

                {/* Compact Session Bar + Collapsible Room Options */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#a67c37]/30 bg-[#efe9db]/80 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                      Session:
                    </span>
                    <strong className="rounded-lg border border-[#123528]/15 bg-[#fffdf8] px-2.5 py-1 font-mono text-xs tracking-widest text-[#123528]">
                      {sessionId || "..."}
                    </strong>
                    <button
                      type="button"
                      onClick={() => setShowRoomOptions((v) => !v)}
                      className="touch-manipulation rounded-full border border-[#123528]/20 bg-[#fffdf8] px-3 py-1 text-xs font-semibold text-[#123528] transition hover:bg-[#f6f2e9]"
                    >
                      {showRoomOptions ? "Hide Room Options" : "Room & Roster Options"}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowQrModal(true)}
                      className="touch-manipulation rounded-full border border-[#a67c37]/40 bg-[#fffdf8] px-3 py-1 text-xs font-medium text-[#7a5820] transition hover:bg-[#f6efe0]"
                    >
                      Show QR
                    </button>
                    <Link
                      href={sessionId ? `/host?session=${encodeURIComponent(sessionId)}` : "/host"}
                      className="touch-manipulation rounded-full border border-[#123528]/20 bg-[#eaf3ee] px-3 py-1 text-xs font-semibold text-[#123528] no-underline transition hover:bg-[#dcebe2]"
                    >
                      Host Screen
                    </Link>
                  </div>
                </div>

                {showRoomOptions && (
                  <div className="mt-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#123528]/10 bg-[#fffdf8] px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={handleCopyInvite}
                        className="touch-manipulation rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1 text-xs font-medium text-[#131614] transition hover:bg-[#ebe4d5]"
                      >
                        {copiedMsg || "Copy Invite Link"}
                      </button>
                      <div className="flex w-full items-center gap-1.5 sm:w-auto">
                        <input
                          type="text"
                          value={joinCodeInput}
                          onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                          placeholder="Join code..."
                          className="min-w-0 flex-1 rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1 font-mono text-base uppercase outline-none focus:border-[#a67c37] sm:w-28 sm:text-xs"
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

                    {/* Session Participants & Teams (Supports 300+ Faculty) */}
                    <div className="rounded-2xl border border-[#123528]/10 bg-[#f6f2e9] p-3.5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                        Session Participants ({teams.length} / 500)
                      </span>
                      <div className="inline-flex rounded-full border border-[#123528]/15 bg-[#fffdf8] p-0.5">
                        {(
                          [
                            { val: "faculty", label: "Individual Faculty" },
                            { val: "team", label: "Department Team" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.val}
                            type="button"
                            onClick={() => setParticipantType(opt.val)}
                            className={`rounded-full px-2.5 py-0.5 text-[0.7rem] font-semibold transition ${
                              participantType === opt.val
                                ? "bg-[#123528] text-[#f6f2e9]"
                                : "text-[#656057] hover:text-[#131614]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex w-full gap-1.5 sm:w-auto">
                      <input
                        type="text"
                        value={newTeamInput}
                        onChange={(e) => setNewTeamInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleAddTeam();
                        }}
                        placeholder={participantType === "faculty" ? "Add faculty name..." : "Add team name..."}
                        disabled={teams.length >= 500}
                        className="min-w-0 flex-1 rounded-full border border-[#123528]/15 bg-[#fffdf8] px-3 py-1.5 text-base outline-none focus:border-[#a67c37] sm:w-44 sm:text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddTeam}
                        disabled={teams.length >= 500 || !newTeamInput.trim()}
                        className="touch-manipulation shrink-0 rounded-full bg-[#123528] px-3.5 py-1.5 text-xs font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] disabled:opacity-40"
                      >
                        + Add
                      </button>
                    </div>
                  </div>
                  <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {teams.length === 0 ? (
                      <span className="text-xs text-[#656057]">
                        No players or teams registered yet. Enter your name and department below to start.
                      </span>
                    ) : (
                      teams.map((t) => {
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
                            <button
                              type="button"
                              onClick={() => handleRemoveTeam(t)}
                              aria-label={`Remove ${t}`}
                              className="ml-0.5 opacity-75 hover:opacity-100"
                            >
                              ×
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
                  </div>
                )}

                <div className="mt-5 grid grid-cols-1 items-end gap-3.5 sm:mt-6 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      {participantType === "faculty" ? "Your Name *" : "Team Name *"}
                    </label>
                    <input
                      type="text"
                      required
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value)}
                      onBlur={() => loadDepartments()}
                      placeholder={participantType === "faculty" ? "e.g., Dr. Kavita Sharma" : "e.g., CS Eagles"}
                      className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Your Department *
                    </label>
                    <select
                      required
                      value={playerDept}
                      onChange={(e) => {
                        const d = e.target.value;
                        setPlayerDept(d);
                        if (!selectedDept) setSelectedDept(d);
                        setLeaderboardDept(d);
                      }}
                      className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                    >
                      <option value="">Select your department...</option>
                      {departments.map((d) => (
                        <option key={`my-${d.name}`} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#656057]">
                      Photo Department *
                    </label>
                    <select
                      required
                      value={selectedDept}
                      onChange={(e) => {
                        setSelectedDept(e.target.value);
                        setLeaderboardDept(e.target.value);
                      }}
                      className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                    >
                      {departments.length === 0 ? (
                        <option value="">Loading departments...</option>
                      ) : (
                        <>
                          <option value="">Select your department...</option>
                          {departments.map((d) => (
                            <option key={d.name} value={d.name}>
                              {d.name} ({d.grid_size}×{d.grid_size}, {d.faculty_count} faculty)
                              {completedDepts.has(d.name) ? " [Completed]" : ""}
                            </option>
                          ))}
                        </>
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
                      disabled={starting || !playerName.trim() || !selectedDept}
                      className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] shadow-sm transition hover:bg-[#1b4d38] disabled:opacity-45 sm:py-2.5"
                    >
                      {starting ? "Starting..." : "Start Round"}
                    </MagneticButton>
                    <MagneticButton
                      onClick={pickRandomDepartment}
                      disabled={starting || !playerName.trim() || departments.length === 0}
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
                        Search &amp; Tap Faculty Member ({filteredFaculty.length})
                      </label>
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Type name or specialization..."
                        className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2.5 text-base text-[#131614] outline-none transition focus:border-[#a67c37] focus:bg-[#fffdf8] sm:text-sm"
                      />
                    </div>
                    <div className="mb-4 max-h-44 overflow-y-auto rounded-xl border border-[#123528]/12 bg-[#f6f2e9] p-1.5">
                      {filteredFaculty.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-[#656057]">No matching faculty</div>
                      ) : (
                        filteredFaculty.map((f) => {
                          const active = selectedFacultyId === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setSelectedFacultyId(f.id)}
                              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition sm:text-sm ${
                                active
                                  ? "bg-[#123528] font-semibold text-[#f6f2e9]"
                                  : "text-[#131614] hover:bg-[#ebe4d5]"
                              }`}
                            >
                              <span className="truncate">{f.name}</span>
                              <span className={`ml-2 shrink-0 text-[0.68rem] ${active ? "text-[#e7cf8b]" : "text-[#656057]"}`}>
                                {f.designation}
                              </span>
                            </button>
                          );
                        })
                      )}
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

        <Leaderboard
          leaderboard={leaderboard}
          sessionId={sessionId}
          onRefresh={loadLeaderboard}
          departments={departments}
          deptFilter={leaderboardDept}
          onDeptFilterChange={setLeaderboardDept}
        />
        <DepartmentStandings standings={deptStandings} sessionId={sessionId} />
      </main>

      <QRCodeModal open={showQrModal} sessionId={sessionId} onClose={() => setShowQrModal(false)} />
      <HowToPlayModal open={showHowToPlay} onClose={() => setShowHowToPlay(false)} />
    </>
  );
}
