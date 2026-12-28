import { supabase } from '../lib/supabase.js';
import {
  nimToEmail,
  getCurrentSessionProfile,
  getHomePathForRole,
} from '../lib/auth-guard.js';
import '../lib/analytics.js';

const feedbackEl = document.getElementById('auth-feedback');
const feedbackTextEl = document.getElementById('auth-feedback-text');
const tabLoginBtn = document.getElementById('tab-login');
const tabRegisterBtn = document.getElementById('tab-register');
const panelLogin = document.getElementById('form-login');
const panelRegister = document.getElementById('form-register');
const loginForm = panelLogin;
const registerForm = panelRegister;
const forgotDialog = document.getElementById('dialog-forgot');
const openForgotBtn = document.getElementById('btn-open-forgot');
const closeForgotBtn = document.getElementById('btn-close-forgot');
const forgotForm = document.getElementById('form-forgot');
const forgotResult = document.getElementById('forgot-result');

function showFeedback(message, variant = 'error') {
  if (!feedbackEl || !feedbackTextEl) return;
  feedbackTextEl.textContent = message;
  feedbackEl.classList.remove(
    'hidden',
    'bg-error-container',
    'border-error',
    'text-on-error-container',
    'bg-success-container',
    'border-success',
    'text-on-success-container'
  );
  if (variant === 'success') {
    feedbackEl.classList.add(
      'flex',
      'bg-success-container',
      'border-success',
      'text-on-success-container'
    );
  } else {
    feedbackEl.classList.add(
      'flex',
      'bg-error-container',
      'border-error',
      'text-on-error-container'
    );
  }
}

function clearFeedback() {
  feedbackEl?.classList.add('hidden');
  feedbackEl?.classList.remove('flex');
}

function switchTab(mode) {
  clearFeedback();
  const isLogin = mode === 'login';

  panelLogin?.classList.toggle('hidden', !isLogin);
  panelLogin?.classList.toggle('flex', isLogin);
  panelRegister?.classList.toggle('hidden', isLogin);
  panelRegister?.classList.toggle('flex', !isLogin);

  tabLoginBtn?.setAttribute('aria-selected', String(isLogin));
  tabRegisterBtn?.setAttribute('aria-selected', String(!isLogin));

  if (isLogin) {
    tabLoginBtn?.classList.add('bg-light-primary', 'text-light-on-primary');
    tabLoginBtn?.classList.remove('bg-light-surface-container-low', 'text-light-on-surface');
    tabRegisterBtn?.classList.remove('bg-light-primary', 'text-light-on-primary');
    tabRegisterBtn?.classList.add('bg-light-surface-container-low', 'text-light-on-surface');
  } else {
    tabRegisterBtn?.classList.add('bg-light-primary', 'text-light-on-primary');
    tabRegisterBtn?.classList.remove('bg-light-surface-container-low', 'text-light-on-surface');
    tabLoginBtn?.classList.remove('bg-light-primary', 'text-light-on-primary');
    tabLoginBtn?.classList.add('bg-light-surface-container-low', 'text-light-on-surface');
  }
}

tabLoginBtn?.addEventListener('click', () => switchTab('login'));
tabRegisterBtn?.addEventListener('click', () => switchTab('register'));

openForgotBtn?.addEventListener('click', () => {
  forgotResult?.classList.add('hidden');
  forgotDialog?.showModal();
});

closeForgotBtn?.addEventListener('click', () => {
  forgotDialog?.close();
});

// Redirect otomatis jika sudah memiliki sesi aktif
getCurrentSessionProfile().then((current) => {
  if (current?.profile?.role) {
    window.location.href = getHomePathForRole(current.profile.role);
  }
});

loginForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFeedback();

  const nimNip = document.getElementById('login-nim').value.trim();
  const password = document.getElementById('login-password').value;

  if (!nimNip || !password) {
    showFeedback('NIM / ID Pegawai dan kata sandi wajib diisi.');
    return;
  }

  const submitBtn = loginForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: nimToEmail(nimNip),
      password,
    });

    if (error || !data?.user) {
      showFeedback('NIM / ID Pegawai atau kata sandi tidak sesuai.');
      return;
    }

    const { data: profile, error: profError } = await supabase
      .from('users_profile')
      .select('role')
      .eq('id', data.user.id)
      .single();

    if (profError || !profile) {
      showFeedback('Profil akun tidak ditemukan. Hubungi Admin GA.');
      return;
    }

    window.location.href = getHomePathForRole(profile.role);
  } finally {
    submitBtn.disabled = false;
  }
});

registerForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFeedback();

  const nimNip = document.getElementById('reg-nim').value.trim();
  const namaLengkap = document.getElementById('reg-nama').value.trim();
  const noTelepon = document.getElementById('reg-telepon').value.trim();
  const password = document.getElementById('reg-password').value;

  if (!nimNip || !namaLengkap || !noTelepon || password.length < 6) {
    showFeedback('Lengkapi seluruh data dan gunakan kata sandi minimal 6 karakter.');
    return;
  }

  const submitBtn = registerForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;

  try {
    const { data, error } = await supabase.auth.signUp({
      email: nimToEmail(nimNip),
      password,
    });

    if (error) {
      showFeedback(
        error.message.includes('already registered')
          ? 'NIM / ID Pegawai sudah terdaftar. Silakan masuk.'
          : `Gagal mendaftar: ${error.message}`
      );
      return;
    }

    if (!data?.user) {
      showFeedback('Registrasi gagal membuat akun.');
      return;
    }

    if (!data.session) {
      showFeedback(
        'Akun dibuat, namun konfirmasi email masih aktif di Supabase. Nonaktifkan "Confirm email" pada Auth → Providers → Email agar bisa langsung masuk.',
        'error'
      );
      return;
    }

    const { error: profileError } = await supabase.from('users_profile').insert({
      id: data.user.id,
      nim_nip: nimNip,
      nama_lengkap: namaLengkap,
      no_telepon: noTelepon,
      role: 'pelapor',
    });

    if (profileError) {
      showFeedback(`Gagal menyimpan profil: ${profileError.message}`);
      return;
    }

    showFeedback('Registrasi berhasil! Mengarahkan ke Portal Pelapor...', 'success');
    window.location.href = getHomePathForRole('pelapor');
  } finally {
    submitBtn.disabled = false;
  }
});

forgotForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!forgotResult) return;

  const nimNip = document.getElementById('forgot-nim').value.trim();
  const noTelepon = document.getElementById('forgot-telepon').value.trim();

  const { data: matched, error } = await supabase.rpc('verify_nim_phone', {
    p_nim_nip: nimNip,
    p_no_telepon: noTelepon,
  });

  forgotResult.classList.remove('hidden', 'bg-success-container', 'text-on-success-container', 'bg-warning-container', 'text-on-warning-container');

  if (error) {
    forgotResult.classList.add('bg-warning-container', 'text-on-warning-container');
    forgotResult.textContent = `Gagal memeriksa identitas: ${error.message}`;
    return;
  }

  if (matched) {
    forgotResult.classList.add('bg-success-container', 'text-on-success-container');
    forgotResult.textContent =
      'Identitas NIM & No. Telepon terverifikasi. Silakan hubungi Admin Sarpras (GA) untuk reset kata sandi akun Anda.';
  } else {
    forgotResult.classList.add('bg-warning-container', 'text-on-warning-container');
    forgotResult.textContent =
      'NIM / No. Telepon belum terdaftar. Anda diarahkan ke tab Registrasi Mahasiswa.';
    setTimeout(() => {
      forgotDialog?.close();
      switchTab('register');
      const regNim = document.getElementById('reg-nim');
      if (regNim) regNim.value = nimNip;
    }, 1500);
  }
});
