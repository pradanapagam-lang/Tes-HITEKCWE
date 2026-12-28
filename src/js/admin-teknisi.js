import { supabase } from '../lib/supabase.js';
import { escHtml } from '../lib/sanitize.js';
import { requireRole, signOutAndRedirect } from '../lib/auth-guard.js';
import '../lib/analytics.js';

const el = (id) => document.getElementById(id);

async function loadTechniciansAndAssets() {
  const [techRes, activeRes, gedungCount, ruangCount, asetCount] = await Promise.all([
    supabase.from('users_profile').select('*').eq('role', 'teknisi').order('nama_lengkap'),
    supabase.from('laporan').select('teknisi_id').in('status', ['Diverifikasi', 'Diproses']),
    supabase.from('gedung').select('id', { count: 'exact', head: true }),
    supabase.from('ruangan').select('id', { count: 'exact', head: true }),
    supabase.from('fasilitas').select('id', { count: 'exact', head: true }),
  ]);

  el('sum-gedung').textContent = String(gedungCount.count || 0);
  el('sum-ruangan').textContent = String(ruangCount.count || 0);
  el('sum-aset').textContent = String(asetCount.count || 0);

  const loadMap = new Map();
  (activeRes.data || []).forEach((r) => {
    if (r.teknisi_id) loadMap.set(r.teknisi_id, (loadMap.get(r.teknisi_id) || 0) + 1);
  });

  const grid = el('teknisi-grid');
  const techs = techRes.data || [];
  if (techs.length === 0) {
    grid.innerHTML = '<p class="col-span-full font-body text-body-md text-light-on-surface-variant">Belum ada akun dengan role teknisi di tabel users_profile.</p>';
    return;
  }

  grid.innerHTML = techs.map((t) => `
    <article class="bg-light-surface border-2 border-light-outline-variant rounded-md p-5 flex items-center justify-between gap-4">
      <div>
        <span class="font-mono text-mono-md text-light-primary">${escHtml(t.nim_nip)}</span>
        <h3 class="font-headline text-title-lg text-light-on-surface">${escHtml(t.nama_lengkap)}</h3>
        <p class="font-body text-body-md text-light-on-surface-variant">Tim: ${escHtml(t.spesialisasi === 'fisik_sipil' ? 'Fisik / Sipil' : t.spesialisasi === 'utilitas' ? 'Utilitas' : 'Umum')} · ${escHtml(t.no_telepon)}</p>
      </div>
      <div class="text-right">
        <span class="font-label text-label-sm text-light-on-surface-variant uppercase">Tugas Aktif</span>
        <p class="font-headline text-display-lg text-warning tabular-nums">${loadMap.get(t.id) || 0}</p>
      </div>
    </article>
  `).join('');
}

async function init() {
  const session = await requireRole(['admin_ga']);
  if (!session) return;
  el('btn-logout').addEventListener('click', signOutAndRedirect);
  await loadTechniciansAndAssets();
}

init();
