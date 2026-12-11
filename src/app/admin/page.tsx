"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { MagneticButton } from "@/components/MagneticButton";
import type { AdminStats, DepartmentInfo, FacultyOption, GameConfig, LeaderboardRow, SessionRecords, SessionSummary } from "@/lib/types";

type AdminTab = "overview" | "faculty" | "departments" | "config";

export default function AdminPage() {
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [departments, setDepartments] = useState<DepartmentInfo[]>([]);
  const [faculty, setFaculty] = useState<FacultyOption[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionRecords, setSelectedSessionRecords] = useState<SessionRecords | null>(null);
  const [loadingSessionRecords, setLoadingSessionRecords] = useState(false);
  const [lbSessionFilter, setLbSessionFilter] = useState("ALL");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [config, setConfig] = useState<GameConfig>({
    event_title: "Christmas Faculty Challenge",
    duration_seconds: 90,
    penalty_4x4: 10,
    penalty_5x5: 8,
    speed_bonus_points: 10,
    speed_bonus_threshold: 30,
  });

  const [allotmentDraft, setAllotmentDraft] = useState<Record<string, { targetId: string; gridSize: number }>>({});
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptGrid, setNewDeptGrid] = useState(4);

  const [facSearch, setFacSearch] = useState("");
  const [facDeptFilter, setFacDeptFilter] = useState("ALL");
  const [editingFac, setEditingFac] = useState<FacultyOption | null>(null);

  const [facName, setFacName] = useState("");
  const [facDept, setFacDept] = useState("");
  const [facDesig, setFacDesig] = useState("Professor");
  const [facGrid, setFacGrid] = useState(4);
  const [cropFocus, setCropFocus] = useState<"center" | "top" | "bottom">("top");
  const [facUrl, setFacUrl] = useState("");
  const [fileDataUrl, setFileDataUrl] = useState("");
  const [setAsTarget, setSetAsTarget] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState("");

  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/session", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled) setUnlocked(Boolean(data?.authenticated));
      })
      .catch(() => {
        if (!cancelled) setUnlocked(false);
      })
      .finally(() => {
        if (!cancelled) setCheckingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const verifyPin = async () => {
    setPinError("");
    setLoggingIn(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pinInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setPinInput("");
        setUnlocked(true);
      } else {
        setPinError(data.error || "Incorrect Admin PIN.");
      }
    } catch {
      setPinError("Unable to reach authentication server.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/admin/logout", { method: "POST", credentials: "include" }).catch(() => {});
    setUnlocked(false);
    setDepartments([]);
    setFaculty([]);
    setLeaderboard([]);
  };

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const [ovRes, lbRes] = await Promise.all([
        fetch("/api/admin/overview", { credentials: "include" }),
        fetch("/api/leaderboard", { credentials: "include" }),
      ]);
      if (ovRes.status === 401) {
        setUnlocked(false);
        return;
      }
      const res = await ovRes.json();
      if (!ovRes.ok) throw new Error(res.error || "Failed to load admin overview");
      const lbJson = await lbRes.json().catch(() => ({ leaderboard: [] }));
      const depts: DepartmentInfo[] = res.departments || [];
      const facs: FacultyOption[] = res.faculty || [];
      setDepartments(depts);
      setFaculty(facs);
      setLeaderboard(lbJson.leaderboard || []);
      setSessions(res.sessions || []);
      if (res.stats) setStats(res.stats);
      if (res.config) setConfig(res.config);

      const draft: Record<string, { targetId: string; gridSize: number }> = {};
      for (const d of depts) {
        const firstInDept = facs.find((f) => f.department === d.name)?.id || "";
        draft[d.name] = {
          targetId: d.target_faculty_id || firstInDept,
          gridSize: d.grid_size || 4,
        };
      }
      setAllotmentDraft(draft);
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : "Failed to load overview",
        isError: true,
      });
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    if (unlocked) loadOverview();
  }, [unlocked, loadOverview]);

  const adminPost = async (url: string, body: unknown) => {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      setUnlocked(false);
      throw new Error("Session expired. Please sign in again.");
    }
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setFileDataUrl(String(reader.result || ""));
    reader.readAsDataURL(file);
  };

  const handleUpload = async () => {
    const name = facName.trim();
    const department = facDept.trim();
    const imageUrl = facUrl.trim();
    if (!name || !department || (!fileDataUrl && !imageUrl)) {
      setStatusMsg({ text: "Enter name, department, and choose a photo or URL.", isError: true });
      return;
    }
    setUploading(true);
    try {
      const data = await adminPost("/api/admin/faculty", {
        name,
        department,
        designation: facDesig.trim() || "Faculty",
        grid_size: facGrid,
        crop_focus: cropFocus,
        set_as_target: setAsTarget,
        image_base64: fileDataUrl || undefined,
        image_url: !fileDataUrl ? imageUrl : undefined,
      });
      setStatusMsg({ text: `Saved ${data.name} (${data.department}) and sliced tiles.`, isError: false });
      setFacName("");
      setFacUrl("");
      setFileDataUrl("");
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Upload failed", isError: true });
    } finally {
      setUploading(false);
    }
  };

  const handleBulkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const dept = facDept.trim() || departments[0]?.name || "";
    if (!dept) {
      setStatusMsg({ text: "Enter or select a Department above before bulk uploading.", isError: true });
      return;
    }
    setBulkUploading(true);
    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const derivedName =
        file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .replace(/\s+/g, " ")
          .trim() || `Faculty ${i + 1}`;
      setBulkProgress(`Uploading ${i + 1} / ${files.length}: ${derivedName}...`);
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Read failed"));
          reader.readAsDataURL(file);
        });
        await adminPost("/api/admin/faculty", {
          name: derivedName,
          department: dept,
          designation: facDesig.trim() || "Professor",
          grid_size: facGrid,
          crop_focus: cropFocus,
          image_base64: dataUrl,
          set_as_target: false,
        });
        okCount += 1;
      } catch {
        failCount += 1;
      }
    }
    setBulkUploading(false);
    setBulkProgress("");
    setStatusMsg({
      text: `Bulk upload complete: ${okCount} saved${failCount ? `, ${failCount} failed` : ""}.`,
      isError: failCount > 0 && okCount === 0,
    });
    loadOverview();
  };

  const handleSaveFacultyEdit = async () => {
    if (!editingFac) return;
    try {
      await adminPost("/api/admin/faculty/update", {
        faculty_id: editingFac.id,
        name: editingFac.name,
        department: editingFac.department,
        designation: editingFac.designation,
      });
      setStatusMsg({ text: `Updated ${editingFac.name}.`, isError: false });
      setEditingFac(null);
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Update failed", isError: true });
    }
  };

  const handleDeleteFaculty = async (fac: FacultyOption) => {
    try {
      await adminPost("/api/admin/faculty/delete", { faculty_id: fac.id });
      setStatusMsg({ text: `Deleted ${fac.name}.`, isError: false });
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Delete failed", isError: true });
    }
  };

  const handleSaveAllotment = async (deptName: string) => {
    const draft = allotmentDraft[deptName];
    if (!draft) return;
    try {
      await adminPost("/api/admin/allot", {
        department: deptName,
        target_faculty_id: draft.targetId,
        grid_size: draft.gridSize,
      });
      setStatusMsg({ text: `Updated allotment for ${deptName}.`, isError: false });
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Allotment failed", isError: true });
    }
  };

  const handleCreateDept = async () => {
    if (!newDeptName.trim()) return;
    try {
      await adminPost("/api/admin/department", { name: newDeptName.trim(), grid_size: newDeptGrid });
      setStatusMsg({ text: `Saved department ${newDeptName.trim()}.`, isError: false });
      setNewDeptName("");
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Department save failed", isError: true });
    }
  };

  const handleDeleteDept = async (name: string) => {
    try {
      await adminPost("/api/admin/department/delete", { name });
      setStatusMsg({ text: `Deleted department ${name}.`, isError: false });
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Delete failed", isError: true });
    }
  };

  const handleViewSessionRecords = async (code: string) => {
    setLoadingSessionRecords(true);
    try {
      const res = await fetch(`/api/admin/session/records?session_id=${encodeURIComponent(code)}`, {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load session records");
      setSelectedSessionRecords(data);
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Failed to load records", isError: true });
    } finally {
      setLoadingSessionRecords(false);
    }
  };

  const handleDeleteSessionPlayer = async (code: string, playerName: string, playerDept: string) => {
    try {
      await adminPost("/api/admin/session/player/delete", {
        session_id: code,
        action: "remove",
        team_name: playerName,
        player_department: playerDept,
      });
      setStatusMsg({ text: `Removed ${playerName} from session ${code}.`, isError: false });
      handleViewSessionRecords(code);
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Failed to remove player", isError: true });
    }
  };

  const handleReprocessBackgrounds = async () => {
    setUploading(true);
    try {
      const data = await adminPost("/api/admin/reprocess-backgrounds", {});
      setStatusMsg({ text: `Converted ${data.processed ?? 0} photos to transparent PNGs.`, isError: false });
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Reprocess failed", isError: true });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteSession = async (code: string) => {
    if (typeof window !== "undefined" && !window.confirm(`Delete session ${code} and all its players & round records?`)) {
      return;
    }
    try {
      const data = await adminPost("/api/admin/session/delete", { session_id: code });
      if (selectedSessionRecords?.session.code === code) {
        setSelectedSessionRecords(null);
      }
      setStatusMsg({
        text: `Deleted session ${code} (${data.deleted_players ?? 0} players, ${data.deleted_rounds ?? 0} rounds).`,
        isError: false,
      });
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Session delete failed", isError: true });
    }
  };

  const handleResetSession = async (code?: string) => {
    try {
      await adminPost("/api/admin/reset-leaderboard", code ? { session_id: code } : {});
      setStatusMsg({
        text: code ? `Cleared rounds for session ${code}.` : "Cleared all rounds.",
        isError: false,
      });
      if (code && selectedSessionRecords?.session.code === code) {
        handleViewSessionRecords(code);
      }
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Reset failed", isError: true });
    }
  };

  const handleDeleteLeaderboardRow = async (roundId?: string) => {
    if (!roundId) return;
    try {
      await adminPost("/api/admin/round/delete", { round_id: roundId });
      setStatusMsg({ text: "Removed leaderboard entry.", isError: false });
      if (selectedSessionRecords) {
        handleViewSessionRecords(selectedSessionRecords.session.code);
      }
      loadOverview();
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Delete failed", isError: true });
    }
  };

  const handleSaveConfig = async () => {
    try {
      const updated = await adminPost("/api/admin/config", config);
      setConfig(updated);
      setStatusMsg({ text: "Saved game configuration.", isError: false });
    } catch (err) {
      setStatusMsg({ text: err instanceof Error ? err.message : "Config update failed", isError: true });
    }
  };

  const filteredFaculty = useMemo(() => {
    const q = facSearch.trim().toLowerCase();
    return faculty.filter((f) => {
      if (facDeptFilter !== "ALL" && f.department !== facDeptFilter) return false;
      if (!q) return true;
      return f.name.toLowerCase().includes(q) || f.designation.toLowerCase().includes(q);
    });
  }, [faculty, facSearch, facDeptFilter]);

  const previewSrc = fileDataUrl || (facUrl.startsWith("http") ? facUrl : "");
  const objPos =
    cropFocus === "top" ? "center top" : cropFocus === "bottom" ? "center bottom" : "center center";

  return (
    <>
      <Navbar />
      {checkingSession ? (
        <main className="mx-auto max-w-[440px] px-4 py-14">
          <SpotlightCard className="p-6 text-center text-sm text-[#656057]">
            Checking organizer session...
          </SpotlightCard>
        </main>
      ) : !unlocked ? (
        <main className="mx-auto max-w-[440px] px-4 py-14">
          <SpotlightCard className="p-6 text-center sm:p-7">
            <span className="inline-flex rounded-full border border-[#123528]/15 bg-[#123528]/8 px-3 py-1 font-mono text-[0.68rem] font-medium uppercase tracking-[0.14em] text-[#123528]">
              Organizer Access
            </span>
            <h1 className="mt-2 font-serif text-3xl text-[#131614]">Admin Lock</h1>
            <p className="mt-1.5 text-sm text-[#656057]">
              Enter the Event Admin PIN to manage faculty photos, sessions, and game settings.
            </p>
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") verifyPin();
              }}
              placeholder="Enter Admin PIN"
              className="mt-5 w-full rounded-xl border border-[#123528]/15 bg-[#f6f2e9] px-4 py-3 text-center font-mono text-base tracking-[0.2em] outline-none focus:border-[#a67c37] focus:bg-[#fffdf8]"
            />
            {pinError && <p className="mt-2 text-xs font-medium text-[#8c2d2d]">{pinError}</p>}
            <MagneticButton
              wrapperClassName="mt-4 w-full"
              onClick={verifyPin}
              disabled={loggingIn || !pinInput.trim()}
              className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38] disabled:opacity-50"
            >
              {loggingIn ? "Verifying..." : "Unlock Admin"}
            </MagneticButton>
          </SpotlightCard>
        </main>
      ) : (
        <main className="mx-auto grid max-w-[1180px] gap-5 px-3.5 py-5 pb-14 sm:gap-6 sm:px-6 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5 rounded-full border border-[#123528]/12 bg-[#fffdf8] p-1">
              {(
                [
                  { id: "overview", label: "Overview & Sessions" },
                  { id: "faculty", label: "Faculty Media" },
                  { id: "departments", label: "Departments & Targets" },
                  { id: "config", label: "Game Config" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`touch-manipulation rounded-full px-3.5 py-1.5 text-xs font-semibold transition sm:text-sm ${
                    activeTab === tab.id
                      ? "bg-[#123528] text-[#f6f2e9]"
                      : "text-[#656057] hover:bg-[#f6f2e9]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#656057]">
                {loadingOverview ? "Syncing..." : `${faculty.length} faculty · ${departments.length} depts`}
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="touch-manipulation rounded-full border border-[#8c2d2d]/30 bg-[#fffdf8] px-4 py-1.5 text-xs font-semibold text-[#8c2d2d] transition hover:bg-[#fbecec]"
              >
                Logout
              </button>
            </div>
          </div>

          {statusMsg && (
            <div
              className={`rounded-xl border px-4 py-3 text-sm ${
                statusMsg.isError
                  ? "border-[#8c2d2d]/25 bg-[#fbecec] text-[#8c2d2d]"
                  : "border-[#123528]/25 bg-[#eaf3ee] text-[#123528]"
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {activeTab === "overview" && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: "Faculty", val: stats?.total_faculty ?? faculty.length },
                  { label: "Departments", val: stats?.total_departments ?? departments.length },
                  { label: "Sessions", val: stats?.total_sessions ?? sessions.length },
                  { label: "Players", val: stats?.total_teams ?? 0 },
                  { label: "Completed", val: stats?.completed_rounds ?? 0 },
                  { label: "Top Score", val: stats?.highest_score ?? 0 },
                ].map((s) => (
                  <SpotlightCard key={s.label} className="p-4">
                    <div className="font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                      {s.label}
                    </div>
                    <div className="mt-1 font-mono text-2xl font-semibold text-[#123528]">{s.val}</div>
                  </SpotlightCard>
                ))}
              </div>

              <SpotlightCard className="p-4 sm:p-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif text-2xl text-[#131614]">Active Sessions ({sessions.length})</h2>
                    <p className="text-sm text-[#656057]">View session rooms and reset individual session boards.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResetSession()}
                    className="touch-manipulation rounded-full border border-[#8c2d2d]/30 px-4 py-1.5 text-xs font-semibold text-[#8c2d2d] hover:bg-[#fbecec]"
                  >
                    Reset All Rounds
                  </button>
                </div>
                <div className="-mx-2 overflow-auto px-2">
                  <table className="w-full border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#123528]/10 text-left font-mono text-[0.68rem] uppercase text-[#656057]">
                        <th className="px-3 py-2">Code</th>
                        <th className="px-3 py-2">Players</th>
                        <th className="px-3 py-2">Completed Rounds</th>
                        <th className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessions.map((s) => (
                        <tr key={s.code} className="border-b border-[#123528]/10">
                          <td className="px-3 py-2 font-mono font-semibold text-[#123528]">{s.code}</td>
                          <td className="px-3 py-2 font-mono">{s.team_count}</td>
                          <td className="px-3 py-2 font-mono">{s.completed_rounds}</td>
                          <td className="flex flex-wrap gap-1.5 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => handleViewSessionRecords(s.code)}
                              disabled={loadingSessionRecords}
                              className="rounded-full border border-[#123528]/25 bg-white px-3 py-1 text-xs font-semibold text-[#123528] hover:bg-[#f6f2e9]"
                            >
                              View Records
                            </button>
                            <Link
                              href={`/host?session=${encodeURIComponent(s.code)}`}
                              className="rounded-full border border-[#123528]/20 bg-[#eaf3ee] px-3 py-1 text-xs font-semibold text-[#123528] no-underline hover:bg-[#dcebe2]"
                            >
                              Host Screen
                            </Link>
                            <Link
                              href={`/?session=${encodeURIComponent(s.code)}`}
                              className="rounded-full border border-[#a67c37]/35 bg-[#f6efe0] px-3 py-1 text-xs font-semibold text-[#7a5820] no-underline hover:bg-[#efe4cc]"
                            >
                              Play
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleResetSession(s.code)}
                              className="rounded-full border border-[#a67c37]/40 px-3 py-1 text-xs font-semibold text-[#7a5820] hover:bg-[#f6efe0]"
                            >
                              Clear Rounds
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSession(s.code)}
                              className="rounded-full border border-[#8c2d2d]/30 bg-[#fbecec] px-3 py-1 text-xs font-semibold text-[#8c2d2d] hover:bg-[#f6dada]"
                            >
                              Delete Session
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SpotlightCard>

              {selectedSessionRecords && (
                <SpotlightCard className="border-[#a67c37]/40 p-4 sm:p-7">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-serif text-2xl text-[#131614]">
                        Session Records: <span className="font-mono text-[#123528]">{selectedSessionRecords.session.code}</span>
                      </h2>
                      <p className="text-xs text-[#656057]">
                        {selectedSessionRecords.players.length} registered players · {selectedSessionRecords.rounds.length} rounds
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(selectedSessionRecords.session.code)}
                        className="rounded-full border border-[#8c2d2d]/30 bg-[#fbecec] px-3.5 py-1.5 text-xs font-semibold text-[#8c2d2d] hover:bg-[#f6dada]"
                      >
                        Delete Entire Session
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedSessionRecords(null)}
                        className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3.5 py-1.5 text-xs font-semibold text-[#131614]"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  <div className="mb-4 rounded-xl border border-[#123528]/10 bg-[#f6f2e9] p-3">
                    <div className="mb-2 font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                      Registered Players ({selectedSessionRecords.players.length})
                    </div>
                    {selectedSessionRecords.players.length === 0 ? (
                      <p className="text-xs text-[#656057]">No players registered in this session.</p>
                    ) : (
                      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                        {selectedSessionRecords.players.map((p, idx) => (
                          <span
                            key={`${p.player_name}-${p.player_department}-${idx}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#123528]/15 bg-white px-2.5 py-1 text-xs font-medium text-[#131614]"
                          >
                            <span>
                              {p.player_name}
                              {p.player_department ? ` · ${p.player_department}` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleDeleteSessionPlayer(
                                  selectedSessionRecords.session.code,
                                  p.player_name,
                                  p.player_department
                                )
                              }
                              aria-label={`Remove ${p.player_name}`}
                              className="rounded-full px-1 font-bold text-[#8c2d2d] hover:bg-[#fbecec]"
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {selectedSessionRecords.department_standings.length > 0 && (
                    <div className="mb-4 rounded-xl border border-[#123528]/10 bg-[#f6f2e9] p-3">
                      <div className="mb-2 font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#656057]">
                        Department Standings
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {selectedSessionRecords.department_standings.map((d, i) => (
                          <span
                            key={d.department}
                            className="rounded-full border border-[#a67c37]/35 bg-[#fffdf8] px-3 py-1 font-mono text-xs text-[#123528]"
                          >
                            #{i + 1} {d.department}: <strong>{d.total_score} pts</strong> ({d.wins} wins)
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="-mx-2 max-h-[280px] overflow-auto px-2">
                    <table className="w-full border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-[#123528]/10 text-left font-mono text-[0.68rem] uppercase text-[#656057]">
                          <th className="px-3 py-2">Player</th>
                          <th className="px-3 py-2">Player Dept</th>
                          <th className="px-3 py-2">Target Dept</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Tiles</th>
                          <th className="px-3 py-2">Score</th>
                          <th className="px-3 py-2">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedSessionRecords.rounds.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-3 py-4 text-[#656057]">
                              No rounds played in this session yet.
                            </td>
                          </tr>
                        ) : (
                          selectedSessionRecords.rounds.map((r) => (
                            <tr key={r.round_id} className="border-b border-[#123528]/10">
                              <td className="px-3 py-2 font-semibold">{r.player_name}</td>
                              <td className="px-3 py-2">{r.player_department || "—"}</td>
                              <td className="px-3 py-2">{r.department}</td>
                              <td className="px-3 py-2 font-mono uppercase">{r.status}</td>
                              <td className="px-3 py-2 font-mono">{r.tiles_used}</td>
                              <td className="px-3 py-2 font-mono font-semibold text-[#1b4d38]">{r.score}</td>
                              <td className="px-3 py-2">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLeaderboardRow(r.round_id)}
                                  className="rounded-full border border-[#8c2d2d]/30 px-3 py-1 text-xs font-semibold text-[#8c2d2d] hover:bg-[#fbecec]"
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
              )}

              <SpotlightCard className="p-4 sm:p-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-serif text-2xl text-[#131614]">
                    Leaderboard Management ({leaderboard.filter((r) => lbSessionFilter === "ALL" || (r.session_id || "default") === lbSessionFilter).length})
                  </h2>
                  <select
                    value={lbSessionFilter}
                    onChange={(e) => setLbSessionFilter(e.target.value)}
                    className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1.5 text-xs font-medium text-[#131614]"
                  >
                    <option value="ALL">All Sessions</option>
                    {sessions.map((s) => (
                      <option key={s.code} value={s.code}>
                        Session {s.code}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="-mx-2 mt-3 max-h-[320px] overflow-auto px-2">
                  <table className="w-full border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#123528]/10 text-left font-mono text-[0.68rem] uppercase text-[#656057]">
                        <th className="px-3 py-2">Session</th>
                        <th className="px-3 py-2">Player</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2">Tiles</th>
                        <th className="px-3 py-2">Score</th>
                        <th className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.filter((r) => lbSessionFilter === "ALL" || (r.session_id || "default") === lbSessionFilter).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-[#656057]">
                            No completed rounds yet.
                          </td>
                        </tr>
                      ) : (
                        leaderboard
                          .filter((r) => lbSessionFilter === "ALL" || (r.session_id || "default") === lbSessionFilter)
                          .map((row, idx) => (
                          <tr key={`${row.round_id || row.player_name}-${idx}`} className="border-b border-[#123528]/10">
                            <td className="px-3 py-2 font-mono text-xs text-[#656057]">{row.session_id || "default"}</td>
                            <td className="px-3 py-2 font-semibold">{row.player_name}</td>
                            <td className="px-3 py-2">{row.department}</td>
                            <td className="px-3 py-2 font-mono">{row.tiles_used}</td>
                            <td className="px-3 py-2 font-mono font-semibold text-[#1b4d38]">{row.score}</td>
                            <td className="px-3 py-2">
                              <button
                                type="button"
                                onClick={() => handleDeleteLeaderboardRow(row.round_id)}
                                className="rounded-full border border-[#8c2d2d]/30 px-3 py-1 text-xs font-semibold text-[#8c2d2d] hover:bg-[#fbecec]"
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
            </>
          )}

          {activeTab === "faculty" && (
            <>
              <SpotlightCard className="p-4 sm:p-7">
                <h1 className="font-serif text-[1.85rem] text-[#131614] sm:text-[2.2rem]">Upload Faculty Photo</h1>
                <p className="mt-1 text-sm text-[#656057]">
                  Max 10 MB (JPEG, PNG, WebP). Standardized to 600×600 and sliced into 4×4 and 5×5 grids.
                </p>
                <div className="mt-5 grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_240px]">
                  <div className="grid gap-4">
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Name</label>
                        <input
                          type="text"
                          value={facName}
                          onChange={(e) => setFacName(e.target.value)}
                          placeholder="Dr. Kavita Sharma"
                          className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Department</label>
                        <input
                          type="text"
                          list="deptSuggestions"
                          value={facDept}
                          onChange={(e) => setFacDept(e.target.value)}
                          placeholder="Computer Science"
                          className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                        />
                        <datalist id="deptSuggestions">
                          {departments.map((d) => (
                            <option key={d.name} value={d.name} />
                          ))}
                        </datalist>
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Specialization</label>
                        <input
                          type="text"
                          value={facDesig}
                          onChange={(e) => setFacDesig(e.target.value)}
                          className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Default Grid</label>
                        <select
                          value={facGrid}
                          onChange={(e) => setFacGrid(Number(e.target.value))}
                          className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                        >
                          <option value={4}>4 × 4 (16 Tiles)</option>
                          <option value={5}>5 × 5 (25 Tiles)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                      <input type="file" accept="image/*" onChange={handleFileChange} className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] p-2 text-xs" />
                      <input
                        type="text"
                        value={facUrl}
                        onChange={(e) => setFacUrl(e.target.value)}
                        placeholder="Or public image URL..."
                        className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                      />
                      <select
                        value={cropFocus}
                        onChange={(e) => setCropFocus(e.target.value as "center" | "top" | "bottom")}
                        className="rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3 py-2 text-sm"
                      >
                        <option value="top">Top (Best for Portraits)</option>
                        <option value="center">Center</option>
                        <option value="bottom">Bottom</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={setAsTarget} onChange={(e) => setSetAsTarget(e.target.checked)} />
                      Set as department&apos;s active mystery target
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      <MagneticButton
                        onClick={handleUpload}
                        disabled={uploading || bulkUploading}
                        className="rounded-full bg-[#123528] px-5 py-2.5 text-sm font-semibold text-[#f6f2e9]"
                      >
                        {uploading ? "Slicing..." : "Save & Slice Photo"}
                      </MagneticButton>
                      <label className="cursor-pointer rounded-full border border-[#a67c37]/40 bg-[#f6efe0] px-4 py-2 text-xs font-semibold text-[#7a5820] transition hover:bg-[#efe4cc]">
                        {bulkUploading ? bulkProgress || "Bulk Uploading..." : "Bulk Upload Photos"}
                        <input
                          type="file"
                          multiple
                          accept="image/*"
                          disabled={bulkUploading}
                          onChange={handleBulkUpload}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={handleReprocessBackgrounds}
                        disabled={uploading || bulkUploading}
                        className="rounded-full border border-[#123528]/20 bg-[#eaf3ee] px-4 py-2 text-xs font-semibold text-[#123528] transition hover:bg-[#dcebe2] disabled:opacity-50"
                      >
                        Clean Photo Backgrounds (PNG)
                      </button>
                    </div>
                    <p className="text-xs text-[#656057]">
                      Bulk upload uses the Department, Specialization, Grid, and Crop Focus above, and derives each faculty name from its filename.
                    </p>
                  </div>
                  <div className="aspect-square w-full max-w-[220px] overflow-hidden rounded-2xl border border-[#123528]/15 bg-[#f6f2e9]">
                    {previewSrc ? (
                      <img src={previewSrc} alt="Preview" style={{ objectPosition: objPos }} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-[#656057]">1:1 Crop Preview</div>
                    )}
                  </div>
                </div>
              </SpotlightCard>

              <SpotlightCard className="p-4 sm:p-7">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-serif text-2xl text-[#131614]">Faculty Roster ({filteredFaculty.length})</h2>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={facSearch}
                      onChange={(e) => setFacSearch(e.target.value)}
                      placeholder="Search name..."
                      className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3.5 py-1.5 text-xs"
                    />
                    <select
                      value={facDeptFilter}
                      onChange={(e) => setFacDeptFilter(e.target.value)}
                      className="rounded-full border border-[#123528]/15 bg-[#f6f2e9] px-3 py-1.5 text-xs"
                    >
                      <option value="ALL">All Departments</option>
                      {departments.map((d) => (
                        <option key={d.name} value={d.name}>{d.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                {editingFac && (
                  <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#a67c37]/35 bg-[#f6efe0] p-3">
                    <input
                      type="text"
                      value={editingFac.name}
                      onChange={(e) => setEditingFac({ ...editingFac, name: e.target.value })}
                      className="rounded-lg border border-[#123528]/15 bg-white px-2.5 py-1 text-xs"
                    />
                    <input
                      type="text"
                      value={editingFac.department}
                      onChange={(e) => setEditingFac({ ...editingFac, department: e.target.value })}
                      className="rounded-lg border border-[#123528]/15 bg-white px-2.5 py-1 text-xs"
                    />
                    <input
                      type="text"
                      value={editingFac.designation}
                      onChange={(e) => setEditingFac({ ...editingFac, designation: e.target.value })}
                      className="rounded-lg border border-[#123528]/15 bg-white px-2.5 py-1 text-xs"
                    />
                    <button type="button" onClick={handleSaveFacultyEdit} className="rounded-full bg-[#123528] px-3 py-1 text-xs font-semibold text-white">
                      Save
                    </button>
                    <button type="button" onClick={() => setEditingFac(null)} className="rounded-full border border-[#123528]/15 px-3 py-1 text-xs">
                      Cancel
                    </button>
                  </div>
                )}
                <div className="-mx-2 max-h-[420px] overflow-auto px-2">
                  <table className="w-full border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#123528]/10 text-left font-mono text-[0.68rem] uppercase text-[#656057]">
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Department</th>
                        <th className="px-3 py-2">Specialization</th>
                        <th className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredFaculty.map((f) => (
                        <tr key={f.id} className="border-b border-[#123528]/10">
                          <td className="px-3 py-2 font-semibold">{f.name}</td>
                          <td className="px-3 py-2">{f.department}</td>
                          <td className="px-3 py-2 text-[#656057]">{f.designation}</td>
                          <td className="flex gap-1.5 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => setEditingFac(f)}
                              className="rounded-full border border-[#123528]/20 px-3 py-1 text-xs font-semibold text-[#123528]"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFaculty(f)}
                              className="rounded-full border border-[#8c2d2d]/30 px-3 py-1 text-xs font-semibold text-[#8c2d2d]"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SpotlightCard>
            </>
          )}

          {activeTab === "departments" && (
            <SpotlightCard className="p-4 sm:p-7">
              <h2 className="font-serif text-2xl text-[#131614]">Department Management &amp; Mystery Allotments</h2>
              <div className="my-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#123528]/10 bg-[#f6f2e9] p-3">
                <input
                  type="text"
                  value={newDeptName}
                  onChange={(e) => setNewDeptName(e.target.value)}
                  placeholder="New department name..."
                  className="rounded-lg border border-[#123528]/15 bg-white px-3 py-1.5 text-sm"
                />
                <select
                  value={newDeptGrid}
                  onChange={(e) => setNewDeptGrid(Number(e.target.value))}
                  className="rounded-lg border border-[#123528]/15 bg-white px-3 py-1.5 text-sm"
                >
                  <option value={4}>4 × 4</option>
                  <option value={5}>5 × 5</option>
                </select>
                <button
                  type="button"
                  onClick={handleCreateDept}
                  className="rounded-full bg-[#123528] px-4 py-1.5 text-xs font-semibold text-white"
                >
                  Create / Update Dept
                </button>
              </div>
              <div className="-mx-2 overflow-auto px-2">
                <table className="w-full border-collapse text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#123528]/10 text-left font-mono text-[0.68rem] uppercase text-[#656057]">
                      <th className="px-3 py-2">Department</th>
                      <th className="px-3 py-2">Faculty</th>
                      <th className="px-3 py-2">Mystery Target</th>
                      <th className="px-3 py-2">Grid</th>
                      <th className="px-3 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {departments.map((d) => {
                      const deptFaculty = faculty.filter((f) => f.department === d.name);
                      const draft = allotmentDraft[d.name] || { targetId: "", gridSize: d.grid_size || 4 };
                      return (
                        <tr key={d.name} className="border-b border-[#123528]/10">
                          <td className="px-3 py-2 font-semibold">{d.name}</td>
                          <td className="px-3 py-2 font-mono">{d.faculty_count}</td>
                          <td className="px-3 py-2">
                            <select
                              value={draft.targetId}
                              onChange={(e) =>
                                setAllotmentDraft((prev) => ({
                                  ...prev,
                                  [d.name]: { ...draft, targetId: e.target.value },
                                }))
                              }
                              className="rounded-lg border border-[#123528]/15 bg-[#f6f2e9] px-2.5 py-1 text-xs"
                            >
                              {deptFaculty.map((f) => (
                                <option key={f.id} value={f.id}>{f.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={draft.gridSize}
                              onChange={(e) =>
                                setAllotmentDraft((prev) => ({
                                  ...prev,
                                  [d.name]: { ...draft, gridSize: Number(e.target.value) },
                                }))
                              }
                              className="rounded-lg border border-[#123528]/15 bg-[#f6f2e9] px-2.5 py-1 text-xs"
                            >
                              <option value={4}>4×4</option>
                              <option value={5}>5×5</option>
                            </select>
                          </td>
                          <td className="flex gap-1.5 px-3 py-2">
                            <button
                              type="button"
                              onClick={() => handleSaveAllotment(d.name)}
                              className="rounded-full bg-[#123528] px-3 py-1 text-xs font-semibold text-white"
                            >
                              Save
                            </button>
                            {d.faculty_count === 0 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteDept(d.name)}
                                className="rounded-full border border-[#8c2d2d]/30 px-3 py-1 text-xs font-semibold text-[#8c2d2d]"
                              >
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SpotlightCard>
          )}

          {activeTab === "config" && (
            <SpotlightCard className="p-4 sm:p-7">
              <h2 className="font-serif text-2xl text-[#131614]">Game Configuration</h2>
              <p className="mt-1 text-sm text-[#656057]">
                Configure live scoring rules, round timer duration, and event title.
              </p>
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Event Title</label>
                  <input
                    type="text"
                    value={config.event_title}
                    onChange={(e) => setConfig({ ...config, event_title: e.target.value })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Round Duration (30–300s)</label>
                  <input
                    type="number"
                    value={config.duration_seconds}
                    onChange={(e) => setConfig({ ...config, duration_seconds: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">4×4 Extra Tile Penalty</label>
                  <input
                    type="number"
                    value={config.penalty_4x4}
                    onChange={(e) => setConfig({ ...config, penalty_4x4: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">5×5 Extra Tile Penalty</label>
                  <input
                    type="number"
                    value={config.penalty_5x5}
                    onChange={(e) => setConfig({ ...config, penalty_5x5: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Speed Bonus Points</label>
                  <input
                    type="number"
                    value={config.speed_bonus_points}
                    onChange={(e) => setConfig({ ...config, speed_bonus_points: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[0.7rem] uppercase text-[#656057]">Speed Bonus Threshold (s left)</label>
                  <input
                    type="number"
                    value={config.speed_bonus_threshold}
                    onChange={(e) => setConfig({ ...config, speed_bonus_threshold: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#123528]/12 bg-[#f6f2e9] px-3.5 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="mt-5">
                <MagneticButton
                  onClick={handleSaveConfig}
                  className="rounded-full bg-[#123528] px-6 py-2.5 text-sm font-semibold text-[#f6f2e9]"
                >
                  Save Configuration
                </MagneticButton>
              </div>
            </SpotlightCard>
          )}
        </main>
      )}
    </>
  );
}
