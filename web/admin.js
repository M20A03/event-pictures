const els = {
  facName: document.getElementById("facName"),
  facDept: document.getElementById("facDept"),
  facDesig: document.getElementById("facDesig"),
  facGrid: document.getElementById("facGrid"),
  facFile: document.getElementById("facFile"),
  facUrl: document.getElementById("facUrl"),
  cropFocus: document.getElementById("cropFocus"),
  setTargetChk: document.getElementById("setTargetChk"),
  uploadBtn: document.getElementById("uploadBtn"),
  uploadMsg: document.getElementById("uploadMsg"),
  previewImg: document.getElementById("previewImg"),
  cropOverlay: document.getElementById("cropOverlay"),
  deptSuggestions: document.getElementById("deptSuggestions"),
  deptTableBody: document.getElementById("deptTableBody"),
  facultyTableBody: document.getElementById("facultyTableBody"),
  resetLbBtn: document.getElementById("resetLbBtn"),
};

let selectedDataUrl = "";

function renderOverlay(size) {
  els.cropOverlay.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
  els.cropOverlay.innerHTML = "";
  for (let i = 0; i < size * size; i++) {
    els.cropOverlay.appendChild(document.createElement("div"));
  }
}

els.facGrid.addEventListener("change", () => renderOverlay(Number(els.facGrid.value)));

els.cropFocus.addEventListener("change", () => {
  const f = els.cropFocus.value;
  els.previewImg.style.objectPosition = f === "top" ? "center top" : f === "bottom" ? "center bottom" : "center center";
});

els.facUrl.addEventListener("input", () => {
  const url = els.facUrl.value.trim();
  if (url.startsWith("http://") || url.startsWith("https://")) {
    els.previewImg.src = url;
    els.previewImg.classList.remove("hidden");
  }
});

els.facFile.addEventListener("change", () => {
  const file = els.facFile.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    selectedDataUrl = reader.result;
    els.previewImg.src = selectedDataUrl;
    els.previewImg.classList.remove("hidden");
  };
  reader.readAsDataURL(file);
});

async function uploadFaculty() {
  const name = els.facName.value.trim();
  const department = els.facDept.value.trim();
  const designation = els.facDesig.value.trim() || "Faculty";
  const gridSize = Number(els.facGrid.value);
  const imageUrl = els.facUrl.value.trim();
  const cropFocus = els.cropFocus.value;
  if (!name || !department || (!selectedDataUrl && !imageUrl)) {
    showMsg("Please enter name, department, and choose a photo or paste an image URL.", true);
    return;
  }
  els.uploadBtn.disabled = true;
  try {
    const res = await fetch("/api/admin/faculty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        department,
        designation,
        grid_size: gridSize,
        crop_focus: cropFocus,
        set_as_target: els.setTargetChk.checked,
        image_base64: selectedDataUrl || undefined,
        image_url: !selectedDataUrl ? imageUrl : undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed");
    showMsg(`Saved ${data.name} (${data.department}) and sliced 4×4 + 5×5 tiles.`, false);
    els.facName.value = "";
    els.facFile.value = "";
    els.facUrl.value = "";
    selectedDataUrl = "";
    loadOverview();
  } catch (err) {
    showMsg(err.message, true);
  } finally {
    els.uploadBtn.disabled = false;
  }
}

function showMsg(msg, isError) {
  els.uploadMsg.textContent = msg;
  els.uploadMsg.className = "feedback " + (isError ? "error" : "success");
}

async function loadOverview() {
  const res = await fetch("/api/admin/overview");
  const data = await res.json();
  const depts = data.departments || [];
  const allFaculty = data.faculty || [];

  els.deptSuggestions.innerHTML = depts
    .map((d) => `<option value="${escapeHtml(d.name)}"></option>`)
    .join("");

  els.deptTableBody.innerHTML = "";
  for (const d of depts) {
    const deptFac = allFaculty.filter((f) => f.department === d.name);
    const tr = document.createElement("tr");
    const facSelectHtml = deptFac
      .map(
        (f) =>
          `<option value="${escapeHtml(f.id)}" ${f.id === d.target_faculty_id ? "selected" : ""}>${escapeHtml(f.name)}</option>`
      )
      .join("");
    tr.innerHTML = `
      <td><strong>${escapeHtml(d.name)}</strong></td>
      <td>${d.faculty_count}</td>
      <td><select class="row-fac">${facSelectHtml}</select></td>
      <td>
        <select class="row-grid">
          <option value="4" ${d.grid_size === 4 ? "selected" : ""}>4 × 4</option>
          <option value="5" ${d.grid_size === 5 ? "selected" : ""}>5 × 5</option>
        </select>
      </td>
      <td><button class="btn btn-outline row-save" type="button">Save Allotment</button></td>
    `;
    tr.querySelector(".row-save").addEventListener("click", async () => {
      const targetId = tr.querySelector(".row-fac").value;
      const gridSize = Number(tr.querySelector(".row-grid").value);
      const r = await fetch("/api/admin/allot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ department: d.name, target_faculty_id: targetId, grid_size: gridSize }),
      });
      if (r.ok) showMsg(`Updated allotment for ${d.name}.`, false);
    });
    els.deptTableBody.appendChild(tr);
  }

  els.facultyTableBody.innerHTML = "";
  for (const f of allFaculty) {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong>${escapeHtml(f.name)}</strong></td>
      <td>${escapeHtml(f.department)}</td>
      <td>${escapeHtml(f.designation)}</td>
      <td><button class="btn btn-outline row-del" type="button">Delete</button></td>
    `;
    tr.querySelector(".row-del").addEventListener("click", async () => {
      const r = await fetch("/api/admin/faculty/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ faculty_id: f.id }),
      });
      if (r.ok) {
        showMsg(`Deleted ${f.name}.`, false);
        loadOverview();
      }
    });
    els.facultyTableBody.appendChild(tr);
  }
}

els.resetLbBtn.addEventListener("click", async () => {
  const r = await fetch("/api/admin/reset-leaderboard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (r.ok) showMsg("Cleared all rounds and reset leaderboard.", false);
});

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

els.uploadBtn.addEventListener("click", uploadFaculty);
renderOverlay(4);
loadOverview();
