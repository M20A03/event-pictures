const state = {
  roundId: null,
  department: null,
  gridSize: 4,
  totalTiles: 16,
  penaltyPerExtra: 10,
  revealed: new Set(),
  pendingTiles: new Set(),
  canGuess: false,
  status: "idle",
  facultyOptions: [],
};

const els = {
  setupCard: document.getElementById("setupCard"),
  gameSection: document.getElementById("gameSection"),
  playerName: document.getElementById("playerName"),
  deptSelect: document.getElementById("deptSelect"),
  gridOverride: document.getElementById("gridOverride"),
  startBtn: document.getElementById("startBtn"),
  randomDeptBtn: document.getElementById("randomDeptBtn"),
  boardDeptLabel: document.getElementById("boardDeptLabel"),
  boardGridLabel: document.getElementById("boardGridLabel"),
  tileGrid: document.getElementById("tileGrid"),
  scoreVal: document.getElementById("scoreVal"),
  revealedVal: document.getElementById("revealedVal"),
  nextCostVal: document.getElementById("nextCostVal"),
  feedbackBox: document.getElementById("feedbackBox"),
  facultySearch: document.getElementById("facultySearch"),
  facultySelect: document.getElementById("facultySelect"),
  guessBtn: document.getElementById("guessBtn"),
  forfeitBtn: document.getElementById("forfeitBtn"),
  backBtn: document.getElementById("backBtn"),
  guessControls: document.getElementById("guessControls"),
  resultBanner: document.getElementById("resultBanner"),
  resultImg: document.getElementById("resultImg"),
  resultTitle: document.getElementById("resultTitle"),
  resultMeta: document.getElementById("resultMeta"),
  playAgainBtn: document.getElementById("playAgainBtn"),
  clueLog: document.getElementById("clueLog"),
  leaderboardBody: document.getElementById("leaderboardBody"),
  refreshLbBtn: document.getElementById("refreshLbBtn"),
};

// Adlure-inspired SpotlightCard + MagneticButton micro-interactions (rAF-throttled, zero lag)
function initInteractiveEffects() {
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (isTouch || reduced) return;

  document.querySelectorAll(".spotlight-card").forEach((card) => {
    let raf = 0;
    card.addEventListener("mousemove", (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
        card.style.setProperty("--my", `${e.clientY - rect.top}px`);
        card.style.setProperty("--spot-opacity", "1");
        raf = 0;
      });
    });
    card.addEventListener("mouseleave", () => {
      card.style.setProperty("--spot-opacity", "0");
    });
  });

  document.querySelectorAll(".magnetic-btn").forEach((btn) => {
    let raf = 0;
    btn.addEventListener("mousemove", (e) => {
      if (btn.disabled || raf) return;
      raf = requestAnimationFrame(() => {
        const rect = btn.getBoundingClientRect();
        const x = (e.clientX - rect.left - rect.width / 2) * 0.18;
        const y = (e.clientY - rect.top - rect.height / 2) * 0.18;
        btn.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        raf = 0;
      });
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.transform = "translate3d(0, 0, 0)";
    });
  });

  if (window.gsap) {
    window.gsap.from(".card", {
      y: 14,
      opacity: 0,
      duration: 0.5,
      stagger: 0.08,
      ease: "power2.out",
      clearProps: "transform,opacity",
    });
  }
}

async function apiGet(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

async function apiPost(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

function setFeedback(msg, type = "neutral") {
  els.feedbackBox.textContent = msg;
  els.feedbackBox.className = "feedback" + (type !== "neutral" ? ` ${type}` : "");
}

function addLog(text) {
  const li = document.createElement("li");
  li.textContent = text;
  els.clueLog.appendChild(li);
}

function renderFacultyOptions(filterText = "") {
  const q = filterText.trim().toLowerCase();
  const filtered = state.facultyOptions.filter(
    (f) => f.name.toLowerCase().includes(q) || f.designation.toLowerCase().includes(q)
  );
  const frag = document.createDocumentFragment();
  if (filtered.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No matching faculty";
    frag.appendChild(opt);
  } else {
    for (const f of filtered) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = `${f.name} — ${f.designation}`;
      frag.appendChild(opt);
    }
  }
  els.facultySelect.replaceChildren(frag);
}

function updateStats(score) {
  els.scoreVal.textContent = String(score);
  els.revealedVal.textContent = `${state.revealed.size} / ${state.totalTiles}`;
  els.nextCostVal.textContent = state.revealed.size === 0 ? "Free" : `-${state.penaltyPerExtra}`;
  els.guessBtn.disabled = !(state.status === "active" && state.canGuess && els.facultySelect.value);
}

function buildGrid(gridSize) {
  els.tileGrid.style.gridTemplateColumns = `repeat(${gridSize}, 1fr)`;
  const frag = document.createDocumentFragment();
  const total = gridSize * gridSize;
  for (let i = 0; i < total; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tile";
    btn.dataset.index = String(i);
    btn.setAttribute("aria-label", `Tile ${i + 1}`);
    btn.innerHTML = `
      <span class="tile-face tile-front">${i + 1}</span>
      <span class="tile-face tile-back"><img alt="Revealed tile ${i + 1}" decoding="async" /></span>
    `;
    btn.addEventListener("click", () => onTileClick(i, btn));
    frag.appendChild(btn);
  }
  els.tileGrid.replaceChildren(frag);
}

async function onTileClick(idx, btn) {
  if (state.status !== "active" || state.revealed.has(idx) || state.pendingTiles.has(idx)) return;
  state.pendingTiles.add(idx);
  btn.classList.add("loading");
  try {
    const data = await apiPost("/api/round/reveal", {
      round_id: state.roundId,
      tile_index: idx,
    });
    state.revealed = new Set(data.revealed_tiles);
    state.canGuess = data.can_guess;
    const img = btn.querySelector(".tile-back img");
    img.src = data.data_url;
    btn.classList.remove("loading");
    btn.classList.add("revealed");
    updateStats(data.score);

    if (data.deduction === 0) {
      addLog(`Tile #${idx + 1} flipped (Free first clue · Score: ${data.score})`);
      setFeedback("First clue revealed with 0 deduction. Make your guess or flip another tile.");
    } else {
      addLog(`Tile #${idx + 1} flipped (-${data.deduction} pts · Score: ${data.score})`);
      setFeedback(`Tile #${idx + 1} revealed (-${data.deduction} pts). You may submit a guess now.`);
    }
  } catch (err) {
    btn.classList.remove("loading");
    setFeedback(err.message, "error");
  } finally {
    state.pendingTiles.delete(idx);
  }
}

async function onStartRound() {
  const dept = els.deptSelect.value;
  if (!dept) return;
  const override = els.gridOverride.value;
  const payload = {
    player_name: els.playerName.value.trim() || "Guest Team",
    department: dept,
  };
  if (override === "4" || override === "5") {
    payload.grid_size = Number(override);
  }
  els.startBtn.disabled = true;
  try {
    const data = await apiPost("/api/round/start", payload);
    state.roundId = data.round_id;
    state.department = data.department;
    state.gridSize = data.grid_size;
    state.totalTiles = data.total_tiles;
    state.penaltyPerExtra = data.penalty_per_extra_tile;
    state.revealed = new Set();
    state.pendingTiles.clear();
    state.canGuess = false;
    state.status = "active";
    state.facultyOptions = data.faculty_options;

    els.boardDeptLabel.textContent = data.department;
    els.boardGridLabel.textContent = `${data.grid_size} × ${data.grid_size} Grid`;
    els.facultySearch.value = "";
    els.clueLog.innerHTML = "";
    renderFacultyOptions("");
    buildGrid(data.grid_size);
    updateStats(data.score);

    els.resultBanner.classList.add("hidden");
    els.guessControls.classList.remove("hidden");
    els.setupCard.classList.add("hidden");
    els.gameSection.classList.remove("hidden");
    setFeedback("Flip any tile to begin. Your first clue has no deduction.");
  } catch (err) {
    alert(err.message);
  } finally {
    els.startBtn.disabled = false;
  }
}

async function onSubmitGuess() {
  const guessedId = els.facultySelect.value;
  if (!guessedId || state.status !== "active") return;
  els.guessBtn.disabled = true;
  try {
    const data = await apiPost("/api/round/guess", {
      round_id: state.roundId,
      guessed_faculty_id: guessedId,
    });
    state.canGuess = data.can_guess;
    updateStats(data.score);

    const selectedLabel = els.facultySelect.options[els.facultySelect.selectedIndex]?.textContent || "";
    if (data.correct) {
      state.status = "won";
      addLog(`Guessed ${selectedLabel} — CORRECT (${data.score} pts)`);
      showResult(
        data.full_photo_data_url,
        `Correct! ${data.correct_faculty.name}`,
        `${data.correct_faculty.designation} · ${state.department} · Final Score: ${data.score} (${data.revealed_count} tiles)`,
        "success"
      );
      loadLeaderboard();
    } else {
      addLog(`Guessed ${selectedLabel} — Incorrect`);
      setFeedback(
        `Not quite! Flip another tile for your next clue (-${state.penaltyPerExtra} pts).`,
        "error"
      );
    }
  } catch (err) {
    setFeedback(err.message, "error");
  }
}

async function onForfeit() {
  if (state.status !== "active") return;
  try {
    const data = await apiPost("/api/round/forfeit", { round_id: state.roundId });
    state.status = "forfeited";
    updateStats(0);
    showResult(
      data.full_photo_data_url,
      `Answer: ${data.correct_faculty.name}`,
      `${data.correct_faculty.designation} · ${state.department} · Round Forfeited (0 pts)`,
      "error"
    );
  } catch (err) {
    setFeedback(err.message, "error");
  }
}

function showResult(imgUrl, title, meta, tone) {
  els.resultImg.classList.remove("animate-clockwise-open");
  void els.resultImg.offsetWidth;
  els.resultImg.classList.add("animate-clockwise-open");
  els.resultImg.src = imgUrl;
  els.resultTitle.textContent = title;
  els.resultMeta.textContent = meta;
  els.resultBanner.classList.remove("hidden");
  els.guessControls.classList.add("hidden");
  setFeedback(title, tone);
}

function returnToSetup() {
  els.gameSection.classList.add("hidden");
  els.setupCard.classList.remove("hidden");
  loadDepartments();
}

let availableDepartments = [];

async function loadDepartments() {
  const player = els.playerName.value.trim() || "Guest Team";
  const [data, prog] = await Promise.all([
    apiGet("/api/departments"),
    apiPost("/api/progress", { player_name: player }).catch(() => ({ completed_departments: [] })),
  ]);
  const completed = new Set(prog.completed_departments || []);
  const frag = document.createDocumentFragment();
  availableDepartments = data.departments.filter((d) => d.has_target);
  if (availableDepartments.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "No departments allotted — configure in Admin";
    frag.appendChild(opt);
    els.deptSelect.replaceChildren(frag);
    els.startBtn.disabled = true;
    els.randomDeptBtn.disabled = true;
    return;
  }
  els.startBtn.disabled = false;
  els.randomDeptBtn.disabled = false;
  for (const d of availableDepartments) {
    const opt = document.createElement("option");
    opt.value = d.name;
    opt.dataset.completed = completed.has(d.name) ? "1" : "0";
    const tag = completed.has(d.name) ? " [Completed]" : "";
    opt.textContent = `${d.name} (${d.grid_size}×${d.grid_size}, ${d.faculty_count} faculty)${tag}`;
    frag.appendChild(opt);
  }
  els.deptSelect.replaceChildren(frag);
}

function pickRandomDepartment() {
  if (availableDepartments.length === 0) return;
  const opts = Array.from(els.deptSelect.options);
  const unplayed = opts.filter((o) => o.dataset.completed !== "1");
  const pool = unplayed.length > 0 ? unplayed : opts;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  els.deptSelect.value = pick.value;
  onStartRound();
}

async function loadLeaderboard() {
  const data = await apiGet("/api/leaderboard");
  const rows = data.leaderboard || [];
  if (rows.length === 0) {
    els.leaderboardBody.innerHTML =
      '<tr><td colspan="6" style="color: var(--taupe);">No completed rounds yet.</td></tr>';
    return;
  }
  els.leaderboardBody.innerHTML = rows
    .map(
      (r, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(r.player_name)}</strong></td>
        <td>${escapeHtml(r.department)}</td>
        <td>${r.grid_size}×${r.grid_size}</td>
        <td>${r.tiles_used}</td>
        <td><strong>${r.score}</strong></td>
      </tr>`
    )
    .join("");
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let searchTimer = 0;
els.startBtn.addEventListener("click", onStartRound);
els.randomDeptBtn.addEventListener("click", pickRandomDepartment);
els.playerName.addEventListener("change", loadDepartments);
els.guessBtn.addEventListener("click", onSubmitGuess);
els.forfeitBtn.addEventListener("click", onForfeit);
els.backBtn.addEventListener("click", returnToSetup);
els.playAgainBtn.addEventListener("click", returnToSetup);
els.refreshLbBtn.addEventListener("click", loadLeaderboard);
els.facultySearch.addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    renderFacultyOptions(e.target.value);
    updateStats(Number(els.scoreVal.textContent));
  }, 80);
});
els.facultySelect.addEventListener("change", () => updateStats(Number(els.scoreVal.textContent)));

initInteractiveEffects();
loadDepartments();
loadLeaderboard();
