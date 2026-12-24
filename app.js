(() => {
  'use strict';

  const STORAGE_KEY = 'dis_teknisyeni_takip_v1';

  const CATEGORIES = {
    Protez: ['Çift Çene', 'Tek Çene', 'Gece Plağı'],
    Tamir: ['Kırık Tamiri', 'Diş İlavesi', 'Besleme', 'Kroşe İlavesi']
  };

  const SUBTYPE_WEIGHTS = {
    'Çift Çene': 2,
    'Tek Çene': 1,
    'Gece Plağı': 0.25,
    'Kırık Tamiri': 1,
    'Diş İlavesi': 1,
    'Besleme': 1,
    'Kroşe İlavesi': 1
  };

  function getJobWeight(jobOrSubtype) {
    const subtype = typeof jobOrSubtype === 'string' ? jobOrSubtype : jobOrSubtype?.subtype;
    return SUBTYPE_WEIGHTS[subtype] ?? 1;
  }

  function formatWeight(num) {
    const rounded = Math.round((Number(num) || 0) * 100) / 100;
    return rounded.toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  }

  const MONTH_NAMES_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
  ];

  // --- Helpers ---
  function getTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getCurrentMonthKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  function formatMonthLabel(monthKey) {
    if (!monthKey || !monthKey.includes('-')) return monthKey || '';
    const [y, m] = monthKey.split('-');
    const idx = Math.max(0, Math.min(11, Number(m) - 1));
    return `${MONTH_NAMES_TR[idx]} ${y}`;
  }

  function formatDateTR(isoDate) {
    if (!isoDate || !isoDate.includes('-')) return isoDate || '';
    const [y, m, d] = isoDate.split('-');
    return `${d}.${m}.${y}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeText(str) {
    return String(str || '').toLocaleLowerCase('tr-TR').trim();
  }

  function createId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  // --- State ---
  let state = loadState();
  let selectedBranch = 'Protez';
  let selectedSubtype = CATEGORIES.Protez[0];
  let activeFilter = 'all';
  let toastTimer = null;
  let deferredInstallPrompt = null;

  // Scanner state
  let scannerStream = null;
  let scannerRafId = null;
  let scannerActive = false;
  let torchEnabled = false;
  let barcodeDetector = null;
  let html5QrInstance = null;
  let html5QrLoadPromise = null;

  function loadState() {
    const fallback = {
      activeMonth: getCurrentMonthKey(),
      jobs: [],
      archive: {}
    };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return {
        activeMonth: parsed.activeMonth || getCurrentMonthKey(),
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
        archive: parsed.archive && typeof parsed.archive === 'object' ? parsed.archive : {}
      };
    } catch {
      return fallback;
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function checkMonthlyRollover() {
    const current = getCurrentMonthKey();
    if (state.activeMonth === current) return false;

    const oldMonth = state.activeMonth;
    if (state.jobs.length > 0) {
      const existing = Array.isArray(state.archive[oldMonth]) ? state.archive[oldMonth] : [];
      state.archive[oldMonth] = [...existing, ...state.jobs];
    }
    state.activeMonth = current;
    state.jobs = [];
    saveState();
    showToast(`Yeni ay başladı (${formatMonthLabel(current)}). Önceki ay arşive alındı.`);
    return true;
  }

  // --- DOM Elements ---
  const headerMonthLabel = document.getElementById('headerMonthLabel');
  const headerTotalPill = document.getElementById('headerTotalPill');
  const statTotal = document.getElementById('statTotal');
  const statProtez = document.getElementById('statProtez');
  const statTamir = document.getElementById('statTamir');
  const subtypeMiniGrid = document.getElementById('subtypeMiniGrid');

  const jobForm = document.getElementById('jobForm');
  const barcodeInput = document.getElementById('barcodeInput');
  const barcodeDupHint = document.getElementById('barcodeDupHint');
  const subtypeGrid = document.getElementById('subtypeGrid');
  const doctorInput = document.getElementById('doctorInput');
  const patientInput = document.getElementById('patientInput');
  const dateInput = document.getElementById('dateInput');
  const noteInput = document.getElementById('noteInput');

  const searchInput = document.getElementById('searchInput');
  const listMeta = document.getElementById('listMeta');
  const jobsList = document.getElementById('jobsList');

  const archiveCountBadge = document.getElementById('archiveCountBadge');
  const archiveList = document.getElementById('archiveList');

  const exportCsvBtn = document.getElementById('exportCsvBtn');
  const exportJsonBtn = document.getElementById('exportJsonBtn');
  const importJsonInput = document.getElementById('importJsonInput');
  const manualResetBtn = document.getElementById('manualResetBtn');

  const installAppBtn = document.getElementById('installAppBtn');
  const installHintText = document.getElementById('installHintText');

  // Scanner modal elements
  const openScannerBtn = document.getElementById('openScannerBtn');
  const ocrPhotoInput = document.getElementById('ocrPhotoInput');
  const ocrProgress = document.getElementById('ocrProgress');
  const ocrProgressText = document.getElementById('ocrProgressText');
  const ocrProgressPct = document.getElementById('ocrProgressPct');
  const ocrBarFill = document.getElementById('ocrBarFill');
  const scannerModal = document.getElementById('scannerModal');
  const closeScannerBtn = document.getElementById('closeScannerBtn');
  const cancelScannerBtn = document.getElementById('cancelScannerBtn');
  const scannerVideo = document.getElementById('scannerVideo');
  const html5QrContainer = document.getElementById('html5QrContainer');
  const scannerStatus = document.getElementById('scannerStatus');
  const scannerOverlayMsg = document.getElementById('scannerOverlayMsg');
  const torchBtn = document.getElementById('torchBtn');
  const scanPhotoInput = document.getElementById('scanPhotoInput');

  // Edit modal elements
  const editModal = document.getElementById('editModal');
  const editForm = document.getElementById('editForm');
  const closeEditBtn = document.getElementById('closeEditBtn');
  const cancelEditBtn = document.getElementById('cancelEditBtn');
  const editIdInput = document.getElementById('editIdInput');
  const editBarcodeInput = document.getElementById('editBarcodeInput');
  const editBranchSelect = document.getElementById('editBranchSelect');
  const editSubtypeSelect = document.getElementById('editSubtypeSelect');
  const editDoctorInput = document.getElementById('editDoctorInput');
  const editPatientInput = document.getElementById('editPatientInput');
  const editDateInput = document.getElementById('editDateInput');
  const editNoteInput = document.getElementById('editNoteInput');

  // Archive detail modal
  const archiveDetailModal = document.getElementById('archiveDetailModal');
  const archiveDetailTitle = document.getElementById('archiveDetailTitle');
  const archiveDetailBody = document.getElementById('archiveDetailBody');
  const closeArchiveDetailBtn = document.getElementById('closeArchiveDetailBtn');

  const toastEl = document.getElementById('toast');

  // --- UI Helpers ---
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 2800);
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderBranchAndSubtypes() {
    document.querySelectorAll('.branch-btn').forEach((btn) => {
      const active = btn.dataset.branch === selectedBranch;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const list = CATEGORIES[selectedBranch] || [];
    if (!list.includes(selectedSubtype)) {
      selectedSubtype = list[0];
    }

    const cls = selectedBranch.toLowerCase();
    subtypeGrid.innerHTML = list
      .map((sub) => {
        const active = sub === selectedSubtype ? 'active' : '';
        const w = getJobWeight(sub);
        const weightText = selectedBranch === 'Protez' ? ` (${formatWeight(w)})` : '';
        return `<button type="button" class="subtype-btn ${cls} ${active}" data-subtype="${escapeHtml(sub)}" aria-pressed="${sub === selectedSubtype}">${escapeHtml(sub)}${weightText}</button>`;
      })
      .join('');

    subtypeGrid.querySelectorAll('.subtype-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedSubtype = btn.dataset.subtype;
        renderBranchAndSubtypes();
      });
    });
  }

  function countJobs(jobs) {
    const counts = {
      recordCount: jobs.length,
      total: 0,
      Protez: 0,
      Tamir: 0,
      subtypes: {},
      subtypeRecords: {}
    };
    Object.entries(CATEGORIES).forEach(([, subs]) => {
      subs.forEach((sub) => {
        counts.subtypes[sub] = 0;
        counts.subtypeRecords[sub] = 0;
      });
    });

    jobs.forEach((job) => {
      const w = getJobWeight(job);
      counts.total += w;
      if (job.branch === 'Protez') counts.Protez += w;
      else if (job.branch === 'Tamir') counts.Tamir += w;
      if (job.subtype) {
        counts.subtypes[job.subtype] = (counts.subtypes[job.subtype] || 0) + w;
        counts.subtypeRecords[job.subtype] = (counts.subtypeRecords[job.subtype] || 0) + 1;
      }
    });
    return counts;
  }

  function renderSummary() {
    const monthLabel = formatMonthLabel(state.activeMonth);
    const counts = countJobs(state.jobs);

    headerMonthLabel.textContent = monthLabel;
    headerTotalPill.textContent = `${formatWeight(counts.total)} değer`;
    statTotal.textContent = formatWeight(counts.total);
    statProtez.textContent = formatWeight(counts.Protez);
    statTamir.textContent = formatWeight(counts.Tamir);

    const tiles = [];
    Object.entries(CATEGORIES).forEach(([branch, subs]) => {
      const cls = branch.toLowerCase();
      subs.forEach((sub) => {
        const label = branch === 'Protez' ? `${sub} (×${formatWeight(getJobWeight(sub))})` : sub;
        tiles.push(`
          <div class="mini-stat ${cls}">
            <span class="mini-stat-label">${escapeHtml(label)}</span>
            <span class="mini-stat-val">${formatWeight(counts.subtypes[sub] || 0)}</span>
          </div>
        `);
      });
    });
    subtypeMiniGrid.innerHTML = tiles.join('');
  }

  function checkDuplicateBarcode(rawCode) {
    const code = String(rawCode || '').trim();
    if (!code) {
      barcodeDupHint.classList.add('hidden');
      barcodeDupHint.textContent = '';
      return null;
    }
    const existing = state.jobs.find(
      (j) => j.barcode && j.barcode.toLowerCase() === code.toLowerCase()
    );
    if (existing) {
      barcodeDupHint.textContent = `Uyarı: Bu barkod bu ay zaten kayıtlı (${existing.branch} - ${existing.subtype}, ${formatDateTR(existing.date)}).`;
      barcodeDupHint.classList.remove('hidden');
      return existing;
    }
    barcodeDupHint.classList.add('hidden');
    barcodeDupHint.textContent = '';
    return null;
  }

  function renderJobsList() {
    const query = normalizeText(searchInput.value);
    const filtered = state.jobs
      .filter((job) => activeFilter === 'all' || job.branch === activeFilter)
      .filter((job) => {
        if (!query) return true;
        const haystack = normalizeText(
          `${job.barcode} ${job.branch} ${job.subtype} ${job.doctor} ${job.patient} ${job.note}`
        );
        return haystack.includes(query);
      })
      .sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });

    listMeta.textContent = `${filtered.length} kayıt gösteriliyor`;

    if (filtered.length === 0) {
      jobsList.innerHTML = `<div class="empty-state">Bu ay için eşleşen iş kaydı bulunamadı.</div>`;
      return;
    }

    jobsList.innerHTML = filtered
      .map((job) => {
        const cls = job.branch === 'Tamir' ? 'tamir' : 'protez';
        const metaParts = [];
        if (job.doctor) metaParts.push(`<strong>${escapeHtml(job.doctor)}</strong>`);
        if (job.patient) metaParts.push(escapeHtml(job.patient));

        return `
          <article class="job-item" data-id="${escapeHtml(job.id)}">
            <div class="job-item-top">
              <div class="job-badges">
                <span class="tag ${cls}">${escapeHtml(job.branch)}</span>
                <span class="tag subtype">${escapeHtml(job.subtype)}${job.branch === 'Protez' ? ` (×${formatWeight(getJobWeight(job))})` : ''}</span>
              </div>
              <span class="job-date">${escapeHtml(formatDateTR(job.date))}</span>
            </div>
            <div class="job-details">
              ${job.barcode ? `<span class="job-barcode"># ${escapeHtml(job.barcode)}</span>` : ''}
              ${metaParts.length ? `<div>${metaParts.join(' • ')}</div>` : ''}
              ${job.note ? `<div class="job-note">${escapeHtml(job.note)}</div>` : ''}
            </div>
            <div class="job-actions">
              <button type="button" class="btn-xs edit" data-action="edit" data-id="${escapeHtml(job.id)}">Düzenle</button>
              <button type="button" class="btn-xs delete" data-action="delete" data-id="${escapeHtml(job.id)}">Sil</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderArchive() {
    const keys = Object.keys(state.archive).sort((a, b) => b.localeCompare(a));
    archiveCountBadge.textContent = `${keys.length} ay`;

    if (keys.length === 0) {
      archiveList.innerHTML = `<div class="empty-state">Henüz arşivlenmiş geçmiş ay yok. Ay değiştiğinde veya manuel sıfırladığında kayıtlar burada görünür.</div>`;
      return;
    }

    archiveList.innerHTML = keys
      .map((key) => {
        const jobs = Array.isArray(state.archive[key]) ? state.archive[key] : [];
        const counts = countJobs(jobs);
        return `
          <button type="button" class="archive-item" data-month="${escapeHtml(key)}">
            <div>
              <strong>${escapeHtml(formatMonthLabel(key))}</strong><br />
              <span>Toplam ${formatWeight(counts.total)} değer (${counts.recordCount} kayıt)</span>
            </div>
            <div class="archive-item-counts">
              <span class="tag protez">P: ${formatWeight(counts.Protez)}</span>
              <span class="tag tamir">T: ${formatWeight(counts.Tamir)}</span>
            </div>
          </button>
        `;
      })
      .join('');

    archiveList.querySelectorAll('.archive-item').forEach((btn) => {
      btn.addEventListener('click', () => openArchiveDetail(btn.dataset.month));
    });
  }

  function renderAll() {
    renderSummary();
    renderBranchAndSubtypes();
    renderJobsList();
    renderArchive();
  }

  // --- Edit Modal ---
  function fillEditSubtypes(branch, currentSubtype) {
    const list = CATEGORIES[branch] || [];
    editSubtypeSelect.innerHTML = list
      .map((sub) => `<option value="${escapeHtml(sub)}">${escapeHtml(sub)}</option>`)
      .join('');
    editSubtypeSelect.value = list.includes(currentSubtype) ? currentSubtype : list[0];
  }

  function openEditModal(jobId) {
    const job = state.jobs.find((j) => j.id === jobId);
    if (!job) return;
    editIdInput.value = job.id;
    editBarcodeInput.value = job.barcode || '';
    editBranchSelect.value = job.branch;
    fillEditSubtypes(job.branch, job.subtype);
    editDoctorInput.value = job.doctor || '';
    editPatientInput.value = job.patient || '';
    editDateInput.value = job.date || getTodayISO();
    editNoteInput.value = job.note || '';
    editModal.classList.remove('hidden');
  }

  function closeEditModal() {
    editModal.classList.add('hidden');
  }

  // --- Archive Detail Modal ---
  function openArchiveDetail(monthKey) {
    const jobs = Array.isArray(state.archive[monthKey]) ? state.archive[monthKey] : [];
    const counts = countJobs(jobs);
    archiveDetailTitle.textContent = formatMonthLabel(monthKey);

    const summaryRows = [];
    Object.entries(CATEGORIES).forEach(([branch, subs]) => {
      subs.forEach((sub) => {
        summaryRows.push(`
          <div class="mini-stat ${branch.toLowerCase()}">
            <span class="mini-stat-label">${escapeHtml(sub)}</span>
            <span class="mini-stat-val">${formatWeight(counts.subtypes[sub] || 0)}</span>
          </div>
        `);
      });
    });

    const jobItems = jobs
      .slice()
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
      .map((job) => {
        const cls = job.branch === 'Tamir' ? 'tamir' : 'protez';
        return `
          <div class="job-item">
            <div class="job-item-top">
              <div class="job-badges">
                <span class="tag ${cls}">${escapeHtml(job.branch)}</span>
                <span class="tag subtype">${escapeHtml(job.subtype)}${job.branch === 'Protez' ? ` (×${formatWeight(getJobWeight(job))})` : ''}</span>
              </div>
              <span class="job-date">${escapeHtml(formatDateTR(job.date))}</span>
            </div>
            <div class="job-details">
              ${job.barcode ? `<span class="job-barcode"># ${escapeHtml(job.barcode)}</span>` : ''}
              ${job.doctor || job.patient ? `<div>${escapeHtml([job.doctor, job.patient].filter(Boolean).join(' • '))}</div>` : ''}
              ${job.note ? `<div class="job-note">${escapeHtml(job.note)}</div>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    archiveDetailBody.innerHTML = `
      <div class="summary-splits">
        <div class="split-badge protez" style="flex:1"><span>Protez</span><strong>${formatWeight(counts.Protez)}</strong></div>
        <div class="split-badge tamir" style="flex:1"><span>Tamir</span><strong>${formatWeight(counts.Tamir)}</strong></div>
      </div>
      <div class="subtype-mini-grid">${summaryRows.join('')}</div>
      <div class="jobs-list" style="margin-top:8px;">
        ${jobItems || '<div class="empty-state">Kayıt yok.</div>'}
      </div>
    `;
    archiveDetailModal.classList.remove('hidden');
  }

  // --- Export / Import ---
  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportCsv() {
    if (state.jobs.length === 0) {
      showToast('Bu ay indirilecek kayıt yok.');
      return;
    }
    const header = ['Tarih', 'Barkod', 'Ana Dal', 'İş Türü', 'Değer', 'Doktor / Klinik', 'Hasta', 'Not'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = state.jobs.map((j) =>
      [formatDateTR(j.date), j.barcode, j.branch, j.subtype, formatWeight(getJobWeight(j)), j.doctor, j.patient, j.note]
        .map(esc)
        .join(';')
    );
    const csv = '\uFEFF' + [header.map(esc).join(';'), ...rows].join('\r\n');
    downloadFile(csv, `dis-is-takip-${state.activeMonth}.csv`, 'text/csv;charset=utf-8;');
    showToast('Excel (CSV) dosyası indirildi.');
  }

  function exportJson() {
    const payload = JSON.stringify(state, null, 2);
    downloadFile(payload, `dis-is-takip-yedek-${getTodayISO()}.json`, 'application/json');
    showToast('Yedek dosyası indirildi.');
  }

  function importJson(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed.jobs) || typeof parsed.archive !== 'object') {
          showToast('Geçersiz yedek dosyası.');
          return;
        }
        if (!confirm('Mevcut kayıtların üzerine bu yedek yüklensin mi?')) return;
        state = {
          activeMonth: parsed.activeMonth || getCurrentMonthKey(),
          jobs: parsed.jobs,
          archive: parsed.archive || {}
        };
        saveState();
        renderAll();
        showToast('Yedek başarıyla yüklendi.');
      } catch {
        showToast('Yedek dosyası okunamadı.');
      }
    };
    reader.readAsText(file);
  }

  // --- Barcode Parsing & Camera Scanner ---
  function applyScannedText(rawValue) {
    const value = String(rawValue || '').trim();
    if (!value) return;

    if (navigator.vibrate) {
      try { navigator.vibrate(100); } catch {}
    }

    let filledDetails = false;

    // 1) Try JSON QR payload
    if (value.startsWith('{') && value.endsWith('}')) {
      try {
        const obj = JSON.parse(value);
        if (obj.barkod || obj.barcode || obj.no || obj.id) {
          barcodeInput.value = String(obj.barkod || obj.barcode || obj.no || obj.id);
        }
        if (obj.doktor || obj.doctor || obj.klinik) {
          doctorInput.value = String(obj.doktor || obj.doctor || obj.klinik);
          filledDetails = true;
        }
        if (obj.hasta || obj.patient) {
          patientInput.value = String(obj.hasta || obj.patient);
          filledDetails = true;
        }
        if (obj.not || obj.note) {
          noteInput.value = String(obj.not || obj.note);
          filledDetails = true;
        }
        const rawBranch = String(obj.tur || obj.anaDal || obj.branch || '').toLowerCase();
        if (rawBranch.includes('tamir')) {
          selectedBranch = 'Tamir';
          filledDetails = true;
        } else if (rawBranch.includes('protez')) {
          selectedBranch = 'Protez';
          filledDetails = true;
        }
        const rawSub = String(obj.altTur || obj.subtype || '').toLowerCase();
        if (rawSub) {
          for (const [b, subs] of Object.entries(CATEGORIES)) {
            const match = subs.find((s) => s.toLowerCase().includes(rawSub));
            if (match) {
              selectedBranch = b;
              selectedSubtype = match;
              filledDetails = true;
              break;
            }
          }
        }
        renderBranchAndSubtypes();
        checkDuplicateBarcode(barcodeInput.value);
        showToast('QR kod bilgileri forma aktarıldı.');
        return;
      } catch {
        // Fall through to plain text handling
      }
    }

    // 2) Try multi-line key:value format
    if (value.includes('\n') && value.includes(':')) {
      const lines = value.split(/\r?\n/);
      lines.forEach((line) => {
        const idx = line.indexOf(':');
        if (idx === -1) return;
        const k = normalizeText(line.slice(0, idx));
        const v = line.slice(idx + 1).trim();
        if (!v) return;
        if (k.includes('barkod') || k === 'no' || k.includes('kod')) barcodeInput.value = v;
        else if (k.includes('doktor') || k.includes('klinik')) { doctorInput.value = v; filledDetails = true; }
        else if (k.includes('hasta')) { patientInput.value = v; filledDetails = true; }
        else if (k.includes('not')) { noteInput.value = v; filledDetails = true; }
      });
      if (filledDetails) {
        checkDuplicateBarcode(barcodeInput.value);
        showToast('Barkod bilgileri forma aktarıldı.');
        return;
      }
    }

    // 3) Standard barcode number / string
    barcodeInput.value = value;
    const dup = checkDuplicateBarcode(value);
    showToast(dup ? 'Barkod okundu (bu ay zaten kayıtlı!)' : `Barkod okundu: ${value}`);
  }

  function ensureBarcodeDetector() {
    if (barcodeDetector) return barcodeDetector;
    if (!('BarcodeDetector' in window)) return null;
    try {
      barcodeDetector = new BarcodeDetector({
        formats: [
          'code_128', 'code_39', 'ean_13', 'ean_8',
          'qr_code', 'codabar', 'itf', 'upc_a', 'upc_e', 'data_matrix'
        ]
      });
      return barcodeDetector;
    } catch {
      try {
        barcodeDetector = new BarcodeDetector();
        return barcodeDetector;
      } catch {
        return null;
      }
    }
  }

  function showScannerOverlay(msg) {
    scannerOverlayMsg.textContent = msg;
    scannerOverlayMsg.classList.remove('hidden');
  }

  function hideScannerOverlay() {
    scannerOverlayMsg.textContent = '';
    scannerOverlayMsg.classList.add('hidden');
  }

  function loadHtml5Qrcode() {
    if (window.Html5Qrcode) return Promise.resolve(window.Html5Qrcode);
    if (html5QrLoadPromise) return html5QrLoadPromise;
    html5QrLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
      script.async = true;
      script.onload = () => resolve(window.Html5Qrcode);
      script.onerror = () => {
        html5QrLoadPromise = null;
        reject(new Error('html5-qrcode yüklenemedi'));
      };
      document.head.appendChild(script);
    });
    return html5QrLoadPromise;
  }

  async function openIosFallbackScanner() {
    scannerVideo.classList.add('hidden');
    html5QrContainer.classList.remove('hidden');
    const scanFrame = scannerModal.querySelector('.scan-frame');
    if (scanFrame) scanFrame.classList.add('hidden');
    scannerStatus.textContent = 'Barkod okuyucu hazırlanıyor...';
    try {
      const Html5Qrcode = await loadHtml5Qrcode();
      if (!scannerActive) return;

      html5QrInstance = new Html5Qrcode('html5QrContainer');
      await html5QrInstance.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 240, height: 150 }
        },
        (decodedText) => {
          if (!scannerActive) return;
          closeScanner();
          applyScannedText(decodedText);
        },
        () => {}
      );
      scannerStatus.textContent = 'Barkodu çerçeve içine getir...';
    } catch (err) {
      scannerStatus.textContent = 'Kamera açılamadı.';
      const msg = err && String(err).includes('NotAllowedError')
        ? 'Kamera izni verilmedi. Safari / Chrome ayarlarından kamera iznini açıp tekrar dene.'
        : 'Canlı tarayıcı yüklenemedi. İnternet bağlantını kontrol et, "Fotoğraftan Oku" seçeneğini kullan veya barkodu elle yaz.';
      showScannerOverlay(msg);
    }
  }

  async function openScanner() {
    scannerModal.classList.remove('hidden');
    hideScannerOverlay();
    torchBtn.classList.add('hidden');
    scannerVideo.classList.remove('hidden');
    html5QrContainer.classList.add('hidden');
    torchEnabled = false;
    scannerActive = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      scannerStatus.textContent = 'Kamera erişimi bulunamadı.';
      showScannerOverlay('Kamera için uygulamanın HTTPS (güvenli bağlantı) üzerinde açılması gerekir. Şimdilik "Fotoğraftan Oku" veya elle giriş yapabilirsin.');
      return;
    }

    const detector = ensureBarcodeDetector();
    if (!detector) {
      // iOS Safari / browsers without native BarcodeDetector
      await openIosFallbackScanner();
      return;
    }

    try {
      scannerStatus.textContent = 'Kamera başlatılıyor...';
      scannerStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });

      if (!scannerActive) {
        stopScanner();
        return;
      }

      scannerVideo.srcObject = scannerStream;
      await scannerVideo.play();
      scannerStatus.textContent = 'Barkodu çerçeve içine getir...';

      // Check torch support
      const track = scannerStream.getVideoTracks()[0];
      if (track && track.getCapabilities) {
        const caps = track.getCapabilities();
        if (caps.torch) {
          torchBtn.classList.remove('hidden');
        }
      }

      const scanLoop = async () => {
        if (!scannerActive) return;
        if (scannerVideo.readyState >= 2) {
          try {
            const codes = await detector.detect(scannerVideo);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              const raw = codes[0].rawValue;
              closeScanner();
              applyScannedText(raw);
              return;
            }
          } catch {
            // Ignore transient frame detection errors
          }
        }
        scannerRafId = requestAnimationFrame(scanLoop);
      };
      scannerRafId = requestAnimationFrame(scanLoop);
    } catch (err) {
      scannerStatus.textContent = 'Kamera açılamadı.';
      const msg = err && err.name === 'NotAllowedError'
        ? 'Kamera izni verilmedi. Tarayıcı ayarlarından kamera iznini açıp tekrar dene.'
        : 'Kamera başlatılamadı. Barkodu elle yazabilir veya "Fotoğraftan Oku" seçeneğini kullanabilirsin.';
      showScannerOverlay(msg);
    }
  }

  function stopScanner() {
    scannerActive = false;
    if (scannerRafId) {
      cancelAnimationFrame(scannerRafId);
      scannerRafId = null;
    }
    if (html5QrInstance) {
      const inst = html5QrInstance;
      html5QrInstance = null;
      inst.stop().then(() => inst.clear()).catch(() => {});
    }
    if (scannerStream) {
      scannerStream.getTracks().forEach((t) => t.stop());
      scannerStream = null;
    }
    scannerVideo.srcObject = null;
    html5QrContainer.classList.add('hidden');
    scannerVideo.classList.remove('hidden');
    const scanFrame = scannerModal.querySelector('.scan-frame');
    if (scanFrame) scanFrame.classList.remove('hidden');
  }

  function closeScanner() {
    stopScanner();
    scannerModal.classList.add('hidden');
  }

  async function scanFromPhotoFile(file) {
    if (!file) return;
    const detector = ensureBarcodeDetector();
    if (!detector) {
      showToast('Bu tarayıcıda fotoğraf tarama desteklenmiyor.');
      return;
    }
    try {
      scannerStatus.textContent = 'Fotoğraf taranıyor...';
      const bitmap = await createImageBitmap(file);
      const codes = await detector.detect(bitmap);
      if (bitmap.close) bitmap.close();

      if (codes && codes.length > 0 && codes[0].rawValue) {
        closeScanner();
        applyScannedText(codes[0].rawValue);
      } else {
        scannerStatus.textContent = 'Fotoğrafta barkod bulunamadı. Daha net çekip dene.';
        showToast('Barkod okunamadı.');
      }
    } catch {
      scannerStatus.textContent = 'Fotoğraf okunamadı.';
    }
  }

  // --- Hospital Label OCR ---
  let tesseractLoadPromise = null;

  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tesseractLoadPromise) return tesseractLoadPromise;
    tesseractLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      script.async = true;
      script.onload = () => resolve(window.Tesseract);
      script.onerror = () => {
        tesseractLoadPromise = null;
        reject(new Error('Tesseract yüklenemedi'));
      };
      document.head.appendChild(script);
    });
    return tesseractLoadPromise;
  }

  function setOcrProgress(text, percent) {
    const p = Math.max(0, Math.min(100, Math.round(percent)));
    ocrProgress.classList.remove('hidden');
    ocrProgressText.textContent = text;
    ocrProgressPct.textContent = `${p}%`;
    ocrBarFill.style.width = `${p}%`;
  }

  function hideOcrProgress() {
    ocrProgress.classList.add('hidden');
    ocrBarFill.style.width = '0%';
  }

  async function prepareImageForOcr(file) {
    const bitmap = await createImageBitmap(file);
    const maxW = 1600;
    const scale = bitmap.width > maxW ? maxW / bitmap.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();

    // Grayscale + mild contrast boost for thermal hospital labels
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    const contrast = 1.35;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const enhanced = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
      d[i] = enhanced;
      d[i + 1] = enhanced;
      d[i + 2] = enhanced;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  function parseHospitalLabelText(rawText, detectedBarcode) {
    const result = {
      barcode: detectedBarcode ? String(detectedBarcode).trim() : '',
      patient: '',
      doctor: '',
      clinic: '',
      date: ''
    };

    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const fullText = lines.join('\n');

    // Helper: clean OCR label noise from person names
    const cleanPersonName = (s) =>
      String(s || '')
        .replace(/[^A-Za-zÇĞİÖŞÜçğıöşü\s.]/g, ' ')
        .replace(/\b(No|N0|Muracaat|Müracaat|Mıracaat|Sira|Sıra|Gss|Hasta|Adi|Adı|Adl|Dogum|Doğum|Vizit|Kayit|Kayıt|Zmn|Zımn|Zimn|Resmiyeti|Turu|Sgk|Metropol|Poliklinik|Polıklınık)\b.*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

    // 1) Müracaat No (prefer barcode detector result)
    if (!result.barcode) {
      const mNo =
        fullText.match(/M[uüÜıiI]racaat\s*(?:No|N0)?\s*[:.;]?\s*(\d{4,10})/i) ||
        fullText.match(/\b(?:No|N0)\s*[:.;]\s*(\d{5,9})\b/i);
      if (mNo) result.barcode = mNo[1];
    }

    // 2) Hasta Adı (handles trailing "No", "Muracaat", etc. from 2-column OCR)
    const mPatient = fullText.match(/Hasta\s*Ad[ıiİI1l]\s*[:.;]?\s*([^\n]+)/i);
    if (mPatient) {
      let name = mPatient[1]
        .replace(/\b(M[uüÜıiI]rac\w*|S[ıiİI]ra\s*No|S[ıiİI]ra|No|N0)\b.*$/i, '')
        .replace(/[^A-Za-zÇĞİÖŞÜçğıöşü\s.-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      // Remove any lone 1-2 char trailing artifact like "No", "N", "i"
      name = name.replace(/\s+\b(No|N0|M|S)\b$/i, '').trim();
      if (name.length >= 3) result.patient = name;
    }

    // 3) Vizit Tarihi -> YYYY-MM-DD (robust fallback to most common non-birth date)
    const mDate =
      fullText.match(/V[ıiİI1]z[ıiİI1]t\s*Tar[ıiİI1]h[ıiİI1]?\s*[:.;]?\s*(\d{2})[./-](\d{2})[./-](\d{4})/i) ||
      fullText.match(/Kay[ıiİI1]t\s*Z[ıiİI]?mn\s*[:.;]?\s*(\d{2})[./-](\d{2})[./-](\d{4})/i);
    if (mDate) {
      const [, dd, mm, yyyy] = mDate;
      if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
        result.date = `${yyyy}-${mm}-${dd}`;
      }
    } else {
      // Collect all DD.MM.YYYY dates excluding the Doğum Tarihi line
      const birthLine = lines.find((l) => /Do[ğgG]um/i.test(l)) || '';
      const birthMatch = birthLine.match(/(\d{2})[./-](\d{2})[./-](\d{4})/);
      const birthKey = birthMatch ? `${birthMatch[1]}.${birthMatch[2]}.${birthMatch[3]}` : '';
      const counts = {};
      for (const l of lines) {
        if (/Do[ğgG]um/i.test(l)) continue;
        const matches = l.matchAll(/(\d{2})[./-](\d{2})[./-](\d{4})/g);
        for (const m of matches) {
          const [, dd, mm, yyyy] = m;
          const key = `${dd}.${mm}.${yyyy}`;
          if (key === birthKey) continue;
          if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31 && Number(yyyy) >= 2020) {
            counts[key] = (counts[key] || 0) + 1;
          }
        }
      }
      const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (best) {
        const [dd, mm, yyyy] = best[0].split('.');
        result.date = `${yyyy}-${mm}-${dd}`;
      }
    }

    // 4) Split 2-column clinic + doctor lines (e.g. "METROPOL SEVGİ GÖKAY" / "POLİKLİNİK 6 14.04.2026...")
    let clinicPrefix = '';
    let clinicMain = '';

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];

      // Check line containing METROPOL / EK BİNA / MERKEZ
      const mPrefix = line.match(/\b(METROPOL|EK\s*B[İI]NA|MERKEZ)\b\s*(.*)$/i);
      if (mPrefix) {
        clinicPrefix = mPrefix[1].toUpperCase();
        const rest = cleanPersonName(mPrefix[2]);
        const restWords = rest.split(' ').filter((w) => w.length >= 2);
        if (!result.doctor && restWords.length >= 2 && restWords.length <= 4) {
          result.doctor = rest;
        }
      }

      // Check line containing POLİKLİNİK
      const mPoly = line.match(/(POL[İI1]KL[İI1]N[İI1]K\s*\d*)/i);
      if (mPoly) {
        clinicMain = mPoly[1].replace(/\s+/g, ' ').trim();
      }
    }

    result.clinic = [clinicPrefix, clinicMain].filter(Boolean).join(' ').trim();

    // 5) Fallback Doctor detection (only if 2-column split didn't already find it)
    if (!result.doctor) {
      const banned = /HASTA|DO[ĞG]UM|V[İI]Z[İI]T|KAY[Iİ1]T|Z[Iİ1]?MN|ZAM|POL[İI1]KL|METROPOL|MERS[İI1]N|S[İI1]GORTA|KAPSAM|SOSYAL|A[ĞG][Iİ1]Z|HASTAN|M[UÜ]RAC|RESM[İI1]Y|TURU|GSS|SIRA|D[İI1][ŞS]\s*SA[ĞG]L|D[İI1][ĞG]ER|SGK|EK\s*B[İI1]NA|BLOK|TAR[İI1]H/i;
      const doctorCandidates = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (banned.test(lines[i])) continue;
        const cleaned = lines[i]
          .replace(/[^A-Za-zÇĞİÖŞÜçğıöşü\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const words = cleaned.split(' ').filter((w) => w.length >= 3);
        // Require clean 2-3 word Turkish uppercase name (e.g. "SEVGİ GÖKAY")
        const upperChars = (cleaned.match(/[A-ZÇĞİÖŞÜ]/g) || []).length;
        const totalChars = (cleaned.match(/[A-Za-zÇĞİÖŞÜçğıöşü]/g) || []).length;
        if (words.length >= 2 && words.length <= 3 && totalChars > 0 && upperChars / totalChars >= 0.7) {
          if (!result.patient || normalizeText(cleaned) !== normalizeText(result.patient)) {
            const context = lines.slice(Math.max(0, i - 3), Math.min(lines.length, i + 2)).join(' ');
            const score = /S\.?\s*Turu|SGK|Resmiyeti|POL[İI1]KL|METROPOL|\d{2}[./-]\d{2}[./-]\d{4}\s+\d{2}:\d{2}/i.test(context) ? 2 : 1;
            doctorCandidates.push({ name: cleaned, score });
          }
        }
      }
      if (doctorCandidates.length > 0) {
        doctorCandidates.sort((a, b) => b.score - a.score);
        result.doctor = doctorCandidates[0].name;
      }
    }

    return result;
  }

  async function readHospitalLabelPhoto(file) {
    if (!file) return;
    setOcrProgress('Fotoğraf hazırlanıyor...', 8);

    let detectedBarcode = '';
    try {
      // 1) Try fast native barcode read first
      const detector = ensureBarcodeDetector();
      if (detector) {
        try {
          const bmp = await createImageBitmap(file);
          const codes = await detector.detect(bmp);
          if (bmp.close) bmp.close();
          if (codes && codes.length > 0 && codes[0].rawValue) {
            detectedBarcode = String(codes[0].rawValue).trim();
          }
        } catch {
          // Continue with OCR even if barcode isn't detected
        }
      }

      // 2) Preprocess image for OCR
      const canvas = await prepareImageForOcr(file);
      setOcrProgress('Yazı tanıma aracı yükleniyor...', 20);

      const Tesseract = await loadTesseract();
      setOcrProgress('Etiket yazıları okunuyor...', 32);

      const { data } = await Tesseract.recognize(canvas, 'tur', {
        logger: (m) => {
          if (m.status === 'recognizing text' && typeof m.progress === 'number') {
            setOcrProgress('Etiket yazıları okunuyor...', 32 + m.progress * 65);
          } else if (m.status && m.status.includes('loading language')) {
            setOcrProgress('Türkçe dil dosyası indiriliyor...', 25);
          }
        }
      });

      const parsed = parseHospitalLabelText(data && data.text ? data.text : '', detectedBarcode);
      const filled = [];

      if (parsed.barcode) {
        barcodeInput.value = parsed.barcode;
        checkDuplicateBarcode(parsed.barcode);
        filled.push('Müracaat No');
      }
      if (parsed.patient) {
        patientInput.value = parsed.patient;
        filled.push('Hasta');
      }
      if (parsed.doctor) {
        doctorInput.value = parsed.doctor;
        filled.push('Doktor');
      }
      if (parsed.clinic) {
        noteInput.value = parsed.clinic;
        filled.push('Poliklinik');
      }
      if (parsed.date) {
        dateInput.value = parsed.date;
        filled.push('Tarih');
      }

      if (navigator.vibrate) {
        try { navigator.vibrate(100); } catch {}
      }

      if (filled.length > 0) {
        showToast(`Okundu: ${filled.join(', ')}. Kontrol edip kaydet.`);
      } else {
        showToast('Etiketten bilgi okunamadı. Daha net ve düz fotoğraf çek.');
      }
    } catch {
      if (detectedBarcode) {
        barcodeInput.value = detectedBarcode;
        checkDuplicateBarcode(detectedBarcode);
        showToast(`Barkod okundu (${detectedBarcode}). Yazı okuma için internet gerekir.`);
      } else {
        showToast('Etiket okunamadı. İnternet bağlantını kontrol edip tekrar dene.');
      }
    } finally {
      setTimeout(hideOcrProgress, 500);
    }
  }

  // --- Event Listeners ---
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('.branch-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedBranch = btn.dataset.branch;
      selectedSubtype = CATEGORIES[selectedBranch][0];
      renderBranchAndSubtypes();
    });
  });

  barcodeInput.addEventListener('input', () => {
    checkDuplicateBarcode(barcodeInput.value);
  });

  jobForm.addEventListener('submit', (e) => {
    e.preventDefault();
    checkMonthlyRollover();

    const barcode = barcodeInput.value.trim();
    const doctor = doctorInput.value.trim();
    const patient = patientInput.value.trim();
    const note = noteInput.value.trim();
    const date = dateInput.value || getTodayISO();

    const job = {
      id: createId(),
      barcode,
      branch: selectedBranch,
      subtype: selectedSubtype,
      doctor,
      patient,
      note,
      date,
      createdAt: new Date().toISOString()
    };

    state.jobs.push(job);
    saveState();

    // Reset form fields for rapid entry (keep date & branch/subtype convenient)
    barcodeInput.value = '';
    doctorInput.value = '';
    patientInput.value = '';
    noteInput.value = '';
    barcodeDupHint.classList.add('hidden');

    renderAll();
    showToast(`Kaydedildi: ${job.branch} - ${job.subtype} (+${formatWeight(getJobWeight(job))})`);
  });

  searchInput.addEventListener('input', renderJobsList);

  document.querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      renderJobsList();
    });
  });

  jobsList.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'edit') {
      openEditModal(id);
    } else if (btn.dataset.action === 'delete') {
      if (!confirm('Bu iş kaydı silinsin mi?')) return;
      state.jobs = state.jobs.filter((j) => j.id !== id);
      saveState();
      renderAll();
      showToast('Kayıt silindi.');
    }
  });

  editBranchSelect.addEventListener('change', () => {
    fillEditSubtypes(editBranchSelect.value, '');
  });

  editForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = editIdInput.value;
    const idx = state.jobs.findIndex((j) => j.id === id);
    if (idx === -1) return;

    state.jobs[idx] = {
      ...state.jobs[idx],
      barcode: editBarcodeInput.value.trim(),
      branch: editBranchSelect.value,
      subtype: editSubtypeSelect.value,
      doctor: editDoctorInput.value.trim(),
      patient: editPatientInput.value.trim(),
      date: editDateInput.value || getTodayISO(),
      note: editNoteInput.value.trim()
    };

    saveState();
    closeEditModal();
    renderAll();
    showToast('Kayıt güncellendi.');
  });

  closeEditBtn.addEventListener('click', closeEditModal);
  cancelEditBtn.addEventListener('click', closeEditModal);
  editModal.addEventListener('click', (e) => {
    if (e.target === editModal) closeEditModal();
  });

  closeArchiveDetailBtn.addEventListener('click', () => {
    archiveDetailModal.classList.add('hidden');
  });
  archiveDetailModal.addEventListener('click', (e) => {
    if (e.target === archiveDetailModal) archiveDetailModal.classList.add('hidden');
  });

  // Scanner events
  openScannerBtn.addEventListener('click', openScanner);
  closeScannerBtn.addEventListener('click', closeScanner);
  cancelScannerBtn.addEventListener('click', closeScanner);
  scannerModal.addEventListener('click', (e) => {
    if (e.target === scannerModal) closeScanner();
  });

  torchBtn.addEventListener('click', async () => {
    if (!scannerStream) return;
    const track = scannerStream.getVideoTracks()[0];
    if (!track) return;
    try {
      torchEnabled = !torchEnabled;
      await track.applyConstraints({ advanced: [{ torch: torchEnabled }] });
      torchBtn.textContent = torchEnabled ? 'Feneri Kapat' : 'Fener';
    } catch {
      showToast('Bu cihazda fener açılamadı.');
    }
  });

  scanPhotoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    scanFromPhotoFile(file);
    e.target.value = '';
  });

  ocrPhotoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    readHospitalLabelPhoto(file);
    e.target.value = '';
  });

  // Export / Import / Reset
  exportCsvBtn.addEventListener('click', exportCsv);
  exportJsonBtn.addEventListener('click', exportJson);
  importJsonInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    importJson(file);
    e.target.value = '';
  });

  manualResetBtn.addEventListener('click', () => {
    if (state.jobs.length === 0) {
      showToast('Bu ay zaten sıfır kayıt var.');
      return;
    }
    const ok = confirm(
      `${formatMonthLabel(state.activeMonth)} ayındaki ${state.jobs.length} iş arşivlenip sayaçlar sıfırlansın mı?`
    );
    if (!ok) return;

    const existing = Array.isArray(state.archive[state.activeMonth])
      ? state.archive[state.activeMonth]
      : [];
    state.archive[state.activeMonth] = [...existing, ...state.jobs];
    state.jobs = [];
    saveState();
    renderAll();
    showToast('Bu ay arşive alındı ve sayaçlar sıfırlandı.');
  });

  // Check month rollover whenever user returns to app
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (checkMonthlyRollover()) {
        dateInput.value = getTodayISO();
        renderAll();
      }
    }
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installAppBtn.classList.remove('hidden');
  });

  installAppBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      installAppBtn.classList.add('hidden');
      installHintText.textContent = 'Uygulama telefonuna kuruldu!';
    }
    deferredInstallPrompt = null;
  });

  // Platform-aware install hint
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isStandalone) {
    installHintText.textContent = 'Uygulama telefonuna kurulu ve tam ekran çalışıyor.';
  } else if (isIOS) {
    installHintText.innerHTML =
      '<strong>iPhone / iPad (Safari):</strong> Alttaki <strong>Paylaş</strong> simgesine (kare içinden ok) dokun, ardından <strong>"Ana Ekrana Ekle"</strong> seç.';
  }

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // --- Init ---
  dateInput.value = getTodayISO();
  checkMonthlyRollover();
  renderAll();
})();
