import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, signOutAndRedirect } from '../lib/auth-guard.js';
import '../lib/analytics.js';

let cachedRows = [];
const el = (id) => document.getElementById(id);

async function loadHistory() {
  const tbody = el('rekap-tbody');
  const tglMulai = el('filter-mulai').value;
  const tglAkhir = el('filter-akhir').value;

  let query = supabase
    .from('maintenance_history')
    .select('*, laporan(nomor_tiket, kategori, judul, ulasan(rating, komentar)), ruangan(nama_ruangan, lantai(gedung(nama_gedung))), teknisi:users_profile!maintenance_history_teknisi_id_fkey(nama_lengkap)')
    .order('tanggal_selesai', { ascending: false });

  if (tglMulai) query = query.gte('tanggal_selesai', `${tglMulai}T00:00:00`);
  if (tglAkhir) query = query.lte('tanggal_selesai', `${tglAkhir}T23:59:59`);

  const { data, error } = await query;
  if (error) {
    tbody.innerHTML = `<tr><td colspan="8" class="p-4 text-error">Gagal memuat rekap: ${escHtml(error.message)}</td></tr>`;
    return;
  }

  cachedRows = data || [];
  el('stat-total-rekap').textContent = String(cachedRows.length);

  if (cachedRows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="p-4 text-light-on-surface-variant">Belum ada riwayat pemeliharaan pada rentang tanggal ini.</td></tr>';
    return;
  }

  tbody.innerHTML = cachedRows.map((row) => {
    const tgl = new Date(row.tanggal_selesai).toLocaleDateString('id-ID');
    const lokasi = `${row.ruangan?.lantai?.gedung?.nama_gedung || ''} · ${row.ruangan?.nama_ruangan || ''}`;
    const ulasanRaw = row.laporan?.ulasan;
    const ulasan = Array.isArray(ulasanRaw) ? ulasanRaw[0] : ulasanRaw;
    const ulasanText = ulasan
      ? `${'★'.repeat(ulasan.rating)} (${ulasan.rating}/5)${ulasan.komentar ? ` — ${escHtml(ulasan.komentar)}` : ''}`
      : '<span class="text-light-on-surface-variant">Belum ada</span>';
    return `
      <tr class="border-t border-light-outline-variant">
        <td class="p-3 font-mono text-mono-md">${escHtml(tgl)}</td>
        <td class="p-3 font-mono text-mono-md text-light-primary">${escHtml(row.laporan?.nomor_tiket || '-')}</td>
        <td class="p-3 font-body text-body-md">${escHtml(lokasi)}</td>
        <td class="p-3 font-body text-body-md">${escHtml(row.laporan?.kategori || '-')} · ${escHtml(row.laporan?.judul || '-')}</td>
        <td class="p-3 font-body text-body-md">${escHtml(row.teknisi?.nama_lengkap || '-')}</td>
        <td class="p-3 font-mono text-mono-md tabular-nums">${escHtml(row.durasi_menit || 0)} mnt</td>
        <td class="p-3 font-body text-body-md">${escHtml(row.suku_cadang_diganti || 'Tidak ada')}</td>
        <td class="p-3 font-body text-body-md">${ulasanText}</td>
      </tr>
    `;
  }).join('');
}

function exportCsv() {
  if (cachedRows.length === 0) return;
  const header = ['Tanggal Selesai', 'Nomor Tiket', 'Lokasi', 'Kategori', 'Keluhan', 'Teknisi', 'Durasi (Menit)', 'Suku Cadang', 'Ulasan Pelapor'];
  const lines = cachedRows.map((r) => {
    const ulasanRaw = r.laporan?.ulasan;
    const ulasan = Array.isArray(ulasanRaw) ? ulasanRaw[0] : ulasanRaw;
    const ulasanStr = ulasan
      ? `${ulasan.rating}/5${ulasan.komentar ? ` - ${ulasan.komentar}` : ''}`
      : 'Belum ada';
    return [
      new Date(r.tanggal_selesai).toISOString(),
      r.laporan?.nomor_tiket || '',
      `${r.ruangan?.lantai?.gedung?.nama_gedung || ''} - ${r.ruangan?.nama_ruangan || ''}`,
      r.laporan?.kategori || '',
      r.laporan?.judul || '',
      r.teknisi?.nama_lengkap || '',
      r.durasi_menit || 0,
      r.suku_cadang_diganti || 'Tidak ada',
      ulasanStr,
    ].map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',');
  });

  const csv = [header.join(','), ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rekap-sarpras-cwe-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function init() {
  const session = await requireRole(['admin_ga']);
  if (!session) return;

  el('btn-logout').addEventListener('click', signOutAndRedirect);
  el('btn-filter').addEventListener('click', loadHistory);
  el('btn-export-csv').addEventListener('click', exportCsv);
  el('btn-print-pdf').addEventListener('click', () => window.print());

  await loadHistory();
}

init();
