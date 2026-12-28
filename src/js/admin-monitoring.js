import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, signOutAndRedirect } from '../lib/auth-guard.js';
import '../lib/analytics.js';

let activeFilter = 'semua';

const el = (id) => document.getElementById(id);

function showToast(msg, variant = 'success') {
  const toast = el('admin-toast');
  const text = el('toast-message');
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

function formatWibTime(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

function formatDuration(startedAt) {
  if (!startedAt) return 'Baru mulai';
  const mins = Math.max(1, Math.floor((Date.now() - new Date(startedAt).getTime()) / 60000));
  if (mins < 60) return `${mins} Menit`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs} Jam ${rem} Menit`;
}

function computeProgressPercent(t) {
  if (t.status === 'Diverifikasi') return 35;
  if (t.sub_status === 'Menunggu Suku Cadang') return 55;
  if (!t.started_at || !t.estimasi_menit) return 68;
  const elapsed = (Date.now() - new Date(t.started_at).getTime()) / 60000;
  const ratio = Math.min(94, Math.max(45, Math.round((elapsed / (elapsed + t.estimasi_menit)) * 100)));
  return ratio;
}

async function loadMonitoring() {
  const grid = el('monitoring-grid');
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [activeRes, doneTodayRes] = await Promise.all([
    supabase
      .from('laporan')
      .select('*, ruangan(nama_ruangan, lantai(nama_lantai, gedung(nama_gedung))), teknisi:users_profile!laporan_teknisi_id_fkey(nama_lengkap)')
      .in('status', ['Diverifikasi', 'Diproses'])
      .order('updated_at', { ascending: false }),
    supabase
      .from('laporan')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'Selesai')
      .gte('completed_at', todayStart.toISOString()),
  ]);

  if (activeRes.error) {
    grid.innerHTML = `<p class="text-error font-body text-body-md">Gagal memuat monitoring: ${escHtml(activeRes.error.message)}</p>`;
    return;
  }

  const list = activeRes.data || [];
  const diprosesList = list.filter((t) => t.status === 'Diproses' && t.sub_status !== 'Menunggu Suku Cadang');
  const diverifikasiList = list.filter((t) => t.status === 'Diverifikasi');
  const partList = list.filter((t) => t.status === 'Diproses' && t.sub_status === 'Menunggu Suku Cadang');

  const uniqueTechCount = new Set(diprosesList.map((t) => t.teknisi_id).filter(Boolean)).size;
  el('stat-diproses').textContent = String(diprosesList.length + partList.length);
  el('stat-teknisi-aktif').textContent = `${uniqueTechCount} Teknisi di Lapangan`;
  el('stat-selesai-hari-ini').textContent = String(doneTodayRes.count || 0);

  el('chip-semua').textContent = `Semua (${list.length})`;
  el('chip-diproses').textContent = `Diproses (${diprosesList.length})`;
  el('chip-diverifikasi').textContent = `Diverifikasi (${diverifikasiList.length})`;
  el('chip-sukucadang').textContent = `Menunggu Suku Cadang (${partList.length})`;

  const filtered = list.filter((t) => {
    if (activeFilter === 'diproses') return t.status === 'Diproses' && t.sub_status !== 'Menunggu Suku Cadang';
    if (activeFilter === 'diverifikasi') return t.status === 'Diverifikasi';
    if (activeFilter === 'sukucadang') return t.status === 'Diproses' && t.sub_status === 'Menunggu Suku Cadang';
    return true;
  });

  if (filtered.length === 0) {
    grid.innerHTML = '<p class="col-span-full font-body text-body-md text-light-on-surface-variant">Tidak ada pekerjaan pada filter ini.</p>';
    return;
  }

  grid.innerHTML = filtered.map((t) => {
    const gedung = t.ruangan?.lantai?.gedung?.nama_gedung || '';
    const ruangan = t.ruangan?.nama_ruangan || '';
    const teknisiName = t.teknisi?.nama_lengkap || 'Belum ditentukan';
    const isDiproses = t.status === 'Diproses';
    const isWaitingPart = t.sub_status === 'Menunggu Suku Cadang';
    const pct = computeProgressPercent(t);

    const badge = t.urgensi === 'Darurat/Bahaya'
      ? '<span class="px-3 py-1 rounded-full bg-error-container text-on-error-container font-label text-label-md whitespace-nowrap">Darurat</span>'
      : isWaitingPart
        ? '<span class="px-3 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md whitespace-nowrap">Menunggu Suku Cadang</span>'
        : isDiproses
          ? '<span class="px-3 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md whitespace-nowrap">Diproses</span>'
          : '<span class="px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-md whitespace-nowrap">Diverifikasi</span>';

    return `
      <article class="monitor-card bg-light-surface border-2 border-light-outline-variant rounded-md p-5 flex flex-col justify-between gap-4">
        <div class="flex flex-col gap-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <span class="font-mono text-mono-md text-light-primary tabular-nums">${escHtml(t.nomor_tiket)}</span>
              <h3 class="font-headline text-title-lg text-light-on-surface">${escHtml(t.judul)}</h3>
              <p class="font-body text-body-md text-light-on-surface-variant">${escHtml(gedung)} · ${escHtml(ruangan)}</p>
            </div>
            ${badge}
          </div>

          <div class="grid grid-cols-2 gap-3 p-3.5 rounded-DEFAULT bg-light-surface-container-low border border-light-outline-variant">
            <div>
              <span class="font-label text-label-sm text-light-on-surface-variant uppercase">Teknisi</span>
              <p class="font-title text-title-md text-light-on-surface">${escHtml(teknisiName)}</p>
            </div>
            <div>
              <span class="font-label text-label-sm text-light-on-surface-variant uppercase">${isDiproses ? 'Durasi Kerja' : 'Jadwal Mulai'}</span>
              <p class="font-mono text-mono-md text-light-on-surface tabular-nums">${isDiproses ? escHtml(formatDuration(t.started_at)) : escHtml(formatWibTime(t.jadwal_mulai))}</p>
            </div>
          </div>

          ${isDiproses ? `
            <div class="rounded-md bg-gradient-to-br from-primary-95 via-light-surface-container-low to-kuning-krem p-4 border-2 border-light-outline-variant flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <p class="font-title text-title-md text-light-on-surface">${isWaitingPart ? 'Menunggu suku cadang' : 'Teknisi sedang bekerja'}</p>
                <span class="font-mono text-label-md text-light-primary tabular-nums shrink-0">${t.estimasi_menit ? `~${t.estimasi_menit} mnt lagi` : 'Aktif'}</span>
              </div>

              <div class="relative pt-4 pb-2">
                <div class="w-full h-2.5 rounded-full bg-light-surface border-2 border-light-outline-variant overflow-hidden">
                  <div class="h-full bg-gradient-to-r from-oranye-tua via-oranye-sedang to-kuning-keemasan rounded-full origin-left" style="width: ${pct}%;"></div>
                </div>
                <div class="absolute -top-0.5 -translate-x-1/2" style="left: ${pct}%;">
                  <div class="tech-active-pulse w-10 h-10 rounded-full bg-oranye-tua text-light-on-surface border-2 border-light-surface shadow-sm flex items-center justify-center">
                    <span class="material-symbols-outlined text-title-lg" aria-hidden="true">engineering</span>
                  </div>
                </div>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-label text-label-md">
                <div class="p-2 rounded-sm bg-success-container text-on-success-container">Dilaporkan</div>
                <div class="p-2 rounded-sm bg-success-container text-on-success-container">Diverifikasi</div>
                <div class="p-2 rounded-sm bg-warning text-on-warning">Diproses</div>
                <div class="p-2 rounded-sm bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant">Selesai</div>
              </div>
              <p class="font-body text-body-md text-light-on-surface-variant">Catatan lapangan: ${escHtml(t.catatan_lapangan || 'Teknisi sedang menangani di lokasi.')}</p>
            </div>
          ` : `
            <div class="flex flex-col gap-2">
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center font-label text-label-md">
                <div class="p-2 rounded-sm bg-success-container text-on-success-container">Dilaporkan</div>
                <div class="p-2 rounded-sm bg-light-primary text-light-on-primary">Diverifikasi</div>
                <div class="p-2 rounded-sm bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant">Diproses</div>
                <div class="p-2 rounded-sm bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant">Selesai</div>
              </div>
              <p class="font-body text-body-md text-light-on-surface-variant">Catatan admin: ${escHtml(t.catatan_admin || 'Menunggu teknisi menuju lokasi.')}</p>
            </div>
          `}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant">
          <span class="font-mono text-mono-md text-light-on-surface-variant tabular-nums">Update: ${escHtml(formatWibTime(t.updated_at))}</span>
          <button type="button" data-id="${t.id}" data-tiket="${escHtml(t.nomor_tiket)}" data-next="${isDiproses ? 'Selesai' : 'Diproses'}"
            class="btn-status-action px-4 py-2 rounded-full ${isDiproses ? 'bg-light-primary text-light-on-primary hover:bg-primary-10' : 'bg-light-surface-container-low border-2 border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'} font-label text-label-md transition-colors">
            ${isDiproses ? 'Konfirmasi Selesai' : 'Tandai Diproses'}
          </button>
        </div>
      </article>
    `;
  }).join('');

  grid.querySelectorAll('.btn-status-action').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const next = btn.dataset.next;
      const tiket = btn.dataset.tiket;

      const { error } = await supabase
        .from('laporan')
        .update({ status: next })
        .eq('id', id);

      if (error) {
        showToast(`Gagal memperbarui ${tiket}: ${error.message}`, 'error');
        return;
      }

      showToast(
        next === 'Selesai'
          ? `Tiket ${tiket} selesai dan tercatat di maintenance_history.`
          : `Tiket ${tiket} ditandai sedang diproses.`
      );
      await loadMonitoring();
    });
  });
}

async function init() {
  const session = await requireRole(['admin_ga']);
  if (!session) return;

  el('btn-logout').addEventListener('click', signOutAndRedirect);
  el('btn-close-toast')?.addEventListener('click', () => el('admin-toast')?.classList.add('hidden'));

  document.querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((c) => {
        c.classList.remove('bg-light-primary', 'text-light-on-primary');
        c.classList.add('bg-light-surface-container-low', 'border-2', 'border-light-outline-variant', 'text-light-on-surface');
      });
      chip.classList.remove('bg-light-surface-container-low', 'border-2', 'border-light-outline-variant', 'text-light-on-surface');
      chip.classList.add('bg-light-primary', 'text-light-on-primary');
      loadMonitoring();
    });
  });

  await loadMonitoring();
}

init();
