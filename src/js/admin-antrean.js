import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, signOutAndRedirect } from '../lib/auth-guard.js';
import '../lib/analytics.js';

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

async function loadQueue() {
  const listEl = el('antrean-list');
  const [ticketsRes, techRes] = await Promise.all([
    supabase
      .from('laporan')
      .select('*, ruangan(nama_ruangan, lantai(nama_lantai, gedung(nama_gedung))), pelapor:users_profile!laporan_pelapor_id_fkey(nama_lengkap, nim_nip), laporan_pendukung(id)')
      .in('status', ['Dilaporkan', 'MintaFoto'])
      .order('created_at', { ascending: true }),
    supabase
      .from('users_profile')
      .select('id, nama_lengkap, spesialisasi')
      .eq('role', 'teknisi')
      .order('nama_lengkap'),
  ]);

  if (ticketsRes.error) {
    listEl.innerHTML = `<p class="text-error font-body text-body-md">Gagal memuat antrean: ${escHtml(ticketsRes.error.message)}</p>`;
    return;
  }

  const tickets = ticketsRes.data || [];
  const technicians = techRes.data || [];
  el('stat-antrean').textContent = String(tickets.length);

  if (tickets.length === 0) {
    listEl.innerHTML = '<p class="font-body text-body-md text-light-on-surface-variant">Semua laporan masuk sudah diverifikasi dan didisposisikan.</p>';
    return;
  }

  const techOptions = technicians.map(
    (tech) => `<option value="${tech.id}">${escHtml(tech.nama_lengkap)} (${escHtml(tech.spesialisasi || 'Umum')})</option>`
  ).join('');

  listEl.innerHTML = tickets.map((t) => {
    const gedung = t.ruangan?.lantai?.gedung?.nama_gedung || '';
    const ruangan = t.ruangan?.nama_ruangan || '';
    const followerCount = (t.laporan_pendukung || []).length;

    return `
      <article class="bg-light-surface border-2 border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <span class="font-mono text-mono-md text-light-primary tabular-nums">${escHtml(t.nomor_tiket)}</span>
            <h3 class="font-headline text-title-lg text-light-on-surface">${escHtml(t.judul)}</h3>
            <p class="font-body text-body-md text-light-on-surface-variant">${escHtml(gedung)} · ${escHtml(ruangan)} · ${escHtml(t.kategori)}</p>
            <p class="font-body text-body-md text-light-on-surface-variant">Pelapor: ${escHtml(t.pelapor?.nama_lengkap || '-')} (${escHtml(t.pelapor?.nim_nip || '-')}) · +${followerCount} Ikut Pantau</p>
          </div>
          <div class="flex gap-2">
            <span class="px-3 py-1 rounded-full bg-warning-container text-on-warning-container font-label text-label-md">${escHtml(t.urgensi)}</span>
            <span class="px-3 py-1 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-md">${escHtml(t.status)}</span>
          </div>
        </div>

        <p class="font-body text-body-md text-light-on-surface">${escHtml(t.deskripsi)}</p>
        ${t.foto_before_url ? `<img src="${escHtml(t.foto_before_url)}" alt="Foto bukti" class="w-56 h-36 object-cover rounded-sm border border-light-outline-variant">` : ''}

        <form class="form-disposisi flex flex-col gap-3 pt-3 border-t border-light-outline-variant" data-id="${t.id}" data-tiket="${escHtml(t.nomor_tiket)}">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="flex flex-col gap-1">
              <label class="font-label text-label-md">Tugaskan Teknisi</label>
              <select name="teknisi_id" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-body text-body-md">
                <option value="">-- Pilih Teknisi --</option>
                ${techOptions}
              </select>
            </div>
            <div class="flex flex-col gap-1">
              <label class="font-label text-label-md">Jadwal Mulai</label>
              <input name="jadwal_mulai" type="datetime-local" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-mono text-mono-md">
            </div>
          </div>

          <input name="catatan_admin" type="text" placeholder="Catatan disposisi / alasan minta foto atau penolakan" class="rounded-sm border-2 border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-body text-body-md">

          <div class="flex flex-wrap gap-2">
            <button type="submit" data-action="verify" class="px-5 py-2 rounded-full bg-light-primary text-light-on-primary font-label text-label-md hover:bg-primary-10">
              Verifikasi &amp; Disposisi
            </button>
            <button type="submit" data-action="photo" class="px-4 py-2 rounded-full bg-warning-container text-on-warning-container font-label text-label-md">
              Minta Foto Tambahan
            </button>
            <button type="submit" data-action="reject" class="px-4 py-2 rounded-full bg-error-container text-on-error-container font-label text-label-md">
              Tolak Laporan
            </button>
          </div>
        </form>
      </article>
    `;
  }).join('');

  listEl.querySelectorAll('.form-disposisi').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const action = e.submitter?.dataset.action;
      const id = Number(form.dataset.id);
      const tiket = form.dataset.tiket;
      const teknisiId = form.teknisi_id.value || null;
      const jadwalMulai = form.jadwal_mulai.value ? new Date(form.jadwal_mulai.value).toISOString() : new Date().toISOString();
      const catatanAdmin = form.catatan_admin.value.trim() || null;

      let payload = { catatan_admin: catatanAdmin };
      if (action === 'verify') {
        if (!teknisiId) {
          showToast('Pilih teknisi terlebih dahulu sebelum disposisi.', 'error');
          return;
        }
        payload = {
          ...payload,
          status: 'Diverifikasi',
          teknisi_id: teknisiId,
          jadwal_mulai: jadwalMulai,
        };
      } else if (action === 'photo') {
        payload = { ...payload, status: 'MintaFoto' };
      } else if (action === 'reject') {
        payload = { ...payload, status: 'Ditolak' };
      }

      const { error } = await supabase.from('laporan').update(payload).eq('id', id);
      if (error) {
        showToast(`Gagal memperbarui ${tiket}: ${error.message}`, 'error');
        return;
      }

      showToast(`Tiket ${tiket} berhasil diperbarui.`);
      await loadQueue();
    });
  });
}

async function init() {
  const session = await requireRole(['admin_ga']);
  if (!session) return;
  el('btn-logout').addEventListener('click', signOutAndRedirect);
  el('btn-close-toast')?.addEventListener('click', () => el('admin-toast')?.classList.add('hidden'));
  await loadQueue();
}

init();
