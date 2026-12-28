import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, applyComfortMode, signOutAndRedirect } from '../lib/auth-guard.js';
import { compressImage } from './image-compress.js';
import '../lib/analytics.js';

const URGENCY_RANK = {
  'Darurat/Bahaya': 1,
  'Mengganggu Aktivitas': 2,
  'Normal': 3,
};

let currentUser = null;
let currentProfile = null;
let activeFilter = 'aktif';

const el = (id) => document.getElementById(id);

function showToast(msg, variant = 'success') {
  const toast = el('teknisi-toast');
  const text = el('teknisi-toast-text');
  if (!toast || !text) return;
  text.textContent = msg;
  toast.classList.remove(
    'hidden',
    'bg-success-container',
    'border-success',
    'text-on-success-container',
    'bg-error-container',
    'border-error',
    'text-on-error-container'
  );
  if (variant === 'error') {
    toast.classList.add('flex', 'bg-error-container', 'border-error', 'text-on-error-container');
  } else {
    toast.classList.add('flex', 'bg-success-container', 'border-success', 'text-on-success-container');
  }
}

async function uploadAfterPhoto(blob) {
  const filePath = `${currentUser.id}/after-${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from('laporan-fotos')
    .upload(filePath, blob, { contentType: 'image/jpeg', upsert: false });

  if (error) throw new Error(`Gagal unggah foto After: ${error.message}`);
  const { data } = supabase.storage.from('laporan-fotos').getPublicUrl(filePath);
  return data.publicUrl;
}

async function loadTasks() {
  const container = el('teknisi-tasks-list');
  const { data, error } = await supabase
    .from('laporan')
    .select('*, ruangan(nama_ruangan, lantai(nama_lantai, gedung(nama_gedung))), pengadaan_sukucadang(*), ulasan(rating, komentar, created_at)')
    .eq('teknisi_id', currentUser.id)
    .order('created_at', { ascending: false });

  if (error) {
    container.innerHTML = `<p class="text-error font-body text-body-md">Gagal memuat tugas: ${escHtml(error.message)}</p>`;
    return;
  }

  const all = data || [];
  const activeCount = all.filter((t) => ['Diverifikasi', 'Diproses'].includes(t.status)).length;
  const partCount = all.filter((t) => t.status === 'Diproses' && t.sub_status === 'Menunggu Suku Cadang').length;
  const doneCount = all.filter((t) => t.status === 'Selesai').length;

  el('stat-aktif').textContent = String(activeCount);
  el('stat-sukucadang').textContent = String(partCount);
  el('stat-selesai').textContent = String(doneCount);

  const filtered = all
    .filter((t) => {
      if (activeFilter === 'aktif') return ['Diverifikasi', 'Diproses'].includes(t.status);
      if (activeFilter === 'selesai') return t.status === 'Selesai';
      return true;
    })
    .sort((a, b) => (URGENCY_RANK[a.urgensi] || 9) - (URGENCY_RANK[b.urgensi] || 9));

  if (filtered.length === 0) {
    container.innerHTML = '<p class="font-body text-body-md text-light-on-surface-variant">Tidak ada tugas pada filter ini.</p>';
    return;
  }

  container.innerHTML = filtered.map((t) => {
    const gedung = t.ruangan?.lantai?.gedung?.nama_gedung || '';
    const ruangan = t.ruangan?.nama_ruangan || '';
    const urgensiClass =
      t.urgensi === 'Darurat/Bahaya'
        ? 'bg-error-container text-on-error-container'
        : t.urgensi === 'Mengganggu Aktivitas'
          ? 'bg-warning-container text-on-warning-container'
          : 'bg-light-surface-container text-light-on-surface';

    const partsHtml = (t.pengadaan_sukucadang || []).length > 0
      ? `<div class="p-3 rounded-sm bg-warning-container text-on-warning-container font-body text-body-md">
           <strong>Pengajuan Suku Cadang:</strong>
           ${t.pengadaan_sukucadang.map((p) => `${escHtml(p.nama_barang)} (x${p.jumlah} · ${escHtml(p.status_pengadaan)})`).join(', ')}
         </div>`
      : '';

    const reviewObj = Array.isArray(t.ulasan) ? t.ulasan[0] : t.ulasan;
    const reviewHtml = t.status === 'Selesai'
      ? `<div class="p-3 rounded-sm bg-success-container border border-success text-on-success-container font-body text-body-md">
           ${reviewObj
             ? `<strong>Ulasan Pelapor:</strong> ${'★'.repeat(reviewObj.rating)}${'☆'.repeat(5 - reviewObj.rating)} (${reviewObj.rating}/5)${reviewObj.komentar ? ` — "${escHtml(reviewObj.komentar)}"` : ''}`
             : '<span>Ulasan Pelapor: Belum ada ulasan.</span>'}
         </div>`
      : '';

    return `
      <article class="bg-light-surface border-2 border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span class="font-mono text-mono-md text-light-primary tabular-nums">${escHtml(t.nomor_tiket)}</span>
            <h3 class="font-headline text-title-lg text-light-on-surface">${escHtml(t.judul)}</h3>
            <p class="font-body text-body-md text-light-on-surface-variant">${escHtml(gedung)} · ${escHtml(ruangan)} · ${escHtml(t.kategori)}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <span class="px-3 py-1 rounded-full ${urgensiClass} font-label text-label-md">${escHtml(t.urgensi)}</span>
            <span class="px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-md">
              ${escHtml(t.sub_status || t.status)}
            </span>
          </div>
        </div>

        <p class="font-body text-body-md text-light-on-surface">${escHtml(t.deskripsi)}</p>
        ${t.catatan_admin ? `<p class="font-body text-body-md text-light-on-surface-variant"><strong>Catatan Admin:</strong> ${escHtml(t.catatan_admin)}</p>` : ''}
        ${t.foto_before_url ? `<img src="${escHtml(t.foto_before_url)}" alt="Foto kerusakan" class="w-56 h-36 object-cover rounded-sm border border-light-outline-variant">` : ''}
        ${partsHtml}
        ${reviewHtml}

        ${t.status !== 'Selesai' ? `
          <form class="form-update-task flex flex-col gap-3 pt-3 border-t border-light-outline-variant" data-id="${t.id}">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div class="flex flex-col gap-1">
                <label class="font-label text-label-md">Status Pengerjaan</label>
                <select name="sub_status" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-body text-body-md">
                  <option value="Sedang Dikerjakan" ${t.sub_status !== 'Menunggu Suku Cadang' ? 'selected' : ''}>Sedang Dikerjakan</option>
                  <option value="Menunggu Suku Cadang" ${t.sub_status === 'Menunggu Suku Cadang' ? 'selected' : ''}>Menunggu Suku Cadang (Stok Kosong)</option>
                </select>
              </div>
              <div class="flex flex-col gap-1">
                <label class="font-label text-label-md">Estimasi Sisa Waktu (Menit)</label>
                <input name="estimasi_menit" type="number" min="1" value="${escHtml(t.estimasi_menit || 30)}" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-mono-md">
              </div>
            </div>

            <div class="flex flex-col gap-1">
              <label class="font-label text-label-md">Catatan Lapangan</label>
              <input name="catatan_lapangan" type="text" value="${escHtml(t.catatan_lapangan || '')}" placeholder="Contoh: Pengisian ulang freon R32 / Menunggu seal karet" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-body text-body-md">
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-sm bg-light-surface-container-low border border-light-outline-variant">
              <input name="nama_barang" type="text" placeholder="Ajukan suku cadang (jika stok kosong)" class="sm:col-span-2 rounded-sm border border-light-outline-variant bg-light-surface px-3 py-2 font-body text-body-md">
              <input name="jumlah_barang" type="number" min="1" value="1" class="rounded-sm border border-light-outline-variant bg-light-surface px-3 py-2 font-mono text-mono-md">
            </div>

            <div class="flex flex-col gap-1">
              <label class="font-label text-label-md">Foto Sesudah Perbaikan (After)</label>
              <input name="foto_after" type="file" accept="image/*" class="font-body text-body-md">
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button type="submit" data-action="progress" class="px-4 py-2 rounded-full bg-light-surface-container-low border-2 border-light-outline-variant font-label text-label-md hover:bg-light-surface-container">
                Simpan Progres Lapangan
              </button>
              <button type="submit" data-action="done" class="px-5 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-primary-10">
                Selesaikan Pekerjaan
              </button>
            </div>
          </form>
        ` : ''}
      </article>
    `;
  }).join('');

  container.querySelectorAll('.form-update-task').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const action = e.submitter?.dataset.action || 'progress';
      const laporanId = Number(form.dataset.id);
      const subStatus = form.sub_status.value;
      const estimasi = Number(form.estimasi_menit.value) || null;
      const catatan = form.catatan_lapangan.value.trim();
      const namaBarang = form.nama_barang.value.trim();
      const jumlahBarang = Number(form.jumlah_barang.value) || 1;
      const fotoFile = form.foto_after.files?.[0];

      try {
        let fotoAfterUrl = undefined;
        if (fotoFile) {
          const blob = await compressImage(fotoFile);
          fotoAfterUrl = await uploadAfterPhoto(blob);
        }

        const payload = {
          status: action === 'done' ? 'Selesai' : 'Diproses',
          sub_status: action === 'done' ? 'Sedang Dikerjakan' : subStatus,
          estimasi_menit: estimasi,
          catatan_lapangan: catatan || null,
        };
        if (fotoAfterUrl) {
          payload.foto_after_url = fotoAfterUrl;
        }

        const { error: updErr } = await supabase
          .from('laporan')
          .update(payload)
          .eq('id', laporanId);

        if (updErr) {
          showToast(`Gagal memperbarui tugas: ${updErr.message}`, 'error');
          return;
        }

        if (namaBarang) {
          const { error: partErr } = await supabase.from('pengadaan_sukucadang').insert({
            laporan_id: laporanId,
            nama_barang: namaBarang,
            jumlah: jumlahBarang,
          });
          if (partErr) {
            showToast(`Tugas tersimpan, namun gagal catat suku cadang: ${partErr.message}`, 'error');
            await loadTasks();
            return;
          }
        }

        showToast(
          action === 'done'
            ? 'Pekerjaan selesai dan otomatis tercatat ke maintenance_history.'
            : 'Progres lapangan berhasil diperbarui.'
        );
        await loadTasks();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

async function init() {
  const session = await requireRole(['teknisi', 'admin_ga']);
  if (!session) return;
  currentUser = session.user;
  currentProfile = session.profile;

  el('user-info').textContent = `${currentProfile.nama_lengkap} · ${currentProfile.spesialisasi || 'Teknisi Lapangan'}`;

  el('btn-comfort').addEventListener('click', () => {
    applyComfortMode(!document.body.classList.contains('comfort-mode'));
  });
  el('btn-logout').addEventListener('click', signOutAndRedirect);
  el('btn-close-toast')?.addEventListener('click', () => el('teknisi-toast')?.classList.add('hidden'));

  document.querySelectorAll('.filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.remove('bg-light-primary', 'text-light-on-primary');
        c.classList.add('bg-light-surface-container-low', 'border-2', 'border-light-outline-variant', 'text-light-on-surface');
      });
      btn.classList.remove('bg-light-surface-container-low', 'border-2', 'border-light-outline-variant', 'text-light-on-surface');
      btn.classList.add('bg-light-primary', 'text-light-on-primary');
      loadTasks();
    });
  });

  await loadTasks();
}

init();
