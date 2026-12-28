import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, applyComfortMode, signOutAndRedirect } from '../lib/auth-guard.js';
import { compressImage } from './image-compress.js';
import '../lib/analytics.js';

const GEJALA_CEPAT = {
  'AC': ['AC tidak dingin', 'AC bocor / menetes', 'AC mati total'],
  'Listrik & Air': ['Stopkontak mati', 'Lampu padam', 'Keran patah / bocor', 'Saluran air mampet'],
  'Proyektor / AV Kelas': ['Proyektor tidak menyala', 'Tampilan buram / kabel HDMI', 'Layar proyektor macet'],
  'Komputer & Lab': ['PC Lab tidak menyala', 'Monitor bermasalah', 'Keyboard / Mouse rusak', 'Jaringan / LAN Lab terputus'],
  'Perabot & Bangunan': ['Kursi patah / kurang', 'Meja miring / longgar', 'Engsel pintu / lemari rusak', 'Keramik lantai retak'],
  'Workshop': ['Mesin tidak menyala', 'Kabel / saklar mesin bermasalah'],
  'Area Luar': ['Lampu taman padam', 'Pompa air mancur mati'],
};

let currentUser = null;
let currentProfile = null;
let masterData = { gedung: [], lantai: [], ruangan: [] };
const fasilitasCache = new Map();
let activeDuplicate = null;
let compressedBlob = null;

const el = (id) => document.getElementById(id);

function showToast(msg, variant = 'success') {
  const toast = el('pelapor-toast');
  const text = el('pelapor-toast-text');
  if (!toast || !text) return;
  text.textContent = msg;
  toast.classList.remove('hidden', 'bg-success-container', 'border-success', 'text-on-success-container', 'bg-error-container', 'border-error', 'text-on-error-container');
  if (variant === 'error') {
    toast.classList.add('flex', 'bg-error-container', 'border-error', 'text-on-error-container');
  } else {
    toast.classList.add('flex', 'bg-success-container', 'border-success', 'text-on-success-container');
  }
}

async function loadMasterData() {
  const [gRes, lRes, rRes] = await Promise.all([
    supabase.from('gedung').select('*').order('id'),
    supabase.from('lantai').select('*').order('urutan'),
    supabase.from('ruangan').select('*').order('nama_ruangan'),
  ]);

  if (gRes.error || lRes.error || rRes.error) {
    const errMsg = gRes.error?.message || lRes.error?.message || rRes.error?.message;
    showToast(`Gagal memuat data lokasi: ${errMsg}`, 'error');
    return;
  }

  masterData.gedung = gRes.data || [];
  masterData.lantai = lRes.data || [];
  masterData.ruangan = rRes.data || [];

  const gedungSel = el('sel-gedung');
  gedungSel.innerHTML = '<option value="">-- Pilih Gedung / Area --</option>' +
    masterData.gedung.map((g) => `<option value="${g.id}">${escHtml(g.nama_gedung)}</option>`).join('');
}

function updateLantaiOptions() {
  const gedungId = Number(el('sel-gedung').value);
  const lantaiSel = el('sel-lantai');
  const filtered = masterData.lantai.filter((l) => l.gedung_id === gedungId);
  lantaiSel.innerHTML = '<option value="">-- Pilih Lantai --</option>' +
    filtered.map((l) => `<option value="${l.id}">${escHtml(l.nama_lantai)}</option>`).join('');
  lantaiSel.disabled = filtered.length === 0;
  updateRuanganOptions();
}

function updateRuanganOptions() {
  const lantaiId = Number(el('sel-lantai').value);
  const ruanganSel = el('sel-ruangan');
  const filtered = masterData.ruangan.filter((r) => r.lantai_id === lantaiId);
  ruanganSel.innerHTML = '<option value="">-- Pilih Ruangan --</option>' +
    filtered.map((r) => `<option value="${r.id}">${escHtml(r.nama_ruangan)}</option>`).join('');
  ruanganSel.disabled = filtered.length === 0;
  updateFasilitasOptions();
}

function formatFasilitasLabel(f) {
  const spec = f.merek_spesifikasi && f.merek_spesifikasi !== '-' ? ` — ${f.merek_spesifikasi}` : '';
  const qty = f.jumlah && f.jumlah > 1 ? ` (${f.jumlah} Unit)` : '';
  return `${f.nama_aset}${spec}${qty}`;
}

async function updateFasilitasOptions() {
  const ruanganId = Number(el('sel-ruangan').value);
  const fasilitasSel = el('sel-fasilitas');

  if (!ruanganId) {
    fasilitasSel.innerHTML = '<option value="">-- Umum / Tidak spesifik unit --</option>';
    fasilitasSel.disabled = true;
    checkActiveDuplicate();
    return;
  }

  let filtered = fasilitasCache.get(ruanganId);
  if (!filtered) {
    fasilitasSel.innerHTML = '<option value="">Memuat daftar aset...</option>';
    fasilitasSel.disabled = true;
    const { data } = await supabase
      .from('fasilitas')
      .select('*')
      .eq('ruangan_id', ruanganId)
      .order('nama_aset');
    filtered = data || [];
    fasilitasCache.set(ruanganId, filtered);
  }

  fasilitasSel.innerHTML = '<option value="">-- Umum / Tidak spesifik unit --</option>' +
    filtered.map((f) => `<option value="${f.id}">${escHtml(formatFasilitasLabel(f))}</option>`).join('');
  fasilitasSel.disabled = false;
  checkActiveDuplicate();
}

function renderGejalaChips() {
  const kategori = el('sel-kategori').value;
  const container = el('gejala-chips');
  const list = GEJALA_CEPAT[kategori] || [];
  container.innerHTML = list.map((g) => `
    <button type="button" class="gejala-chip px-3 py-1.5 rounded-full border-2 border-light-outline-variant bg-light-surface-container-low font-label text-label-md text-light-on-surface hover:bg-light-surface-container transition-colors">
      ${escHtml(g)}
    </button>
  `).join('');

  container.querySelectorAll('.gejala-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      el('inp-judul').value = btn.textContent.trim();
    });
  });
}

async function checkActiveDuplicate() {
  const ruanganId = Number(el('sel-ruangan').value);
  const kategori = el('sel-kategori').value;
  const alertBox = el('duplicate-alert');

  if (!ruanganId || !kategori) {
    activeDuplicate = null;
    alertBox.classList.add('hidden');
    return;
  }

  const { data } = await supabase
    .from('laporan')
    .select('id, nomor_tiket, judul, status, sub_status, created_at')
    .eq('ruangan_id', ruanganId)
    .eq('kategori', kategori)
    .in('status', ['Dilaporkan', 'MintaFoto', 'Diverifikasi', 'Diproses'])
    .limit(1)
    .maybeSingle();

  if (!data) {
    activeDuplicate = null;
    alertBox.classList.add('hidden');
    return;
  }

  activeDuplicate = data;
  el('dup-tiket').textContent = data.nomor_tiket;
  el('dup-judul').textContent = data.judul;
  el('dup-status').textContent = data.sub_status ? `${data.status} · ${data.sub_status}` : data.status;
  alertBox.classList.remove('hidden');
}

async function handleFollowDuplicate() {
  if (!activeDuplicate || !currentUser) return;
  const { error } = await supabase
    .from('laporan_pendukung')
    .insert({ laporan_id: activeDuplicate.id, user_id: currentUser.id });

  if (error && !error.message.includes('duplicate')) {
    showToast(`Gagal ikut pantau: ${error.message}`, 'error');
    return;
  }

  showToast(`Anda sekarang ikut memantau tiket ${activeDuplicate.nomor_tiket}.`);
  await loadMyTickets();
}

async function uploadPhoto(blob, prefix = 'before') {
  const filePath = `${currentUser.id}/${prefix}-${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from('laporan-fotos')
    .upload(filePath, blob, { contentType: 'image/jpeg', upsert: false });

  if (error) throw new Error(`Gagal unggah foto: ${error.message}`);
  const { data } = supabase.storage.from('laporan-fotos').getPublicUrl(filePath);
  return data.publicUrl;
}

function renderStageBar(status, subStatus) {
  const stages = ['Dilaporkan', 'Diverifikasi', 'Diproses', 'Selesai'];
  const currentIdx = stages.indexOf(status === 'MintaFoto' ? 'Dilaporkan' : status);

  return `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-label text-label-md">
      ${stages.map((st, idx) => {
        if (status === 'Ditolak') {
          return `<div class="p-2 rounded-sm bg-error-container text-on-error-container">${st}</div>`;
        }
        if (idx < currentIdx || (status === 'Selesai' && idx === 3)) {
          return `<div class="p-2 rounded-sm bg-success-container text-on-success-container">${st}</div>`;
        }
        if (idx === currentIdx) {
          const cls = st === 'Diproses' ? 'bg-warning text-on-warning' : 'bg-light-primary text-light-on-primary';
          return `<div class="p-2 rounded-sm ${cls}">${st}</div>`;
        }
        return `<div class="p-2 rounded-sm bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant">${st}</div>`;
      }).join('')}
    </div>
    ${subStatus === 'Menunggu Suku Cadang'
      ? '<p class="inline-flex items-center gap-1.5 self-start px-3 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md"><span class="material-symbols-outlined text-title-md">inventory_2</span>Menunggu Suku Cadang (Estimasi 2–3 hari kerja)</p>'
      : ''}
  `;
}

async function loadMyTickets() {
  const listEl = el('my-tickets-list');
  const [ownRes, followRes] = await Promise.all([
    supabase
      .from('laporan')
      .select('*, ruangan(nama_ruangan, lantai(nama_lantai, gedung(nama_gedung))), ulasan(rating, komentar)')
      .eq('pelapor_id', currentUser.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('laporan_pendukung')
      .select('laporan(*, ruangan(nama_ruangan, lantai(nama_lantai, gedung(nama_gedung))), ulasan(rating, komentar))')
      .eq('user_id', currentUser.id),
  ]);

  const map = new Map();
  (ownRes.data || []).forEach((t) => map.set(t.id, { ...t, isFollower: false }));
  (followRes.data || []).forEach((row) => {
    if (row.laporan && !map.has(row.laporan.id)) {
      map.set(row.laporan.id, { ...row.laporan, isFollower: true });
    }
  });

  const tickets = Array.from(map.values()).sort(
    (a, b) => new Date(b.created_at) - new Date(a.created_at)
  );

  if (tickets.length === 0) {
    listEl.innerHTML = '<p class="font-body text-body-md text-light-on-surface-variant">Belum ada laporan kerusakan yang Anda kirim atau pantau.</p>';
    return;
  }

  listEl.innerHTML = tickets.map((t) => {
    const gedungName = t.ruangan?.lantai?.gedung?.nama_gedung || '';
    const ruanganName = t.ruangan?.nama_ruangan || '';
    const hasRating = Array.isArray(t.ulasan) ? t.ulasan.length > 0 : Boolean(t.ulasan);

    return `
      <article class="bg-light-surface border-2 border-light-outline-variant rounded-md p-5 flex flex-col gap-3">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-mono text-mono-md text-light-primary tabular-nums">${escHtml(t.nomor_tiket)}</span>
              ${t.isFollower ? '<span class="px-2.5 py-0.5 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm">Ikut Pantau</span>' : ''}
            </div>
            <h3 class="font-headline text-title-lg text-light-on-surface">${escHtml(t.judul)}</h3>
            <p class="font-body text-body-md text-light-on-surface-variant">${escHtml(gedungName)} · ${escHtml(ruanganName)} · ${escHtml(t.kategori)}</p>
          </div>
          <span class="px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-md">${escHtml(t.status)}</span>
        </div>

        ${renderStageBar(t.status, t.sub_status)}

        ${t.catatan_lapangan ? `<p class="font-body text-body-md text-light-on-surface-variant">Catatan lapangan: ${escHtml(t.catatan_lapangan)}</p>` : ''}
        ${t.catatan_admin ? `<p class="font-body text-body-md text-light-on-surface-variant">Catatan admin: ${escHtml(t.catatan_admin)}</p>` : ''}

        ${(t.foto_before_url || t.foto_after_url) ? `
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            ${t.foto_before_url ? `<div><p class="font-label text-label-sm mb-1">Foto Sebelum</p><img src="${escHtml(t.foto_before_url)}" alt="Foto sebelum perbaikan" class="w-full h-40 object-cover rounded-sm border border-light-outline-variant"></div>` : ''}
            ${t.foto_after_url ? `<div><p class="font-label text-label-sm mb-1">Foto Sesudah</p><img src="${escHtml(t.foto_after_url)}" alt="Foto sesudah perbaikan" class="w-full h-40 object-cover rounded-sm border border-light-outline-variant"></div>` : ''}
          </div>
        ` : ''}

        ${t.status === 'Selesai' && !t.isFollower && !hasRating ? `
          <form class="form-ulasan flex flex-wrap items-center gap-2 pt-3 border-t border-light-outline-variant" data-id="${t.id}">
            <label class="font-label text-label-md">Beri Ulasan:</label>
            <select name="rating" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-label text-label-md">
              <option value="5">5 ★ Sangat Baik</option>
              <option value="4">4 ★ Baik</option>
              <option value="3">3 ★ Cukup</option>
              <option value="2">2 ★ Kurang</option>
              <option value="1">1 ★ Buruk</option>
            </select>
            <input name="komentar" type="text" placeholder="Komentar singkat (opsional)" class="flex-1 min-w-[180px] rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-body text-body-md">
            <button type="submit" class="px-4 py-1.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-md">Kirim Ulasan</button>
          </form>
        ` : ''}
      </article>
    `;
  }).join('');

  listEl.querySelectorAll('.form-ulasan').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const laporanId = Number(form.dataset.id);
      const rating = Number(form.rating.value);
      const komentar = form.komentar.value.trim();

      const { error } = await supabase.from('ulasan').insert({
        laporan_id: laporanId,
        pelapor_id: currentUser.id,
        rating,
        komentar: komentar || null,
      });

      if (error) {
        showToast(`Gagal mengirim ulasan: ${error.message}`, 'error');
        return;
      }
      showToast('Terima kasih atas ulasan Anda.');
      await loadMyTickets();
    });
  });
}

async function init() {
  const session = await requireRole([]);
  if (!session) return;
  currentUser = session.user;
  currentProfile = session.profile;

  el('user-info').textContent = `${currentProfile.nama_lengkap} (${currentProfile.nim_nip})`;

  el('btn-comfort').addEventListener('click', () => {
    const next = !document.body.classList.contains('comfort-mode');
    applyComfortMode(next);
  });

  el('btn-logout').addEventListener('click', signOutAndRedirect);
  el('btn-close-toast')?.addEventListener('click', () => el('pelapor-toast')?.classList.add('hidden'));

  el('sel-gedung').addEventListener('change', updateLantaiOptions);
  el('sel-lantai').addEventListener('change', updateRuanganOptions);
  el('sel-ruangan').addEventListener('change', updateFasilitasOptions);
  el('sel-kategori').addEventListener('change', () => {
    renderGejalaChips();
    checkActiveDuplicate();
  });

  el('btn-ikut-pantau').addEventListener('click', handleFollowDuplicate);

  el('inp-foto').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) {
      compressedBlob = null;
      el('foto-preview-wrap').classList.add('hidden');
      return;
    }
    try {
      compressedBlob = await compressImage(file);
      el('foto-preview').src = URL.createObjectURL(compressedBlob);
      el('foto-preview-wrap').classList.remove('hidden');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el('form-lapor').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ruanganId = Number(el('sel-ruangan').value);
    const fasilitasVal = el('sel-fasilitas').value;
    const fasilitasId = fasilitasVal ? Number(fasilitasVal) : null;
    const kategori = el('sel-kategori').value;
    const urgensi = el('sel-urgensi').value;
    const judul = el('inp-judul').value.trim();
    const deskripsi = el('inp-deskripsi').value.trim();

    if (!ruanganId || !kategori || !judul || !deskripsi) {
      showToast('Lengkapi lokasi ruangan, kategori, judul keluhan, dan deskripsi.', 'error');
      return;
    }

    const submitBtn = el('btn-submit-lapor');
    submitBtn.disabled = true;

    try {
      let fotoUrl = null;
      if (compressedBlob) {
        fotoUrl = await uploadPhoto(compressedBlob, 'before');
      }

      const { data, error } = await supabase.rpc('submit_or_follow_laporan', {
        p_ruangan_id: ruanganId,
        p_fasilitas_id: fasilitasId,
        p_kategori: kategori,
        p_judul: judul,
        p_deskripsi: deskripsi,
        p_urgensi: urgensi,
        p_foto_before_url: fotoUrl,
      });

      if (error) {
        showToast(`Gagal mengirim laporan: ${error.message}`, 'error');
        return;
      }

      if (data?.action === 'followed') {
        showToast(`Laporan serupa sudah aktif (${data.nomor_tiket}). Anda otomatis ikut memantau.`);
      } else {
        showToast(`Laporan berhasil dikirim dengan nomor tiket ${data.nomor_tiket}.`);
      }

      e.target.reset();
      compressedBlob = null;
      el('foto-preview-wrap').classList.add('hidden');
      el('duplicate-alert').classList.add('hidden');
      await loadMyTickets();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      submitBtn.disabled = false;
    }
  });

  await loadMasterData();
  renderGejalaChips();
  await loadMyTickets();
}

init();
