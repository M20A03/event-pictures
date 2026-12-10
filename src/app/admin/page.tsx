"use client";

import { useCallback, useEffect, useState } from "react";
import { Navbar } from "@/components/Navbar";
import { SpotlightCard } from "@/components/SpotlightCard";
import { MagneticButton } from "@/components/MagneticButton";

interface DepartmentRow {
  name: string;
  target_faculty_id: string | null;
  grid_size: number;
  faculty_count: number;
}

interface FacultyRow {
  id: string;
  name: string;
  department: string;
  designation: string;
}

export default function AdminPage() {
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [faculty, setFaculty] = useState<FacultyRow[]>([]);
  const [allotmentDraft, setAllotmentDraft] = useState<
    Record<string, { targetId: string; gridSize: number }>
  >({});

  const [facName, setFacName] = useState("");
  const [facDept, setFacDept] = useState("");
  const [facDesig, setFacDesig] = useState("Professor");
  const [facGrid, setFacGrid] = useState(4);
  const [cropFocus, setCropFocus] = useState<"center" | "top" | "bottom">("top");
  const [facUrl, setFacUrl] = useState("");
  const [fileDataUrl, setFileDataUrl] = useState("");
  const [setAsTarget, setSetAsTarget] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError: boolean } | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [adminPin, setAdminPin] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = sessionStorage.getItem("ep_admin_pin");
      if (saved) {
        setAdminPin(saved);
        setUnlocked(true);
      }
    }
  }, []);

  const verifyPin = async () => {
    setPinError("");
    const res = await fetch("/api/admin/verify-pin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: pinInput }),
    });
    if (res.ok) {
      sessionStorage.setItem("ep_admin_pin", pinInput);
      setAdminPin(pinInput);
      setUnlocked(true);
    } else {
      setPinError("Incorrect Admin PIN.");
    }
  };

  const loadOverview = useCallback(async () => {
    if (!adminPin) return;
    const res = await fetch("/api/admin/overview", {
      headers: { "X-Admin-Pin": adminPin },
    }).then((r) => r.json());
    const depts: DepartmentRow[] = res.departments || [];
    const facs: FacultyRow[] = res.faculty || [];
    setDepartments(depts);
    setFaculty(facs);

    const draft: Record<string, { targetId: string; gridSize: number }> = {};
    for (const d of depts) {
      const firstInDept = facs.find((f) => f.department === d.name)?.id || "";
      draft[d.name] = {
        targetId: d.target_faculty_id || firstInDept,
        gridSize: d.grid_size || 4,
      };
    }
    setAllotmentDraft(draft);
  }, []);

  useEffect(() => {
    if (unlocked) loadOverview();
  }, [unlocked, loadOverview]);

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
      setStatusMsg({
        text: "Please enter name, department, and choose a photo or paste an image URL.",
        isError: true,
      });
      return;
    }
    setUploading(true);
    try {
      const res = await fetch("/api/admin/faculty", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Admin-Pin": adminPin },
        body: JSON.stringify({
          name,
          department,
          designation: facDesig.trim() || "Faculty",
          grid_size: facGrid,
          crop_focus: cropFocus,
          set_as_target: setAsTarget,
          image_base64: fileDataUrl || undefined,
          image_url: !fileDataUrl ? imageUrl : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      setStatusMsg({
        text: `Saved ${data.name} (${data.department}) and sliced 4×4 + 5×5 tiles.`,
        isError: false,
      });
      setFacName("");
      setFacUrl("");
      setFileDataUrl("");
      loadOverview();
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : "Upload failed",
        isError: true,
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSaveAllotment = async (deptName: string) => {
    const draft = allotmentDraft[deptName];
    if (!draft) return;
    const res = await fetch("/api/admin/allot", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Pin": adminPin },
      body: JSON.stringify({
        department: deptName,
        target_faculty_id: draft.targetId,
        grid_size: draft.gridSize,
      }),
    });
    if (res.ok) {
      setStatusMsg({ text: `Updated allotment for ${deptName}.`, isError: false });
      loadOverview();
    }
  };

  const handleDeleteFaculty = async (fac: FacultyRow) => {
    const res = await fetch("/api/admin/faculty/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Pin": adminPin },
      body: JSON.stringify({ faculty_id: fac.id }),
    });
    if (res.ok) {
      setStatusMsg({ text: `Deleted ${fac.name}.`, isError: false });
      loadOverview();
    }
  };

  const handleResetLeaderboard = async () => {
    const res = await fetch("/api/admin/reset-leaderboard", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Pin": adminPin },
      body: "{}",
    });
    if (res.ok) {
      setStatusMsg({ text: "Cleared all rounds and reset leaderboard.", isError: false });
    }
  };

  const previewSrc = fileDataUrl || (facUrl.startsWith("http") ? facUrl : "");
  const objPos =
    cropFocus === "top" ? "center top" : cropFocus === "bottom" ? "center bottom" : "center center";

  return (
    <>
      <Navbar />
      {!unlocked ? (
        <main className="mx-auto max-w-[440px] px-4 py-14">
          <SpotlightCard className="p-6 text-center sm:p-7">
            <span className="inline-flex rounded-full border border-[#123528]/15 bg-[#123528]/8 px-3 py-1 font-mono text-[0.68rem] font-medium uppercase tracking-[0.14em] text-[#123528]">
              Organizer Access
            </span>
            <h1 className="mt-2 font-serif text-3xl text-[#131614]">Admin Lock</h1>
            <p className="mt-1.5 text-sm text-[#656057]">
              Enter the Event Admin PIN to manage faculty photos and department mystery targets.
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
              className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] transition hover:bg-[#1b4d38]"
            >
              Unlock Admin
            </MagneticButton>
          </SpotlightCard>
        </main>
      ) : (
      <main className="mx-auto grid max-w-[1180px] gap-5 px-3.5 py-5 pb-12 sm:gap-6 sm:px-6 sm:py-8 sm:pb-16">
        <SpotlightCard className="p-4 sm:p-7">
          <div className="mb-1 font-mono text-[0.7rem] uppercase tracking-[0.14em] text-[#9a7b4f] sm:text-[0.74rem]">
            Faculty Media Pipeline
          </div>
          <h1 className="font-serif text-[1.85rem] text-[#141413] sm:text-[2.2rem]">Upload Faculty Photo</h1>
          <p className="mt-1 text-sm text-[#6b665e]">
            Upload a file or paste an image URL. Photos are standardized to 1:1 square and sliced
            server-side into 4×4 and 5×5 grids.
          </p>

          <div className="mt-5 grid grid-cols-1 items-start gap-6 sm:gap-7 lg:grid-cols-[1fr_260px]">
            <div className="grid gap-4">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Faculty Name
                  </label>
                  <input
                    type="text"
                    value={facName}
                    onChange={(e) => setFacName(e.target.value)}
                    placeholder="e.g., Dr. Kavita Sharma"
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Department
                  </label>
                  <input
                    type="text"
                    list="deptSuggestions"
                    value={facDept}
                    onChange={(e) => setFacDept(e.target.value)}
                    placeholder="e.g., Computer Science"
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  />
                  <datalist id="deptSuggestions">
                    {departments.map((d) => (
                      <option key={d.name} value={d.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={facDesig}
                    onChange={(e) => setFacDesig(e.target.value)}
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Default Grid
                  </label>
                  <select
                    value={facGrid}
                    onChange={(e) => setFacGrid(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  >
                    <option value={4}>4 × 4 (16 Tiles)</option>
                    <option value={5}>5 × 5 (25 Tiles)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3 sm:gap-4">
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Photo File
                  </label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileChange}
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Or Image URL
                  </label>
                  <input
                    type="text"
                    value={facUrl}
                    onChange={(e) => setFacUrl(e.target.value)}
                    placeholder="https://example.com/photo.jpg"
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e]">
                    Square Crop Focus
                  </label>
                  <select
                    value={cropFocus}
                    onChange={(e) => setCropFocus(e.target.value as "center" | "top" | "bottom")}
                    className="w-full rounded-xl border border-[#141413]/10 bg-[#f7f5f0] px-3.5 py-2.5 text-base outline-none focus:border-[#9a7b4f] focus:bg-white sm:text-sm"
                  >
                    <option value="top">Top (Best for Portraits)</option>
                    <option value="center">Center</option>
                    <option value="bottom">Bottom</option>
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-sm text-[#141413]">
                <input
                  type="checkbox"
                  checked={setAsTarget}
                  onChange={(e) => setSetAsTarget(e.target.checked)}
                />
                Set as this department&apos;s active mystery target
              </label>

              <div>
                <MagneticButton
                  wrapperClassName="w-full sm:w-auto"
                  onClick={handleUpload}
                  disabled={uploading}
                  className="w-full rounded-full bg-[#123528] px-5 py-3 text-sm font-semibold text-[#f6f2e9] shadow-sm transition hover:bg-[#1b4d38] disabled:opacity-45 sm:w-auto sm:py-2.5"
                >
                  {uploading ? "Slicing..." : "Save & Slice Photo"}
                </MagneticButton>
              </div>

              {statusMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-sm ${
                    statusMsg.isError
                      ? "border-[#8f2d2d]/25 bg-[#fbecec] text-[#8f2d2d]"
                      : "border-[#1b7a4e]/30 bg-[#eaf5ef] text-[#102a22]"
                  }`}
                >
                  {statusMsg.text}
                </div>
              )}
            </div>

            <div className="mx-auto lg:mx-0">
              <div className="mb-1.5 text-center font-mono text-[0.72rem] uppercase tracking-[0.08em] text-[#6b665e] lg:text-left">
                1:1 Grid Preview
              </div>
              <div className="relative h-[220px] w-[220px] overflow-hidden rounded-2xl border border-[#141413]/15 bg-[#ece8df] sm:h-[260px] sm:w-[260px]">
                {previewSrc && (
                  <img
                    src={previewSrc}
                    alt="Crop preview"
                    style={{ objectPosition: objPos }}
                    className="h-full w-full object-cover"
                  />
                )}
                <div
                  className="pointer-events-none absolute inset-0 grid"
                  style={{ gridTemplateColumns: `repeat(${facGrid}, 1fr)` }}
                >
                  {Array.from({ length: facGrid * facGrid }, (_, idx) => (
                    <div key={idx} className="border border-white/60" />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl text-[#141413] sm:text-[1.65rem]">
                Department Mystery Allotments
              </h2>
              <p className="text-sm text-[#6b665e]">
                One mystery faculty member is allotted per department.
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetLeaderboard}
              className="touch-manipulation rounded-full border border-[#141413]/15 px-4 py-2 text-xs font-semibold text-[#141413] transition hover:bg-[#ece8df] sm:text-sm"
            >
              Reset Event Leaderboard
            </button>
          </div>
          <div className="-mx-2 overflow-x-auto px-2">
            <table className="w-full border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#141413]/10 text-left font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e] sm:text-[0.72rem]">
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Department</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Faculty</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Allotted Mystery Target</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Grid</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {departments.map((d) => {
                  const deptFac = faculty.filter((f) => f.department === d.name);
                  const draft = allotmentDraft[d.name] || { targetId: "", gridSize: 4 };
                  return (
                    <tr key={d.name} className="border-b border-[#141413]/10">
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-semibold sm:px-3">{d.name}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 font-mono sm:px-3">{d.faculty_count}</td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">
                        <select
                          value={draft.targetId}
                          onChange={(e) =>
                            setAllotmentDraft((prev) => ({
                              ...prev,
                              [d.name]: { ...draft, targetId: e.target.value },
                            }))
                          }
                          className="max-w-[200px] rounded-lg border border-[#141413]/10 bg-[#f7f5f0] px-2.5 py-1.5 text-xs sm:max-w-none sm:text-sm"
                        >
                          {deptFac.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">
                        <select
                          value={draft.gridSize}
                          onChange={(e) =>
                            setAllotmentDraft((prev) => ({
                              ...prev,
                              [d.name]: { ...draft, gridSize: Number(e.target.value) },
                            }))
                          }
                          className="rounded-lg border border-[#141413]/10 bg-[#f7f5f0] px-2 py-1.5 text-xs sm:px-2.5 sm:text-sm"
                        >
                          <option value={4}>4 × 4</option>
                          <option value={5}>5 × 5</option>
                        </select>
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">
                        <button
                          type="button"
                          onClick={() => handleSaveAllotment(d.name)}
                          className="touch-manipulation rounded-full border border-[#141413]/15 px-3 py-1.5 text-xs font-semibold hover:bg-[#ece8df]"
                        >
                          Save
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-4 sm:p-7">
          <h2 className="font-serif text-2xl text-[#141413] sm:text-[1.65rem]">
            Faculty Roster ({faculty.length})
          </h2>
          <p className="mb-3 text-sm text-[#6b665e]">
            All uploaded faculty members across Yeshwanthpur Campus departments.
          </p>
          <div className="-mx-2 max-h-[420px] overflow-auto px-2">
            <table className="w-full border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[#141413]/10 text-left font-mono text-[0.68rem] uppercase tracking-[0.08em] text-[#6b665e] sm:text-[0.72rem]">
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Name</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Department</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Specialization</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 sm:px-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {faculty.map((f) => (
                  <tr key={f.id} className="border-b border-[#141413]/10">
                    <td className="whitespace-nowrap px-2.5 py-2 font-semibold sm:px-3">{f.name}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 sm:px-3">{f.department}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 text-[#6b665e] sm:px-3">{f.designation}</td>
                    <td className="whitespace-nowrap px-2.5 py-2 sm:px-3">
                      <button
                        type="button"
                        onClick={() => handleDeleteFaculty(f)}
                        className="touch-manipulation rounded-full border border-[#8f2d2d]/30 px-3 py-1 text-xs font-semibold text-[#8f2d2d] hover:bg-[#fbecec]"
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
      </main>
      )}
    </>
  );
}
