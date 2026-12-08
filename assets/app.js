/* =========================================================
   Aplikasi Keuangan Pondok Pesantren — Frontend SPA
   Kompatibel shared hosting (API via api.php)
   ========================================================= */
'use strict';

/* Penerjemah URL: '/api/transaksi?x=1' -> 'api.php?p=transaksi&x=1'
   '/api/tagihan/ID/bayar' -> 'api.php?p=tagihan&id=ID&act=bayar'
   '/api/laporan/iuran?..' -> 'api.php?p=laporan&sub=iuran&..' */
function apiUrl(u) {
  let path = u.startsWith('/api/') ? u.slice(5) : u;
  const qi = path.indexOf('?');
  const pathname = qi >= 0 ? path.slice(0, qi) : path;
  const qs = qi >= 0 ? path.slice(qi + 1) : '';
  const params = new URLSearchParams(qs);
  const seg = pathname.split('/').filter(Boolean);
  if (!seg.length) return 'api.php';
  params.set('p', seg[0]);
  if (seg[0] === 'laporan' && seg[1]) {
    params.set('sub', seg[1]);
  } else if (seg[0] === 'tagihan' && ['generate', 'hapus'].includes(seg[1])) {
    params.set('act', seg[1]);
  } else if (seg[1]) {
    params.set('id', seg[1]);
    if (seg[2]) params.set('act', seg[2]);
  }
  const tk = tokenSesi();
  if (tk) params.set('auth', tk);   // token ikut di query agar jendela baru & cetak ikut login
  return 'api.php?' + params.toString();
}

/* ---------------- Sesi login ---------------- */
const KUNCI_TOKEN = 'pp_sesi_token';
function tokenSesi() { try { return localStorage.getItem(KUNCI_TOKEN) || ''; } catch (e) { return ''; } }
function simpanToken(t) { try { t ? localStorage.setItem(KUNCI_TOKEN, t) : localStorage.removeItem(KUNCI_TOKEN); } catch (e) {} }
/* URL siap dibuka di jendela baru / unduhan — token disisipkan sebagai query */
function linkAuth(u) {
  const tk = tokenSesi();
  if (!tk) return u;
  return u + (u.includes('?') ? '&' : '?') + 'auth=' + encodeURIComponent(tk);
}

const API = {
  get: (u) => fetch(apiUrl(u)).then(h),
  /* setiap mutasi mereset cache referensi jurnal (JREF) supaya data baru langsung terpakai */
  post: (u, b) => fetch(apiUrl(u), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(h).then(r => { JREF.t = 0; return r; }),
  put: (u, b) => fetch(apiUrl(u), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(h).then(r => { JREF.t = 0; return r; }),
  del: (u) => fetch(apiUrl(u), { method: 'DELETE' }).then(h).then(r => { JREF.t = 0; return r; })
};
async function h(r) {
  const t = await r.json().catch(() => ({}));
  if (!r.ok) {
    /* sesi habis di tengah jalan → kembali ke layar login (kecuali request auth itu sendiri) */
    if (r.status === 401) {
      let p = '';
      try { p = new URL(r.url, location.href).searchParams.get('p') || ''; } catch (e) {}
      if (p !== 'auth' && SESI) { sesiBerakhir(); }
    }
    throw new Error(t.error || ('HTTP ' + r.status));
  }
  return t;
}

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];

const fmt = (n) => 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Sisa untuk DITAMPILKAN — bila tagihan punya jadwal angsur, server mengirim
    tampil_sisa = nominal angsuran bulan berjalan (bukan total sisa). */
const tampilSisa = (t) => {
  const v = t && t.tampil_sisa !== undefined && t.tampil_sisa !== null ? Number(t.tampil_sisa) : NaN;
  return Number.isFinite(v) ? v : (Number(t && t.sisa) || 0);
};
/* Tanggal acuan tahun aktif (dari server: p=tahun) — form & chip memakai tanggal ini
   supaya default tanggal ikut tahun aktif, bukan tanggal browser. */
let TGL_ACUAN = '';
/* jam server (WIB) − jam perangkat (ms) — diisi dari `p=tahun` → `waktu`.
   Semua jam/tanggal di UI memakai jamServer() supaya tidak ikut zona atau jam
   HP/PC yang bisa beda (bahkan salah), dan tanggal ikut berganti saat server
   melewati tengah malam walau tab dibiarkan terbuka. */
let OFFSET_JAM = 0;
function jamServer() { return new Date(Date.now() + OFFSET_JAM); }
let TAHUN_AKTIF = 0;
let TAHUN_DAFTAR = [];
/* tahun yang benar-benar punya file data (server: p=tahun → ada[]) —
   dipakai pilihan tahun informasi keuangan portal wali */
let TAHUN_ADA = [];
/* true = tahun aktif memakai saldo awal carry-over (2027 dst) — kolom saldo awal
   kas khusus di Data Santri dihitung server & input-nya dikunci */
let TAHUN_CARRY = false;
/* urutan pemuatan tahun — hasil GET yang dilancarkan SEBELUM ganti tahun selesai
   tidak boleh menimpa tahun aktif yang baru (balasan telat saat poll berkala) */
let TAHUN_SEQ = 0;
const today = () => {
  if (TGL_ACUAN) return TGL_ACUAN;
  const d = jamServer();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const thisMonth = () => today().slice(0, 7);
/* tahun aktif — dipakai default laporan ("l-tahun") dsb */
const tahunAktif = () => TAHUN_AKTIF || (jamServer().getFullYear());
const BLN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const periodeLabel = (p) => { const [y, m] = String(p).split('-'); return `${BLN[+m - 1]} ${y}`; };
/* Periode berikutnya: '2026-01' → '2026-02', '2026-12' → '2027-01' */
const nextPeriode = (p) => { const [y, m] = String(p).split('-').map(Number); const d = new Date(y, m, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const tglLabel = (d) => { const [y, m, dd] = String(d).split('-'); return `${+dd} ${BLN[+m - 1].slice(0, 3)} ${y}`; };
/* Angka kwitansi: 1.600.000,00 (dua desimal, tanpa simbol Rp) */
const angkaKw = (n) => (Number(n) || 0).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* Jumlah 1 komponen = volume × satuan (harga per satuan) — volume kosong → satuan langsung = jumlah */
const jmlKomp = (nom, vol) => ((Number(vol) || 0) > 0 ? Math.round((Number(vol) || 0) * (Number(nom) || 0)) : (Number(nom) || 0));
/* Teks "30 × Rp 5.000" — '' bila tanpa volume (dipakai sbg tooltip tabel) */
const volTeks = (vol, nom, rf) => {
  const v = Number(vol) || 0;
  if (v <= 0) { return ''; }
  return v + ' × ' + (rf || fmt)(nom);
};
const volTitle = (vol, nom, rf) => { const t = volTeks(vol, nom, rf); return t ? ` title="${esc(t)}"` : '' };
/* Tanggal panjang utk footer kwitansi — "6 November 2026" */
const tglPanjang = (d) => { const [y, m, dd] = String(d || '').split('-'); return `${+dd || ''} ${BLN[+m - 1] || ''} ${y}`.trim(); };
/* Nama pesantren dipecah 2 baris utk kop: "Pondok Pesantren" / "Ash-Shiddiq" */
function namaSplit(nama) {
  const s = String(nama || '').trim();
  const i = s.lastIndexOf(' ');
  if (i <= 0) return ['', s];
  return [s.slice(0, i), s.slice(i + 1)];
}

/* Terbilang nominal utk kwitansi */
const TERBI = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
function terbilang(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n < 12) return TERBI[n];
  if (n < 20) return TERBI[n - 10] + ' belas';
  if (n < 100) { const a = terbilang(Math.floor(n / 10)), b = n % 10; return (a ? a + ' puluh' : '') + (b ? ' ' + terbilang(b) : ''); }
  if (n < 200) return n === 100 ? 'seratus' : 'seratus ' + terbilang(n - 100);
  if (n < 1000) { const a = terbilang(Math.floor(n / 100)), b = n % 100; return (a ? a + ' ratus' : '') + (b ? ' ' + terbilang(b) : ''); }
  if (n < 2000) return n === 1000 ? 'seribu' : 'seribu ' + terbilang(n - 1000);
  const skala = [[1e12, 'triliun'], [1e9, 'miliar'], [1e6, 'juta'], [1e3, 'ribu']];
  for (const [v, s] of skala) {
    if (n >= v) {
      const a = terbilang(Math.floor(n / v)), b = n % v;
      return (a ? a + ' ' + s : '') + (b ? (a ? ' ' : '') + terbilang(b) : '');
    }
  }
  return '';
}
function terbilangRapi(n) {
  const s = terbilang(n).replace(/\s+/g, ' ').trim();
  return (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Nol') + ' rupiah';
}

/* Normalisasi nomor WA: 08xx / 8xx → 628xx */
function normWa(hp) {
  let n = String(hp || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '62' + n.slice(1);
  else if (n.startsWith('8')) n = '62' + n;
  return n;
}

let STATE = { page: 'dashboard', laporan: {}, iuran: {}, santri: { grup: 'umum' }, jurnal: {}, rekap: {}, mutasi: {}, kwitansi: {}, saldoAkun: {}, suratTagihan: {}, kreditur: {}, kaskusKeluar: {}, rekapSaldo: {}, kepulangan: {} };

/* ---------------- Toast & Modal ---------------- */
function toast(msg, type) {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'error' ? ' error' : '');
  el.innerHTML = `<span>${type === 'error' ? '⚠️' : '✅'}</span> ${esc(msg)}`;
  $('#toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, 3200);
}

function openModal(title, bodyHTML, footHTML, width) {
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = bodyHTML + (footHTML ? `<div class="modal-foot">${footHTML}</div>` : '');
  $('#modal').style.maxWidth = (width || 560) + 'px';
  $('#modalBackdrop').hidden = false;
  const f = $('#modalBody input, #modalBody select, #modalBody textarea');
  if (f) setTimeout(() => f.focus(), 60);
}
function closeModal() { $('#modalBackdrop').hidden = true; $('#modalBody').innerHTML = ''; document.body.classList.remove('print-modal'); }

$('#modalClose').onclick = closeModal;
$('#modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

/* ---- Jaga fokus, kursor & teks input pencarian saat render ulang ----
   Tiap render halaman menulis ulang seluruh #content sehingga input pencarian
   dicabut dari DOM: fokus pindah ke body dan huruf yang diketik saat data masih
   dimuat ikut hilang. Alurnya:
     pasangCari  → debounce, set state.q, render berulang bila ada ketikan baru
     cariSebelum → dipanggil TEPAT sebelum innerHTML: baca teks terkini dari DOM
     cariPulih   → setelah render: kembalikan fokus + kursor */
const CARI_STATE = {};      // id → fungsi pengambil objek state terkini (() => STATE.jurnal)
const CARI = { ubah: false };
const CARI_REQ = {};        // id → permintaan render terakhir yang belum diproses
const CARI_BUSY = {};       // id → sedang render

function cariSebelum(id) {
  CARI.ubah = false;
  const el = document.getElementById(id);
  const ambil = CARI_STATE[id];
  if (!el || !ambil) return;
  const f = ambil();
  if (!f) return;
  const v = el.value.trim();
  if (String(f.q || '').trim() !== v) { f.q = v; CARI.ubah = true; }
}
function cariJaga(id) {
  const el = document.getElementById(id);
  if (!el || document.activeElement !== el) return null;
  return { id, el, pos: typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length };
}
function cariPulih(j) {
  if (!j) return;
  const el = document.getElementById(j.id);
  if (!el || el === j.el) return;                                   /* tidak ada render ulang */
  if (document.activeElement && document.activeElement !== document.body) return;   /* user sudah pindah */
  el.focus();
  const p = Math.min(j.pos, el.value.length);
  try { el.setSelectionRange(p, p); } catch (e) {}
}
async function cariJalan(id) {
  CARI_BUSY[id] = true;
  try {
    while (CARI_REQ[id]) {
      const r = CARI_REQ[id]; CARI_REQ[id] = null;
      const f = r.ambil(); if (f) f.q = String(r.nilai || '').trim();
      CARI.ubah = false;
      const j = cariJaga(id);
      try { await r.render(); } finally { cariPulih(j); }
      if (CARI.ubah) {   /* ada ketikan saat data dimuat → render ulang dengan teks terbaru */
        const el = document.getElementById(id);
        CARI_REQ[id] = { ambil: r.ambil, render: r.render, nilai: el ? el.value : r.nilai };
      }
    }
  } finally {
    CARI_BUSY[id] = false;
    if (CARI_REQ[id]) cariJalan(id);
  }
}
/* pasang handler pencarian ber-debounced yang fokusnya tetap setelah render */
function pasangCari(id, ambil, render, jeda) {
  CARI_STATE[id] = ambil;
  const el = document.getElementById(id);
  if (!el) return;
  let tId;
  el.oninput = () => {
    const nilai = el.value;
    clearTimeout(tId);
    tId = setTimeout(() => {
      CARI_REQ[id] = { ambil, render, nilai };
      if (!CARI_BUSY[id]) cariJalan(id);
    }, jeda || 400);
  };
}

/* =========================================================
   SESI LOGIN & PERGANTIAN TAMPILAN (admin / wali / login)
   ========================================================= */
let SESI = null;        // {login, peran, nama, username, santri_id, profil, sandi_default}
let PROFIL_PUB = null;  // profil pesantren utk layar login (tanpa sesi)

function setAuthView(pesanError) {
  SESI = null;
  document.body.classList.remove('mode-wali');
  $('#adminApp').hidden = true;
  $('#waliView').hidden = true;
  $('#authView').hidden = false;
  const pr = PROFIL_PUB || {};
  $('#authNama').textContent = pr.nama_pesantren || 'Pondok Pesantren';
  $('#authSub').textContent = 'Masuk ke aplikasi keuangan — ' + (pr.nama_pesantren || 'Pondok Pesantren');
  const lg = $('#authLogo');
  if (pr.logo) lg.innerHTML = `<img src="${esc(pr.logo)}" alt="logo">`;
  else lg.textContent = (pr.logo_teks || 'PP').slice(0, 3).toUpperCase();
  const e = $('#authErr');
  if (pesanError) { e.textContent = pesanError; e.hidden = false; } else { e.hidden = true; }
  if (!location.hash || location.hash === '#/') history.replaceState(null, '', location.pathname);
}

function setAdminView() {
  document.body.classList.remove('mode-wali');
  $('#authView').hidden = true;
  $('#waliView').hidden = true;
  $('#adminApp').hidden = false;
  $('#userChip').hidden = false;
  const lblPeran = SESI.peran === 'upj' ? 'UPJ' : 'admin';
  $('#userChipNama').textContent = (SESI.nama || SESI.username || 'admin') + ' · ' + lblPeran;
  $('#sandiBanner').hidden = !SESI.sandi_default;
  terapkanMenuPeran();
}

/** peran UPJ = pengguna khusus: Dashboard, Jurnal Kas Keluar, Jurnal Uang Saku /
 *  Tabungan / Tagihan Lain (mutasi) & Rekap Saldo — rute lain ditolak */
function peranUpj() { return !!(SESI && SESI.peran === 'upj'); }
const HALAMAN_UPJ = ['dashboard', 'kaskus-keluar', 'mutasi-us', 'mutasi-tab', 'mutasi-lain', 'rekap-saldo'];
/** nama menu sidebar (juga judul halaman) khusus tampilan UPJ */
const MENU_UPJ = {
  dashboard: ['Dashboard', 'Saldo pengeluaran, tarik tunai & ringkasan kas khusus'],
  'kaskus-keluar': ['Jurnal Kas Keluar', 'Entry kas keluar bebas — akun & sumber dana pilihan sendiri, format persis Jurnal Kas admin tanpa preset & riwayat pencatatan UPJ'],
  'mutasi-us': ['Jurnal Uang Saku', 'Entry kas keluar uang saku + mutasi setoran & pembagian — masuk, keluar & saldo berjalan'],
  'mutasi-tab': ['Jurnal Tabungan', 'Entry kas keluar tabungan + mutasi setoran & penarikan — masuk, keluar & saldo berjalan'],
  'mutasi-lain': ['Jurnal Tagihan Lain', 'Entry kas keluar tagihan lain-lain + mutasi penerimaan & pengembalian — masuk, keluar & saldo berjalan'],
  'rekap-saldo': ['Rekap Saldo', 'Masuk, keluar & saldo ketiga akun kas khusus — sinkron dengan jurnal pengurus (akun admin)']
};

/** Sembunyikan semua menu di luar hak akses UPJ & ganti nama menu (dipanggil setiap ganti tampilan) */
function terapkanMenuPeran() {
  const upj = peranUpj();
  $$('.nav-item').forEach(a => {
    let tampil = true;
    if (upj) tampil = a.dataset.upj === '1';
    else tampil = a.dataset.upjOnly !== '1';       /* Rekap Saldo = khusus UPJ */
    a.style.display = tampil ? '' : 'none';
    /* nama menu: pakai nama UPJ bila sesi UPJ, selain itu nama asli sidebar */
    if (a.dataset.navTeks === undefined) a.dataset.navTeks = teksNav(a);
    const ganti = upj && MENU_UPJ[a.dataset.page];
    setTeksNav(a, ganti ? ganti[0] : a.dataset.navTeks);
  });
  $$('.nav-label').forEach(p => { p.style.display = (upj && p.dataset.upj !== '1') ? 'none' : ''; });
  const btn = $('#btnTambahCepat');
  if (btn) btn.style.display = upj ? 'none' : '';
  const lbl = $('#sidebarSaldoLabel');
  if (lbl) lbl.textContent = upj ? 'Saldo Pengeluaran' : 'Saldo Kas';
}
/** teks label sebuah nav-item (di luar ikon <span class="nav-ico">) */
function teksNav(a) {
  return Array.from(a.childNodes).filter(n => n.nodeType === 3 && n.nodeValue.trim()).map(n => n.nodeValue).join('').trim();
}
function setTeksNav(a, teks) {
  const tn = Array.from(a.childNodes).find(n => n.nodeType === 3 && n.nodeValue.trim());
  if (tn) tn.nodeValue = ' ' + teks + ' ';
}

function setWaliView() {
  document.body.classList.add('mode-wali');
  $('#authView').hidden = true;
  $('#adminApp').hidden = true;
  $('#waliView').hidden = false;
  const pr = SESI.profil || {};
  $('#waliNamaPes').textContent = pr.nama_pesantren || 'Pondok Pesantren';
  const wl = $('#waliLogo');
  if (pr.logo) wl.innerHTML = `<img src="${esc(pr.logo)}" alt="logo">`;
  else wl.textContent = (pr.logo_teks || 'PP').slice(0, 3).toUpperCase();
  $('#waliNamaSantri').textContent = SESI.nama || 'Wali Santri';
}

/* cek token tersimpan ke server — true bila masih sah */
async function muatSesi() {
  let r = null;
  try { r = await fetch(apiUrl('/api/auth')).then(h); } catch (e) {}
  if (!r) { setAuthView('Tidak dapat terhubung ke server. Muat ulang halaman.'); return false; }
  PROFIL_PUB = r.profil || PROFIL_PUB;
  if (!r.login) { setAuthView(); return false; }
  SESI = r;
  await muatTahun();     /* tahun aktif + tanggal acuan (portal wali pun butuh) */
  return true;
}

async function masukAplikasi() {
  if (SESI.peran === 'wali') {
    setWaliView();
    if (!/^#\/wali/.test(location.hash || '')) location.hash = '#/wali';  // memicu hashchange → navigate()
    else navigate();
    return;
  }
  setAdminView();
  await loadHeader();
  if (peranUpj()) {
    /* dashboard UPJ (bukan dashboard admin) — saldo sidebar diisi oleh pageUpjDashboard */
    $('#sidebarSaldo').textContent = '—';
    if (!HALAMAN_UPJ.includes((location.hash.replace('#/', '').split('?')[0]) || '')) location.hash = '#/dashboard';
    else navigate();
    return;
  }
  await refreshSaldo();
  if (/^#\/wali/.test(location.hash || '')) location.hash = '#/dashboard';
  else navigate();
}

async function logout(pesan) {
  try { await fetch(apiUrl('/api/auth?act=logout'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(h); } catch (e) {}
  simpanToken('');
  setAuthView(pesan || 'Anda telah keluar dari aplikasi.');
  $('#authPass').value = '';
}

function sesiBerakhir() {
  if (!SESI) return;
  simpanToken('');
  setAuthView('Sesi berakhir — silakan login kembali.');
  $('#authPass').value = '';
}

$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#authBtn');
  btn.disabled = true; btn.textContent = 'Memeriksa…';
  try {
    const r = await API.post('/api/auth?act=login', {
      username: $('#authUser').value.trim(),
      sandi: $('#authPass').value
    });
    simpanToken(r.token);
    await muatSesi();                 // isi username & penanda sandi bawaan
    if (!SESI) throw new Error('Gagal memuat sesi');
    $('#authPass').value = '';
    await masukAplikasi();
    toast('Selamat datang, ' + (SESI.nama || SESI.username || 'admin'));
  } catch (err) {
    setAuthView(err.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Masuk';
  }
});

$('#btnKeluar').onclick = () => logout();
$('#waliKeluar').onclick = () => logout();
/* dropdown tahun aktif (pojok kanan atas) */
$('#tahunPilih').onchange = (e) => gantiTahun(e.target.value);
/* pilihan tahun informasi keuangan di portal wali — baca saja, tahun aktif global tak berubah */
$('#waliTahun').onchange = (e) => {
  WALI_STATE.tahun = Number(e.target.value) || TAHUN_AKTIF;
  /* buang filter periode/tanggal tahun lama supaya tidak menyaring kosong */
  WALI_STATE.periode = ''; WALI_STATE.status = ''; WALI_STATE.dari = ''; WALI_STATE.sampai = '';
  WALI_RINGKAS = null;
  toast('Menampilkan informasi keuangan tahun ' + WALI_STATE.tahun);
  navigate();
};
$('#sandiBannerBtn').onclick = () => { location.hash = '#/pengaturan'; setTimeout(() => { const f = $('#a-sandi-baru'); if (f) f.focus(); }, 400); };
$('#sandiBannerX').onclick = () => { $('#sandiBanner').hidden = true; };

/* ---------------- Router ---------------- */
const ROUTES = { dashboard: () => (peranUpj() ? pageUpjDashboard() : pageDashboard()), jurnal: () => { if (STATE.jurnal) STATE.jurnal.entryOnly = false; return pageJurnal(); }, 'entry-jurnal': () => { STATE.jurnal = Object.assign({}, STATE.jurnal, { entryOnly: true, dari: '', sampai: '', q: '', jenis_transaksi: 'semua' }); return pageJurnal(); }, iuran: pageIuran, santri: pageSantri, rekap: pageRekap, laporan: pageLaporan, pengaturan: pagePengaturan, kwitansi: pageKwitansi, 'saldo-akun': pageSaldoAkun, 'surat-tagihan': pageSuratTagihan, kepulangan: pageKepulangan, 'mutasi-us': () => pageMutasi('us'), 'mutasi-tab': () => pageMutasi('tab'), 'mutasi-lain': () => pageMutasi('lain'), kreditur: pageKreditur, gaji: pageGaji, 'kaskus-keluar': pageKaskusKeluar, 'rekap-saldo': pageRekapSaldoUpj, 'laporan-cetak': pageLaporanCetak };
const TITLES = {
  dashboard: ['Dashboard', 'Ringkasan keuangan pesantren'],
  jurnal: ['Jurnal Kas', 'Riwayat kas masuk (BKM) & kas keluar (BKK) — filter, edit & hapus — pencatatan kas baru lewat menu Entry Jurnal'],
  'entry-jurnal': ['Entry Jurnal', 'Form entry kas masuk (BKM) & kas keluar (BKK) tanpa riwayat — cetak kwitansi terakhir & WA otomatis'],
  iuran: ['Iuran Santri', 'Tagihan, pembayaran & tunggakan — halaman tanpa menu: lewat Generate (Jurnal Kas) atau Lihat Tunggakan (Dashboard)'],
  santri: ['Data Santri', 'Kolom tagihan SPP, Infaq, Laundry & lainnya'],
  rekap: ['Rekap Pembayaran', 'Per santri — hijau = sudah dibayar, merah = tagihan belum bayar (muncul di Jurnal Kas)'],
  laporan: ['Laporan Keuangan', 'Rekap & cetak laporan periode'],
  'laporan-cetak': ['Cetak Laporan', 'Sebelas jenis laporan keuangan siap cetak — F4, mayoritas landscape (slip & kwitansi 3/halaman potrait), berkop & tanda tangan'],
  'saldo-akun': ['Saldo Akun Pemasukan', 'Saldo bank (BRI/BSI/BPD) & cash, saldo awal kas tunai per bank, tarik tunai, serta saldo awal/masuk/keluar/akhir tiap akun pemasukan'],
  'surat-tagihan': ['Surat Tagihan Santri', 'Surat informasi administrasi keuangan — tagihan belum lunas siap cetak'],
  kepulangan: ['Kartu Kepulangan', 'Kartu kepulangan santri: status lunas/rencana bayar/angsur — lihat dan unduh kartu'],
  pengaturan: ['Pengaturan', 'Profil pesantren, backup & data'],
  kwitansi: ['Kwitansi Penerimaan', 'Pratinjau & cetak kwitansi per nomor BKM — kirim via WhatsApp (antre bot WA)'],
  'mutasi-us': ['Uang Saku', 'Setoran & pembagian uang saku santri — mutasi & rekap saldo per santri'],
  'mutasi-tab': ['Tabungan', 'Setoran & penarikan tabungan santri — mutasi & rekap saldo per santri'],
  'mutasi-lain': ['Tagihan Lain-lain', 'Penerimaan & pengeluaran tagihan lain-lain — mutasi & rekap saldo per santri'],
  kreditur: ['Kreditur', 'Total masuk dari akun Hutang, total keluar dari akun Biaya Angsuran Hutang & daftar nama kreditur'],
  gaji: ['Gaji Guru & Karyawan', 'Data guru/karyawan, bayar gaji per periode (1 BKK → jurnal kas keluar), slip per orang + kirim WhatsApp & tanda tangan penerimaan'],
  'kaskus-keluar': ['Kas Khusus Keluar', 'Entry kas keluar bebas (sumber dana pilihan sendiri) & riwayat pencatatan UPJ — pilihan sumber kas khusus mengunci akun keluar otomatis'],
  'rekap-saldo': ['Rekap Saldo', 'Masuk, keluar & saldo ketiga akun kas khusus + rekap saldo per santri']
};

function navigate() {
  if (window.__waPoll) { clearInterval(window.__waPoll); window.__waPoll = null; }
  if (window.__setNav) { window.removeEventListener('scroll', window.__setNav); window.__setNav = null; }
  const hash = (location.hash.replace('#/', '') || 'dashboard').split('?')[0];
  /* portal wali punya rute sendiri (#/wali, #/wali/tagihan, #/wali/mutasi, #/wali/riwayat, #/wali/akun) */
  if (SESI && SESI.peran === 'wali') { waliNavigate(hash); return; }
  if (!SESI) { setAuthView(); return; }
  let page = ROUTES[hash] ? hash : 'dashboard';
  /* Rekap Saldo hanya untuk UPJ — sesi lain dipaksa ke Dashboard */
  if (page === 'rekap-saldo' && !peranUpj()) {
    page = 'dashboard';
    if (hash !== page) { history.replaceState(null, '', location.pathname + '#/' + page); }
  }
  /* UPJ — hanya 6 halamannya; rute lain dipaksa kembali ke Dashboard UPJ */
  if (peranUpj() && !HALAMAN_UPJ.includes(page)) {
    page = 'dashboard';
    if (hash !== page) { history.replaceState(null, '', location.pathname + '#/' + page); }
  }
  if (STATE.page && STATE.page !== page) STATE.prevPage = STATE.page;
  /* kanvas Gaji belum disimpan — pindah halaman (sidebar/rute) harus konfirmasi dulu */
  if (STATE.page === 'gaji' && page !== 'gaji' && typeof GJ_KOTOR !== 'undefined' && GJ_KOTOR) {
    if (!confirm('Perubahan kanvas belum disimpan — tinggalkan halaman dan buang perubahan?')) {
      history.replaceState(null, '', location.pathname + '#/' + STATE.page);
      return;
    }
  }
  STATE.page = page;
  $$('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.page === page));
  const judul = (peranUpj() && MENU_UPJ[page]) ? MENU_UPJ[page] : TITLES[page];
  $('#pageTitle').textContent = judul[0];
  $('#pageSub').textContent = judul[1];
  $('#sidebar').classList.remove('open');
  ROUTES[page]();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);

/* Halaman Iuran Santri tanpa menu sidebar — buka dari tombol Generate (Jurnal Kas) */
function bukaGenerate() {
  if (STATE.page === 'iuran') { formGenerate(); return; }
  location.hash = '#/iuran';
  setTimeout(() => { try { formGenerate(); } catch (e) {} }, 350);
}

$('#btnMenu').onclick = () => $('#sidebar').classList.toggle('open');
$('#btnTambahCepat').onclick = () => {
  STATE.jurnal.arah = 'masuk';
  if ((location.hash.split('?')[0] || '') === '#/entry-jurnal') pageJurnal();
  else location.hash = '#/entry-jurnal';
};

/* ---------------- Petunjuk & penjelasan — tombol 👁️ di topbar ----------------
   Default: SEMBUNYIKAN di semua menu supaya halaman tidak terasa penuh.
   Yang disembunyikan: teks muted di kepala kartu + paragraf .hint (bantuan
   mengisi form di dalam .field tetap tampil). Pilihan diingat di localStorage. */
const KUNCI_PETUNJUK = 'keuangan.petunjuk';
function terapkanPetunjuk(tampil) {
  document.body.classList.toggle('senyap', !tampil);
  const b = $('#btnPetunjuk');
  if (b) {
    b.innerHTML = tampil ? '🙈' : '👁️';
    b.title = tampil
      ? 'Sembunyikan penjelasan & petunjuk — halaman lebih lega'
      : 'Tampilkan penjelasan & petunjuk di semua halaman';
    b.setAttribute('aria-pressed', tampil ? 'true' : 'false');
  }
  try { localStorage.setItem(KUNCI_PETUNJUK, tampil ? '1' : '0'); } catch (e) {}
}
$('#btnPetunjuk').onclick = () => terapkanPetunjuk(document.body.classList.contains('senyap'));
(() => {
  let simpan = null;
  try { simpan = localStorage.getItem(KUNCI_PETUNJUK); } catch (e) {}
  terapkanPetunjuk(simpan === '1');
})();

/* ---------------- Sorotan cahaya mengikuti kursor di atas kartu ----------------
   Mengisi var --mx/--my (pakai CSS) supaya radial-gradient emas ikut kursor.
   Dibatasi requestAnimationFrame agar geser kursor di tabel panjang tetap ringan. */
(() => {
  let raf = 0, px = -500, py = -500, el = null;
  function terapkan() {
    raf = 0;
    if (!el) return;
    if (!el.isConnected) { el = null; return; }
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', (px - r.left) + 'px');
    el.style.setProperty('--my', (py - r.top) + 'px');
  }
  function lepas() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (el) { el.style.removeProperty('--mx'); el.style.removeProperty('--my'); el = null; }
  }
  document.addEventListener('pointermove', (e) => {
    const t = e.target;
    const c = (t && typeof t.closest === 'function') ? t.closest('.card, .stat') : null;
    if (c !== el) {
      if (el) { el.style.removeProperty('--mx'); el.style.removeProperty('--my'); }
      el = c;
    }
    px = e.clientX; py = e.clientY;
    if (el && !raf) raf = requestAnimationFrame(terapkan);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', lepas, { passive: true });
  window.addEventListener('blur', lepas);
})();

/* ---------------- Header info ---------------- */
/* Tahun aktif (server) — isi TGL_ACUAN/TAHUN_AKTIF + dropdown pojok kanan atas */
async function muatTahun() {
  const seq = TAHUN_SEQ;
  try {
    const t = await API.get('/api/tahun');
    if (seq !== TAHUN_SEQ) return;   /* ganti tahun sedang berjalan — abaikan balasan lama */
    terapkanTahun(t);
  } catch (e) { /* ignore */ }
}
function terapkanTahun(t) {
  TAHUN_AKTIF = Number(t && t.aktif) || TAHUN_AKTIF;
  TAHUN_DAFTAR = (t && Array.isArray(t.daftar)) ? t.daftar.map(Number) : TAHUN_DAFTAR;
  TAHUN_ADA = (t && Array.isArray(t.ada)) ? t.ada.map(Number) : TAHUN_ADA;
  TAHUN_CARRY = !!(t && t.carry);
  TGL_ACUAN = String((t && t.tanggal) || '');
  /* selisih jam server − jam perangkat → semua jam UI pakai jamServer() */
  const wkt = Date.parse(String((t && t.waktu) || ''));
  if (wkt) OFFSET_JAM = wkt - Date.now();
  const sel = $('#tahunPilih');
  if (sel) {
    /* daftar opsi hanya dibangun ulang kalau isinya berbeda — muatTahun() dipanggil
       berkala utk menyegarkan tanggal, jangan tutup dropdown yg sedang terbuka */
    const daftarStr = TAHUN_DAFTAR.join(',');
    if (sel.dataset.daftar !== daftarStr) {
      sel.innerHTML = TAHUN_DAFTAR.map(y => `<option value="${y}"${y === TAHUN_AKTIF ? ' selected' : ''}>${y}</option>`).join('');
      sel.dataset.daftar = daftarStr;
    } else if (sel.value !== String(TAHUN_AKTIF)) {
      sel.value = String(TAHUN_AKTIF);
    }
    sel.hidden = peranUpj();   /* akun UPJ hanya membaca — ganti tahun = admin */
  }
  if (typeof waliIsiTahun === 'function') waliIsiTahun();   /* dropdown tahun portal wali */
  gambarChipTanggal();
}

/* Chip pojok kanan atas: tanggal acuan (TGL_ACUAN) + JAM SERVER.
   Jam perangkat sengaja tidak dipakai — chip harus menunjukkan waktu server (WIB)
   agar kelihatan sinkron; jamnya ikut berganti walau tab dibiarkan terbuka. */
function gambarChipTanggal() {
  const chip = $('#todayChip');
  if (!chip) return;
  const d = jamServer();
  let teks;
  if (TGL_ACUAN) {
    const [Y, M, D] = TGL_ACUAN.split('-').map(Number);
    teks = new Date(Y, M - 1, D).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  } else {
    teks = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  teks += ' · ' + String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
  if (chip.textContent !== teks) chip.textContent = teks;
}

async function loadHeader() {
  await muatTahun();
  try {
    const p = await API.get('/api/pengaturan');
    const bl = $('#brandLogo');
    if (p.logo) bl.innerHTML = `<img src="${esc(p.logo)}" alt="logo">`;
    else bl.textContent = (p.logo_teks || 'PP').slice(0, 3).toUpperCase();
    $('#brandNama').textContent = p.nama_pesantren;
    $('#brandTahun').textContent = 'TA ' + (p.tahun_ajaran || '-');
  } catch (e) { /* ignore */ }
  gambarChipTanggal();   /* fallback bila server belum mengirim tanggal */
}

/* Ganti tahun aktif → semua data (jurnal, tagihan, saldo, …) ikut tahun terpilih */
async function gantiTahun(y) {
  y = Number(y);
  if (!y || y === TAHUN_AKTIF) return;
  const sel = $('#tahunPilih');
  TAHUN_SEQ++;                     /* batalkan GET tahun yang masih melayang */
  try {
    const t = await API.post('/api/tahun', { tahun: y });
    terapkanTahun(t);
    keranjangHapus();                    /* draf keranjang masuk milik tahun lama */
    /* buang cache halaman agar default periode & daftar ikut tahun baru */
    const page = STATE.page;
    STATE = { page, laporan: {}, iuran: {}, santri: { grup: 'umum' }, jurnal: {}, rekap: {}, mutasi: {}, kwitansi: {}, saldoAkun: {}, suratTagihan: {}, kreditur: {}, kaskusKeluar: {}, rekapSaldo: {}, kepulangan: {} };
    GJ = { list: [], setelan: null, guru: [], jenis: [], akun: null, profil: null, batch: null, insList: [] };
    WALI_RINGKAS = null;
    toast('Tahun aktif: ' + y);
    await loadHeader();
    await refreshSaldo();
    navigate();
  } catch (err) {
    toast(err.message, 'error');
    if (sel) sel.value = String(TAHUN_AKTIF);
  }
}

/**
 * Saldo pojok kiri bawah = SALDO AKHIR pada Laporan Saldo Keuangan (cetak)
 * & kartu Saldo Akhir Saldo Akun Pemasukan — sumbernya sama: p=saldo-akun
 * (saldo awal + seluruh mutasi), sehingga angkanya selalu sama dengan laporan.
 */
async function refreshSaldo() {
  if (peranUpj()) return;   /* sesi UPJ tak punya akses p=dashboard — jangan memicu 403 */
  try {
    const r = await API.get('/api/saldo-akun');
    $('#sidebarSaldo').textContent = fmt(Number(r.total_saldo_akhir) || 0);
  } catch (e) { /* ignore */ }
}

/* =========================================================
   DASHBOARD
   ========================================================= */
async function pageDashboard() {
  const c = $('#content');
  c.innerHTML = `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat data…</p></div>`;
  const d = await API.get('/api/dashboard');
  /* Kartu Saldo Kas, Total Pemasukan & Total Pengeluaran (+ sub "Bulan ini" & gerak saldo)
     memakai sumber yg sama dgn sidebar & Laporan Saldo Keuangan (cetak): p=saldo-akun —
     total sepanjang masa + periode bulan acuan, jadi angkanya selalu sama dgn laporan */
  const bln = (d.bulan_ini && d.bulan_ini.periode) || thisMonth();
  /* hari terakhir bulan acuan — dihitung lokal (bukan tglSebelum: itu geser 1 hari di UTC+) */
  const [ty, tm] = bln.split('-').map(Number);
  const akhirBln = `${bln}-${String(new Date(ty, tm, 0).getDate()).padStart(2, '0')}`;
  const [sa, saBln] = await Promise.all([
    API.get('/api/saldo-akun').catch(() => null),
    API.get('/api/saldo-akun?' + new URLSearchParams({ dari: bln + '-01', sampai: akhirBln })).catch(() => null),
  ]);
  const n = (v) => Number(v) || 0;
  const saldoKas  = sa ? n(sa.total_saldo_akhir) : n(d.saldo);
  const totMasuk  = sa ? n(sa.total_masuk) : n(d.total_masuk);
  const totKeluar = sa ? n(sa.total_keluar) : n(d.total_keluar);
  const blnMasuk  = saBln ? n(saBln.total_masuk) : n(d.bulan_ini.masuk);
  const blnKeluar = saBln ? n(saBln.total_keluar) : n(d.bulan_ini.keluar);
  const blnSaldo  = blnMasuk - blnKeluar;
  const naik = blnSaldo >= 0;
  c.innerHTML = `
    <div class="grid grid-4">
      <div class="stat saldo">
        <div class="stat-ico">💰</div>
        <div class="stat-label">Saldo Kas</div>
        <div class="stat-value">${fmt(saldoKas)}</div>
        <div class="stat-sub">Saldo Akhir Laporan Saldo Keuangan</div>
        <div class="stat-sub">Rincian kas — Bank ${fmt(d.rincian_kas ? d.rincian_kas.bank : 0)} • Cash ${fmt(d.rincian_kas ? d.rincian_kas.cash : 0)}${d.rincian_kas && Number(d.rincian_kas.kas_khusus) ? ` • Uang santri ${fmt(d.rincian_kas.kas_khusus)}` : ''}</div>
      </div>
      <div class="stat masuk">
        <div class="stat-ico">📈</div>
        <div class="stat-label">Total Pemasukan</div>
        <div class="stat-value">${fmt(totMasuk)}</div>
        <div class="stat-sub">Bulan ini ${fmt(blnMasuk)}</div>
      </div>
      <div class="stat keluar">
        <div class="stat-ico">📉</div>
        <div class="stat-label">Total Pengeluaran</div>
        <div class="stat-value">${fmt(totKeluar)}</div>
        <div class="stat-sub">Bulan ini ${fmt(blnKeluar)}</div>
      </div>
      <div class="stat iuran">
        <div class="stat-ico">🧾</div>
        <div class="stat-label">Iuran Terkumpul</div>
        <div class="stat-value">${d.iuran.persen}%</div>
        <div class="stat-sub">${fmt(d.iuran.terkumpul)} dari ${fmt(d.iuran.total)}</div>
      </div>
    </div>

    <div class="grid grid-main">
      <div class="card">
        <div class="card-head">
          <div><h3>Arus Kas 6 Bulan</h3><span class="muted">Perbandingan pemasukan vs pengeluaran</span></div>
        </div>
        <div class="card-pad">
          <div class="chart-box"><canvas class="chart" id="chartTren"></canvas></div>
          <div class="legend">
            <span class="legend-item"><span class="legend-swatch" style="background:#059669"></span> Pemasukan</span>
            <span class="legend-item"><span class="legend-swatch" style="background:#ef4444"></span> Pengeluaran</span>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div><h3>Pengeluaran per Kategori</h3><span class="muted">Bulan ${periodeLabel(d.bulan_ini.periode)}</span></div></div>
        <div class="card-pad">
          <div class="chart-box" style="display:grid;place-items:center"><canvas class="chart" id="chartKat" style="max-width:200px"></canvas></div>
          <div class="kat-list mt" id="listKat"></div>
        </div>
      </div>
    </div>

    <div class="grid grid-3 mt">
      <div class="card card-pad">
        <div class="flex between"><strong>Progress Iuran Bulan Ini</strong><span class="badge ${d.iuran.persen === 100 ? 'lunas' : 'sebagian'}">${d.iuran.persen}%</span></div>
        <div class="progress mt" style="margin-top:12px"><span style="width:${d.iuran.persen}%"></span></div>
        <p class="muted" style="margin-top:10px;font-size:12.5px">Terkumpul <strong>${fmt(d.iuran.terkumpul)}</strong> dari total tagihan <strong>${fmt(d.iuran.total)}</strong>.</p>
      </div>
      <div class="card card-pad">
        <div class="flex between"><strong>⚠️ Tunggakan</strong><span class="badge belum">${d.tunggakan.jumlah_item} tagihan</span></div>
        <div class="stat-value" style="margin-top:10px;color:var(--red)">${fmt(d.tunggakan.total)}</div>
        <p class="muted" style="margin-top:6px;font-size:12.5px">Iuran yang lewat periode & belum lunas.</p>
        <a href="#/iuran" class="btn btn-sm mt" style="margin-top:12px">Lihat Tunggakan →</a>
      </div>
      <div class="card card-pad">
        <div class="flex between"><strong>👨‍🎓 Santri</strong><span class="badge aktif">${d.santri.aktif} aktif</span></div>
        <div class="stat-value" style="margin-top:10px">${d.santri.total} <span style="font-size:13px;font-weight:500;color:var(--muted)">terdaftar</span></div>
        <p class="muted" style="margin-top:6px;font-size:12.5px">Saldo kas bergerak <strong class="${naik ? 'pos' : 'neg'}">${naik ? '▲' : '▼'} ${fmt(Math.abs(blnSaldo))}</strong> bulan ini.</p>
        <a href="#/santri" class="btn btn-sm mt" style="margin-top:12px">Kelola Santri →</a>
      </div>
    </div>`;

  window.Charts.barChart($('#chartTren'), d.tren.map(t => t.label),
    [{ data: d.tren.map(t => t.masuk), color: '#059669' }, { data: d.tren.map(t => t.keluar), color: '#ef4444' }],
    { height: 240 });

  const kat = d.topKategori;
  window.Charts.donutChart($('#chartKat'), kat.map(k => ({ value: k.jumlah, color: k.warna })), { centerLabel: 'Pengeluaran', size: 190 });
  const maxK = kat.length ? kat[0].jumlah : 1;
  $('#listKat').innerHTML = kat.length ? kat.map(k => `
    <div class="kat-row">
      <span class="kat-name"><span class="kat-dot" style="background:${k.warna}"></span>${esc(k.nama)}</span>
      <span class="kat-val">${fmt(k.jumlah)}</span>
      <div class="progress"><span style="width:${Math.round(k.jumlah / maxK * 100)}%;background:${k.warna}"></span></div>
    </div>`).join('') : `<p class="muted" style="font-size:12.5px">Belum ada pengeluaran bulan ini.</p>`;
}

/* ---------------- Ekspor CSV (dipakai Jurnal Kas & Laporan) ---------------- */
function exportCsv(rows) {
  const head = ['Tanggal', 'Keterangan', 'Kategori', 'Jenis', 'Jumlah'];
  const lines = [head.join(';')].concat(rows.map(t =>
    [t.tanggal, `"${String(t.keterangan || '').replace(/"/g, '""')}"`, t.kategori, t.jenis, t.jumlah].join(';')));
  const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `kas-${today()}.csv`;
  a.click();
}

window.closeModal = closeModal;

/* =========================================================
   JURNAL KAS — MASUK (BKM) & KELUAR (BKK)
   ========================================================= */
let JLIST = [], JSANTRI = [], JCUSTOM = [], JCUR = null, JEDIT = null, JAKUN = { pemasukan: [], pengeluaran: [], peta: {} }, JTAGIHAN = [], JNANTI = [], JPILIH = new Set(), JKASKUS = [], JLUNAS = 0, JEMPTY = '', JNOM_AUTO = false, JNO_AUTO = false, JKREDITUR = [], JSINKRON = null, JAKUN_PREV = '';
/* nominal per tagihan di keranjang yang diedit manual (cicil/ nominal kurang dari sisa) — key = tagihan_id */
let JNOM_OVR = {};
/* bukti jurnal: foto transfer (kas masuk), foto nota & tanda tangan penerima (kas keluar) */
let JB64 = { transfer: '', nota: '', ttd: '' };
let JHAPUS = { transfer: false, nota: false, ttd: false };
/* cache referensi form jurnal (santri, kolom custom, akun, kreditur) — TTL 60 dtk,
   direset otomatis oleh API.post/put/del supaya data hasil simpan langsung terpakai */
let JREF = { t: 0, santri: null, custom: null, akun: null, kred: null };

function akunDariTagihanJS(key, custom) {
  if (!key) return '';
  const m = String(key).match(/^(spp|infaq|laundry)_\d{2}$/);
  let nama = '';
  if (m) nama = { spp: 'SPP', infaq: 'Infaq Wajib', laundry: 'Laundry Wajib' }[m[1]];
  else {
    const map = {
      administrasi_awal: 'Administrasi', wakaf: 'Wakaf', daftar_ulang: 'Daftar Ulang',
      tunggakan_spp: 'Tunggakan SPP', tunggakan_infaq: 'Tunggakan Infaq Wajib',
      tunggakan_laundry: 'Tunggakan Laundry Wajib', tunggakan_daftar_ulang: 'Tunggakan Daftar Ulang',
      akhirusanah: 'Akhirussanah', study_tour: 'Study Tour', bimbel: 'Bimbel', rihlah: 'Rihlah',
      tagihan_lain: 'Tagihan Lain-lain'
    };
    if (map[key]) nama = map[key];
    else {
      nama = key;
      (custom || []).forEach(c => { if (c.key === key) nama = c.nama; });
    }
  }
  /* nama bawaan bisa di-renames di Pengaturan → terjemahkan lewat peta */
  const peta = JAKUN.peta || {};
  const kini = peta[nama] || nama;
  return (JAKUN.pemasukan || []).find(a => String(a).toLowerCase() === String(kini).toLowerCase()) || '';
}

function jurnalAkunSelect(arah, value) {
  const sel = $('#j-akun'); if (!sel) return;
  const list = arah === 'keluar' ? (JAKUN.pengeluaran || []) : (JAKUN.pemasukan || []);
  sel.innerHTML = '<option value="">— Pilih akun —</option>' +
    list.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  if (value) sel.value = value;
}

function jurnalSumberSelect(value) {
  const sel = $('#j-sumber'); if (!sel) return;
  sel.innerHTML = '<option value="">— Pilih sumber dana —</option>' +
    (JAKUN.pemasukan || []).map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  if (value) sel.value = value;
}

/** Sumber dana aktif pada form kas keluar: preset kas khusus, atau pilihan user di #j-sumber */
function jurnalSumberAktif() {
  const cfg = MUTASI_CFG[STATE.jurnal.preset || ''];
  if (cfg) return cfg.akun;
  const el = $('#j-sumber');
  return el ? (el.value || '') : '';
}

/** Kas keluar sumber kas khusus (Uang Saku / Tabungan / Tagihan Lain-lain) → sembunyikan
    "Akun Pengeluaran" & "Dibayarkan kepada" (penerima = nama santri). Nilai #j-sumber yang
    dibaca = persis yang dikirim ke backend. Akun wajib tetap terisi — backend menolak akun
    kosong — jadi bila kosong diisi otomatis akun keluar kanonik (resolve rename via JAKUN.peta). */
function jurnalToggleKKKeluar() {
  const sEl = $('#j-sumber'); if (!sEl) return;              // hanya form kas keluar (masuk tak punya #j-sumber)
  const aEl = $('#j-akun');
  const peta = JAKUN.peta || {};
  const sumber = sEl.value || '';
  let cfgKK = null;
  Object.values(MUTASI_CFG).forEach(c => {
    const kini = peta[c.akun] || c.akun;
    if (sumber && (sumber === c.akun || sumber === kini)) cfgKK = c;
  });
  const isKK = !!cfgKK;
  const fA = aEl ? aEl.closest('.field') : null;
  const dEl = $('#j-dibayar');
  const fD = dEl ? dEl.closest('.field') : null;
  if (fA) fA.hidden = isKK;
  if (fD) fD.hidden = isKK;
  if (isKK && aEl) {
    const harap = peta[cfgKK.akunKeluar] || cfgKK.akunKeluar;
    const kini = aEl.value || '';
    /* isi bila kosong; ganti juga bila akun kanonik kas khusus LAIN (sisa preset sebelumnya)
       — mode edit (JEDIT) tak pernah ditimpa agar data tersimpan tak berubah diam-diam */
    const sisaKKLain = !JEDIT && kini !== '' && kini !== harap
      && Object.values(MUTASI_CFG).some(c => kini === (peta[c.akunKeluar] || c.akunKeluar));
    if (kini === '' || sisaKKLain) {
      aEl.value = harap;                                   // bila opsi tak ada → value ''
      if (!aEl.value) {
        const cocok = Array.from(aEl.options || []).find(o => String(o.value).toLowerCase() === harap.toLowerCase());
        if (cocok) aEl.value = cocok.value;
      }
    }
  }
  /* note baris preset: preset aktif → teks dari jurnalPasangPreset (disentuh di sini hanya
     saat tanpa preset) — tampilkan pasangan sumber↔akun agar nilai tersembunyi tetap terbaca */
  const note = $('#j-preset-note');
  if (note && !STATE.jurnal.preset) {
    note.textContent = (isKK && aEl) ? `sumber kas khusus → akun keluar "${aEl.value}"` : '';
  }
  jurnalToggleKreditur();   // akun keluar "Biaya Angsuran Hutang" → mode kreditur
}

/** Nama akun kanonik → nilai tersimpan di select (ikut rename di Pengaturan) */
function jurnalAkunResolusi(nama, arah) {
  const peta = JAKUN.peta || {};
  const kini = peta[nama] || nama;
  const list = arah === 'keluar' ? (JAKUN.pengeluaran || []) : (JAKUN.pemasukan || []);
  const cocok = list.find(a => String(a).toLowerCase() === String(kini).toLowerCase());
  return cocok || '';
}

/** Akun aktif di form Jurnal Kas termasuk akun hutang? → 'Hutang' / 'Biaya Angsuran Hutang' / '' */
function jurnalAkunKreditur() {
  const aEl = $('#j-akun'); if (!aEl) return '';
  const arah = $('#j-sumber') ? 'keluar' : 'masuk';
  const kanonik = arah === 'keluar' ? 'Biaya Angsuran Hutang' : 'Hutang';
  const harap = jurnalAkunResolusi(kanonik, arah);
  if (!harap) return '';
  return String(aEl.value || '').toLowerCase() === harap.toLowerCase() ? kanonik : '';
}

/** Akun "Hutang" (kas masuk) / "Biaya Angsuran Hutang" (kas keluar) → field nama berubah jadi
    NAMA KREDITUR: datalist diisi dari menu Kreditur, pencocokan santri dimatikan, dan pada kas
    keluar field "Nama Santri" ikut tampil + "Dibayarkan kepada" terisi otomatis nama kreditur. */
function jurnalToggleKreditur() {
  const aEl = $('#j-akun'); if (!aEl) return;
  const arah = $('#j-sumber') ? 'keluar' : 'masuk';
  const mode = jurnalAkunKreditur();
  const aktif = !!mode;
  const dl = $('#dl-kreditur');
  if (dl) dl.innerHTML = JKREDITUR.map(k =>
    `<option value="${esc(k.nama)}">${esc(k.catatan || 'kreditur terdaftar')}</option>`).join('');

  const fNama = $('#j-f-nama-k');
  const lbl   = $('#j-lbl-nama-k');
  const inp   = $('#j-nama');
  if (arah === 'keluar') {
    /* tampil bila mode kreditur, preset kas khusus, atau entry sudah punya nama (aturan lama) */
    const punyaNama = !!(inp && inp.value.trim());
    if (fNama) fNama.hidden = !aktif && !STATE.jurnal.preset && !punyaNama;
    if (lbl) lbl.textContent = aktif ? 'Nama Kreditur' : 'Nama Santri';
  } else {
    const fJenis = $('#j-f-jenis-tagihan');
    if (fJenis) fJenis.hidden = aktif || !!STATE.jurnal.preset;
    const lblM = $('#j-lbl-nama');
    if (lblM) lblM.textContent = aktif ? 'Nama Kreditur' : 'Nama Santri / Manual';
  }
  if (inp) {
    if (aktif) {
      inp.setAttribute('list', 'dl-kreditur');
      inp.placeholder = arah === 'keluar'
        ? 'pilih nama kreditur… atau ketik nama baru'
        : 'pilih nama kreditur… atau ketik nama baru (pinjaman dari)';
    } else {
      inp.setAttribute('list', arah === 'keluar' ? 'dl-santri-k' : 'dl-santri');
      inp.placeholder = arah === 'keluar'
        ? 'pilih nama santri dari data…'
        : 'pilih dari data santri… atau ketik nama lain (donatur, dst)';
    }
  }
  /* "Dibayarkan kepada" (kwitansi BKK) ikut memakai nama kreditur selama belum diketik user */
  const dib = $('#j-dibayar');
  if (dib && arah === 'keluar') {
    if (aktif) {
      const v = (inp ? inp.value : '').trim();
      if (dib.value.trim() === '' || dib.dataset.auto === '1') {
        dib.value = v;
        if (v) dib.dataset.auto = '1'; else delete dib.dataset.auto;
      }
    } else if (dib.dataset.auto === '1') {
      dib.value = ''; delete dib.dataset.auto;
    }
  }
  /* petunjuk mode kreditur (kas keluar) — saat edit, hint dari jurnalIsiForm diutamakan */
  const hint = $('#j-hint');
  if (hint && arah === 'keluar' && !JEDIT) {
    hint.innerHTML = aktif
      ? `Mode <strong>Kreditur</strong> — nama yang diisi tercatat pada <a href="#/kreditur">laporan Kreditur</a> (akun keluar <strong>${esc(mode)}</strong>) & pada kolom Dibayarkan kwitansi BKK.`
      : 'Semua kas keluar dicatat sebagai <strong>Cas</strong> (tunai) — <strong>sumber dana</strong> hanya menentukan akun pemasukan yang berkurang; kas & laporan ikut menyesuaikan.';
  }
  JAKUN_PREV = aEl.value || '';   // acuan utk membatalkan perubahan akun (keranjang masih berisi item)
}

/** Nomor BKK berikutnya mengikuti sumber dana aktif — kas khusus memakai seri terpisah
    (BKK/US/…, BKK/TAB/…, BKK/TL/…). Nomor hanya ditimpa selama belum diketik user (JNO_AUTO). */
async function segarkanNoBkk() {
  if (JEDIT) return;
  const el = $('#j-bkk');
  if (!el) return;
  const sumber = jurnalSumberAktif();
  try {
    const r = await API.get('/api/jurnal?act=next&arah=keluar&sumber=' + encodeURIComponent(sumber));
    const no = (r && r.no_bkk) || '';
    if (!no) return;
    if (JNO_AUTO || el.value.trim() === '') el.value = no;
    const v = $('#j-bkk-v'), s = $('#j-bkk-s');
    const seri = (no.split('/')[1] || '');
    if (v) v.textContent = no.split('/').pop();
    if (s) s.innerHTML = 'nomor berikutnya: ' + esc(no) + (seri && !/^\d+$/.test(seri)
      ? '<br>seri kas khusus <strong>' + esc(seri) + '</strong> (terpisah)' : '');
  } catch (e) { /* senyap — form tetap bisa dipakai */ }
}

/** Pasang preset akun kas khusus (Uang Saku / Tabungan / Tagihan Lain) di form Jurnal Kas */
function jurnalPasangPreset(arah) {
  const kode = STATE.jurnal.preset || '';
  const cfg = MUTASI_CFG[kode];
  $$('#j-preset-row .chip').forEach(c => c.classList.toggle('on', (c.dataset.preset || '') === kode));
  const note = $('#j-preset-note');

  /* kas khusus bukan iuran — pilihan Jenis Tagihan & kotak tagihan disembunyikan;
     kas keluar khusus justru MENAMPILKAN field nama santri */
  const fJenis = $('#j-f-jenis-tagihan');
  const box    = $('#j-tagihan-box');
  const fNamaK = $('#j-f-nama-k');
  const kkRow  = $('#j-kaskus-row');
  if (fNamaK) fNamaK.hidden = !cfg;
  if (kkRow && arah === 'masuk') kkRow.hidden = !JCUR || !!cfg || !!JEDIT;
  if (arah === 'masuk') {
    if (fJenis) fJenis.hidden = !!cfg;
    if (cfg && box) box.hidden = true;
    const selJ = $('#j-tagihan');
    if (cfg && selJ) { selJ.innerHTML = '<option value="">— Tanpa tagihan —</option>'; selJ.value = ''; }
  }

  if (!cfg) { if (note) note.textContent = ''; jurnalToggleKKKeluar(); return; }
  if (arah === 'keluar') {
    const a = $('#j-akun'), s = $('#j-sumber');
    if (a) a.value = cfg.akunKeluar;
    if (s) s.value = cfg.akun;
    if (note) note.textContent = `Akun keluar "${cfg.akunKeluar}" ← sumber "${cfg.akun}"`;
    jurnalToggleKKKeluar();
  } else {
    const a = $('#j-akun');
    if (a) a.value = cfg.akun;
    if (note) note.textContent = `Akun pemasukan "${cfg.akun}"`;
    jurnalToggleKreditur();
  }
}
function jurnalHapusPreset() {
  if (!STATE.jurnal.preset) return;
  STATE.jurnal.preset = '';
  $$('#j-preset-row .chip').forEach(c => c.classList.toggle('on', c.dataset.preset === ''));
  const note = $('#j-preset-note');
  if (note) note.textContent = '';
}

/** Isi nominal otomatis dari tagihan — tidak pernah menimpa nominal yang diketik user,
    tidak dipakai saat preset kas khusus (uang saku/tabungan/tagihan lain) & saat nominal terkunci (multi-centang) */
function isiNomOtomatis(v) {
  const el = $('#j-nom'); if (!el) return;
  if (STATE.jurnal.preset || el.readOnly) return;
  if (v === '') { if (JNOM_AUTO) { el.value = ''; JNOM_AUTO = false; } return; }
  if (!JNOM_AUTO && el.value !== '') return;
  el.value = v;
  JNOM_AUTO = true;
}

/* =========================================================
   KERANJANG KAS MASUK — draf tagihan terpilih (localStorage)
   + sakelar kirim info & kwitansi ke WA wali setelah Entry
   ========================================================= */
const KER_KEY = 'pp_keranjang_masuk', WA_WALI_KEY = 'pp_wa_wali_masuk';

function keranjangMuat() {
  try {
    const k = JSON.parse(localStorage.getItem(KER_KEY) || 'null');
    if (k && k.santri_id && Array.isArray(k.items) && (k.items.length || (Array.isArray(k.kaskus) && k.kaskus.length))) return k;
  } catch (e) {}
  return null;
}
/** Simpan draf dari pilihan tagihan + setoran kas khusus saat ini — hapus & kembalikan null bila kosong */
function keranjangSimpan() {
  try {
    if (!JCUR || (!JPILIH.size && !JKASKUS.length)) { localStorage.removeItem(KER_KEY); return null; }
    const items = JTAGIHAN.filter(t => JPILIH.has(t.id)).map(t => ({
      id: t.id, label: `${t.jenis} • ${periodeLabel(t.periode)}`, sisa: Number(t.sisa) || 0,
      tampil: tampilSisa(t),
      /* nominal hasil edit manual (cicil) ikut disimpan di draf — null bila memakai nilai tampil */
      nom: (JNOM_OVR[t.id] !== undefined && Number(JNOM_OVR[t.id]) > 0 && Number(JNOM_OVR[t.id]) <= (Number(t.sisa) || 0))
        ? Number(JNOM_OVR[t.id]) : null
    }));
    const kaskus = JKASKUS.filter(x => x && x.akun && Number(x.nominal) > 0)
      .map(x => ({ akun: x.akun, nominal: Number(x.nominal) }));
    if (!items.length && !kaskus.length) { localStorage.removeItem(KER_KEY); return null; }
    const k = { santri_id: JCUR.id, nama: JCUR.nama, kelas: JCUR.kelas || '', items, kaskus };
    localStorage.setItem(KER_KEY, JSON.stringify(k));
    return k;
  } catch (e) { return null; }
}
function keranjangHapus() { try { localStorage.removeItem(KER_KEY); } catch (e) {} }
function waWaliAktif() { try { return localStorage.getItem(WA_WALI_KEY) !== '0'; } catch (e) { return true; } }
function waWaliSimpan(v) { try { localStorage.setItem(WA_WALI_KEY, v ? '1' : '0'); } catch (e) {} }

/** Entry kas masuk sukses → antre info rincian + gambar kwitansi ke WA wali (No WA dari Data Santri) */
async function kirimInfoWaWali(noBkm, namaFallback) {
  if (!noBkm || !waWaliAktif()) return;
  try {
    const r = await API.get('/api/kwitansi?' + new URLSearchParams({ q: noBkm, limit: 50 }));
    const it = (r.list || []).find(x => x.no_bkm === noBkm);
    if (!it) return toast('Info WA wali tidak terkirim — BKM ' + noBkm + ' tidak ditemukan', 'error');
    const hp = String(it.no_wa || '').trim();
    if (!hp) return toast('Info WA wali dilewati — belum ada No WA untuk santri ini (isi di Data Santri)');
    const set = await API.get('/api/pengaturan');
      const gambar = (await kwitansiCanvas(it, set)).toDataURL('image/png');
    const rincian = (it.items || []).map(i => '• ' + (i.label_tagihan || i.akun || 'Pembayaran') + ' — ' + fmt(i.nominal)).join('\n');
    const pesan = [
      'Assalamualaikum Wr. Wb.' + (it.nama ? ' ' + it.nama : ''),
      '',
      'Terlampir kwitansi penerimaan No. ' + it.no_bkm + ' tanggal ' + tglLabel(it.tanggal) + ' sebesar ' + fmt(it.nominal) + ':',
      rincian,
      '',
      'Santri: ' + (it.nama || '') + (it.kelas ? ' • ' + it.kelas : ''),
      '- ' + (set.nama_pesantren || ''),
      'Pesan otomatis dari sistem keuangan pondok.'
    ].join('\n');
    await API.post('/api/kwitansi', {
      act: 'kirim-wa', no_bkm: noBkm, nama: it.nama || namaFallback || '',
      no_hp: hp, pesan, gambar
    });
    toast('Info pembayaran ' + noBkm + ' diantrekan ke WA wali ' + (it.nama || ''));
  } catch (e) { toast('Gagal antre info WA wali: ' + (e && e.message ? e.message : e), 'error'); }
}

/** Cetak kwitansi penerimaan (BKM) terakhir diinput — tombol di halaman Entry Jurnal */
async function cetakKwitansiTerakhir() {
  try {
    const [r, set] = await Promise.all([
      API.get('/api/kwitansi?' + new URLSearchParams({ limit: '1' })),
      API.get('/api/pengaturan')
    ]);
    const it = (r.list || [])[0];
    if (!it) return toast('Belum ada kas masuk (BKM) untuk dicetak', 'error');
    await cetakKwitansiCanvas(() => kwitansiCanvas(it, set));
    toast('Mencetak kwitansi ' + it.no_bkm);
  } catch (e) { toast('Gagal mencetak kwitansi: ' + (e && e.message ? e.message : e), 'error'); }
}

function jurnalTagihanSelect(s, pilihKey) {
  const sel = $('#j-tagihan'); if (!sel) return;
  if (!s) { sel.innerHTML = '<option value="">— Tanpa tagihan —</option>'; return; }
  const ops = allJenisOpsi(s, JCUSTOM);
  sel.innerHTML = '<option value="">— Tanpa tagihan —</option>' +
    ops.map(o => `<option value="${esc(o.key)}">${esc(o.nama)} — ${fmt(o.nilai)}</option>`).join('');
  if (pilihKey) sel.value = pilihKey;
}

/* =========================================================
   BUKTI JURNAL — foto transfer (kas masuk), foto nota &
   tanda tangan penerima via canvas (kas keluar)
   ========================================================= */
/** URL foto bukti. Selalu lewat api.php?p=aset supaya bila file lokal sudah
    dipangkas cache (arsip Google Drive), server mengambilnya kembali dari Drive.
    Data URL (foto yang baru dipilih) dan URL luar dilewat apa adanya. */
function urlAset(p) {
  if (!p || typeof p !== 'string') return p || '';
  if (/^(data:|blob:|https?:)/i.test(p)) return p;
  return 'api.php?p=aset&f=' + encodeURIComponent(p.replace(/^\/+/, ''));
}
function buktiReset() {
  JB64   = { transfer: '', nota: '', ttd: '' };
  JHAPUS = { transfer: false, nota: false, ttd: false };
}
function buktiPreview(prevId, delId, src) {
  const p = $('#' + prevId), d = $('#' + delId);
  if (!p) return;
  if (src) { p.src = urlAset(src); p.hidden = false; p.title = 'Klik untuk memperbesar'; }
  else { p.removeAttribute('src'); p.hidden = true; p.title = ''; }
  if (d) d.hidden = !src;
}
/** Thumbnail kecil di form diklik → tampilkan foto penuh (resolusi asli) di modal */
function buktiPerbesar(img) {
  const src = img.getAttribute('src');
  if (!src) return;
  const alt = img.alt || 'Foto';
  openModal('🔍 ' + alt, `<div class="zoom-box"><img src="${esc(src)}" alt="${esc(alt)}"></div>`,
    `<span class="hint muted" style="margin-right:auto">Resolusi asli — foto sama persis dengan yang tercetak pada kwitansi.</span>
     <button class="btn" onclick="closeModal()">✕ Tutup</button>`, 820);
}
/* seluruh pratinjau foto (.up-prev) bisa diperbesar dengan sekali klik */
document.addEventListener('click', (e) => {
  const img = e.target && e.target.closest ? e.target.closest('.up-prev') : null;
  if (img && !img.hidden && img.getAttribute('src')) { buktiPerbesar(img); }
});
function buktiPasangFile(pickId, fileId, prevId, delId, key) {
  const pick = $('#' + pickId), file = $('#' + fileId);
  if (!pick || !file) return;
  pick.onclick = () => file.click();
  file.onchange = () => {
    const f = file.files[0]; if (!f) return;
    if (!/^image\//.test(f.type)) return toast('File harus berupa gambar', 'error');
    if (f.size > 3 * 1024 * 1024) return toast('Ukuran gambar maksimal 3 MB', 'error');
    const fr = new FileReader();
    fr.onload = () => { JB64[key] = fr.result; JHAPUS[key] = false; buktiPreview(prevId, delId, fr.result); };
    fr.onerror = () => toast('Gagal membaca file', 'error');
    fr.readAsDataURL(f);
    file.value = '';
  };
  const del = $('#' + delId);
  if (del) del.onclick = () => { JB64[key] = ''; JHAPUS[key] = true; buktiPreview(prevId, delId, ''); };
}
/** Lampirkan bukti baru / minta hapus bukti lama ke payload entry-edit */
function buktiKePayload(payload, key, fieldBaru, fieldHapus) {
  if (JB64[key]) { payload[fieldBaru] = JB64[key]; }
  else if (JEDIT && JHAPUS[key]) { payload[fieldHapus] = true; }
  return payload;
}
/** Tampilkan kotak foto transfer hanya utk jenis bank (atau bila foto sudah ada) */
function buktiTampilTransfer() {
  const box = $('#j-bukti-transfer'), sel = $('#j-jenis'), prev = $('#j-bt-prev');
  if (!box || !sel) return;
  const adaFoto = !!(prev && prev.hasAttribute('src'));
  box.hidden = sel.value === 'Cas' && !adaFoto;
}

/** Modal tanda tangan penerima — digambar langsung di canvas (mouse / jari) */
function modalTandaTangan(onPakai) {
  openModal('✍️ Tanda Tangan Penerima', `
    <p class="hint" style="margin-bottom:10px">Gambar tanda tangan di kotak putih menggunakan mouse atau jari (layar sentuh).</p>
    <div class="tt-box"><canvas id="tt-cv"></canvas></div>
    <p class="hint muted" style="margin-top:8px">Tanda tangan ini dicetak pada kwitansi BKK bila tidak ada foto nota.</p>`,
    `<button class="btn" id="tt-clear">🧽 Bersihkan</button>
     <button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn btn-primary" id="tt-ok">✔ Pakai Tanda Tangan</button>`, 620);

  const cv = $('#tt-cv');
  const W = 560, H = 190, dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  cv.style.width = '100%'; cv.style.height = 'auto'; cv.style.touchAction = 'none';
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.lineWidth = 3; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#0f172a';

  let gambar = false, last = null;
  const posisi = (e) => {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
  };
  cv.addEventListener('pointerdown', (e) => { gambar = true; last = posisi(e); cv.setPointerCapture(e.pointerId); e.preventDefault(); });
  cv.addEventListener('pointermove', (e) => {
    if (!gambar) return;
    const p = posisi(e);
    g.beginPath(); g.moveTo(last.x, last.y); g.lineTo(p.x, p.y); g.stroke();
    last = p; e.preventDefault();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => cv.addEventListener(ev, () => { gambar = false; }));

  $('#tt-clear').onclick = () => g.clearRect(0, 0, W, H);
  $('#tt-ok').onclick = () => {
    const url = cv.toDataURL('image/png');
    closeModal();
    onPakai(url);
    toast('Tanda tangan siap dipakai di kwitansi BKK');
  };
}

/** Referensi form jurnal (santri, kolom custom, akun, kreditur) — di-cache sesi,
    direfresh tiap 60 dtk & setiap ada mutasi (lihat API.post/put/del) supaya
    ganti tab masuk↔keluar tidak menarik ulang 4 daftar statis tiap kali. */
async function jurnalRefs() {
  if (JREF.santri && Date.now() - JREF.t < 60000) return JREF;
  const [santri, custom, akun, kred] = await Promise.all([
    API.get('/api/santri'),
    API.get('/api/kolom-custom'),
    API.get('/api/akun'),
    /* daftar nama kreditur — utk datalist field Nama Kreditur (akun Hutang) */
    API.get('/api/kreditur?act=daftar').then(r => (r && r.list) || []).catch(() => [])
  ]);
  JREF = { t: Date.now(), santri, custom, akun, kred };
  return JREF;
}

async function pageJurnal() {
  const f = Object.assign({ dari: '', sampai: '', q: '', jenis_transaksi: 'semua', tanggal: '', arah: 'masuk', entryOnly: false }, STATE.jurnal);
  f.arah = f.arah === 'keluar' ? 'keluar' : 'masuk';
  f.entryOnly = !!f.entryOnly;
  STATE.jurnal = f;
  const masuk = f.arah === 'masuk';
  const hanyaEntry = f.entryOnly;   /* menu Entry Jurnal: form + stat saja, tanpa filter & riwayat */
  buktiReset();   // state foto transfer / nota / tanda tangan form baru
  const qs = new URLSearchParams();
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);
  if (f.q) qs.set('q', f.q);
  if (f.jenis_transaksi && f.jenis_transaksi !== 'semua') qs.set('jenis_transaksi', f.jenis_transaksi);
  qs.set('arah', f.arah);

  const thn = String(f.tanggal || today()).slice(0, 4) || String(jamServer().getFullYear());
  /* nomor BKK berikutnya mengikuti sumber dana preset (kas khusus → seri US/TAB/TL terpisah) */
  const cfgAwal  = MUTASI_CFG[f.preset || ''] || null;
  const sumber0  = (!masuk && cfgAwal) ? cfgAwal.akun : '';
  /* Entry Jurnal tanpa mode edit cukup butuh ringkasan (act=stat) — daftar baris penuh
     (bisa sangat banyak) hanya diambil utk mode riwayat & saat membuka edit. */
  const perluDaftar = !hanyaEntry || !!JEDIT;
  let [listR, statR, next, lapTahun, refs] = await Promise.all([
    perluDaftar ? API.get('/api/jurnal' + (qs.toString() ? '?' + qs : '')) : Promise.resolve(null),
    perluDaftar ? Promise.resolve(null) : API.get('/api/jurnal?act=stat' + (qs.toString() ? '&' + qs : '')),
    API.get('/api/jurnal?act=next&arah=' + f.arah + (sumber0 ? '&sumber=' + encodeURIComponent(sumber0) : '')),
    /* total kas masuk tahun berjalan — utk kartu BKM Tahun Ini */
    masuk ? API.get('/api/laporan?dari=' + thn + '-01-01&sampai=' + thn + '-12-31').catch(() => null) : Promise.resolve(null),
    jurnalRefs()
  ]);
  if (Array.isArray(statR)) { listR = statR; statR = null; }   /* server lama tanpa act=stat membalas daftar penuh */
  const list = listR || [];
  const st = statR;
  JLIST = list; JSANTRI = refs.santri; JCUSTOM = refs.custom; JAKUN = refs.akun; JKREDITUR = refs.kred;
  JNO_AUTO = false;   // dinyalakan lagi setelah render bila field No BKK masih otomatis

  const per = st ? Object.assign({ Cas: 0, BRI: 0, BSI: 0, BPD: 0 }, st.per) : { Cas: 0, BRI: 0, BSI: 0, BPD: 0 };
  const total = st ? (Number(st.total) || 0) : list.reduce((a, j) => a + (Number(j.nominal) || 0), 0);
  const jumlah = st ? (Number(st.jumlah) || 0) : list.length;
  const badgeJenis = (v) => `<span class="badge ${v === 'Cas' ? 'cash' : 'bank'}${['BRI', 'BSI', 'BPD'].includes(v) ? ' bank-' + String(v).toLowerCase() : ''}">${esc(v)}</span>`;
  const noVch = masuk ? (next.no_bkm || '') : (next.no_bkk || '');

  cariSebelum('j-q');
  $('#content').innerHTML = `
    <div class="grid grid-4">
      ${masuk ? `
      <div class="stat saldo"><div class="stat-ico">💰</div><div class="stat-label">Total Pemasukan</div><div class="stat-value" style="font-size:19px">${fmt(total)}</div><div class="stat-sub">${jumlah} entry jurnal</div></div>
      <div class="stat"><div class="stat-ico">💵</div><div class="stat-label">Cas</div><div class="stat-value" style="font-size:19px">${fmt(per.Cas)}</div></div>
      <div class="stat"><div class="stat-ico">🏦</div><div class="stat-label">Transfer Bank</div><div class="stat-value" style="font-size:19px">${fmt(per.BRI + per.BSI + per.BPD)}</div><div class="stat-sub">BRI ${fmt(per.BRI)} · BSI ${fmt(per.BSI)} · BPD ${fmt(per.BPD)}</div></div>
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">BKM Tahun Ini</div><div class="stat-value">${(next.no_bkm || '').split('/').pop()}</div><div class="stat-sub">nomor berikutnya: ${esc(next.no_bkm || '-')}<br>jumlah kas masuk: <strong class="pos">${lapTahun && lapTahun.ringkas ? fmt(lapTahun.ringkas.masuk) : '-'}</strong></div></div>`
      : `
      <div class="stat saldo"><div class="stat-ico">💸</div><div class="stat-label">Total Pengeluaran</div><div class="stat-value" style="font-size:19px">${fmt(total)}</div><div class="stat-sub">${jumlah} entry jurnal</div></div>
      <div class="stat"><div class="stat-ico">💵</div><div class="stat-label">Cas</div><div class="stat-value" style="font-size:19px">${fmt(per.Cas)}</div></div>
      <div class="stat"><div class="stat-ico">🏦</div><div class="stat-label">Transfer Bank</div><div class="stat-value" style="font-size:19px">${fmt(per.BRI + per.BSI + per.BPD)}</div><div class="stat-sub">BRI ${fmt(per.BRI)} · BSI ${fmt(per.BSI)} · BPD ${fmt(per.BPD)}</div></div>
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">BKK Tahun Ini</div><div class="stat-value" id="j-bkk-v">${(next.no_bkk || '').split('/').pop()}</div><div class="stat-sub" id="j-bkk-s">nomor berikutnya: ${esc(next.no_bkk || '-')}${sumber0 ? '<br>seri kas khusus <strong>' + esc((next.no_bkk || '').split('/')[1] || '') + '</strong> (terpisah)' : ''}</div></div>`}
    </div>

    <div class="card mt">
      <div class="tabs" style="border:none;border-bottom:1px solid var(--border);padding-bottom:12px">
        <button class="tab ${masuk ? 'on' : ''}" data-arah="masuk">⬆ Kas Masuk (BKM)</button>
        <button class="tab ${!masuk ? 'on' : ''}" data-arah="keluar">⬇ Kas Keluar (BKK)</button>
      </div>
      ${hanyaEntry ? `<div class="flex" style="justify-content:flex-end;margin:-2px 0 8px">
        <button class="btn btn-gold" id="j-kw-terakhir" title="Cetak kwitansi penerimaan (BKM) terakhir diinput">🖨️ Cetak Kwitansi Terakhir</button>
      </div>` : `<div class="flex" style="justify-content:space-between;align-items:center;gap:8px;margin:-2px 0 10px">
        <span class="muted" style="font-size:12.5px">Riwayat jurnal ${masuk ? 'pemasukan' : 'pengeluaran'} — pencatatan kas baru lewat menu <strong>Entry Jurnal</strong>.</span>
        <a class="btn btn-gold btn-sm" href="#/entry-jurnal">✍️ Entry Kas</a>
      </div>`}
      ${hanyaEntry ? `
      <div class="preset-row" id="j-preset-row">
        <span class="muted">Kas khusus:</span>
        <button type="button" class="chip" data-preset="us">🪙 Uang Saku</button>
        <button type="button" class="chip" data-preset="tab">🏦 Tabungan</button>
        <button type="button" class="chip" data-preset="lain">📄 Tagihan Lain</button>
        <button type="button" class="chip" data-preset="">✕ Tanpa preset</button>
        <span class="muted" style="font-size:12px" id="j-preset-note"></span>
      </div>
      <div class="card-head"><h3 id="j-form-title">${masuk ? '✏️ Entry Kas Masuk' : '✏️ Entry Kas Keluar'}</h3><span class="muted">${masuk ? 'Centang tagihan santri yang belum terbayar (boleh lebih dari satu) — atau isi manual untuk nama di luar data santri' : 'Pilih akun pengeluaran + sumber dananya — nomor BKK otomatis (uang saku / tabungan / tagihan lain memakai seri terpisah)'}</span></div>
      <div class="card-pad">
        ${masuk ? `
        <div class="entry-grid entry-row">
          <div class="field"><label>Tanggal</label><input type="date" id="j-tgl" value="${f.tanggal || today()}"></div>
          <div class="field"><label>No BKM</label><input id="j-bkm" value="${esc(next.no_bkm || '')}" placeholder="otomatis"></div>
          <div class="field grow" id="j-f-nama"><label id="j-lbl-nama">Nama Santri / Manual</label>
            <input id="j-nama" list="dl-santri" placeholder="pilih dari data santri… atau ketik nama lain (donatur, dst)" autocomplete="off">
            <datalist id="dl-santri">${JSANTRI.map(s => `<option value="${esc(s.nama)}">${esc(s.kelas)}</option>`).join('')}</datalist>
            <datalist id="dl-kreditur">${JKREDITUR.map(k => `<option value="${esc(k.nama)}">${esc(k.catatan || 'kreditur terdaftar')}</option>`).join('')}</datalist>
          </div>
          <div class="field"><label>Kelas</label><input id="j-kelas" placeholder="-"></div>
          <div class="field" id="j-f-jenis-tagihan"><label>Jenis Tagihan</label><select id="j-tagihan"><option value="">— Tanpa tagihan —</option></select></div>
          <div class="field" id="j-f-akun"><label>Akun Pemasukan</label><select id="j-akun"><option value="">— Pilih akun —</option></select></div>
          <div class="field"><label>Jenis Transaksi</label><select id="j-jenis">
            <option>Cas</option><option>BRI</option><option>BSI</option><option>BPD</option>
          </select></div>
          <div class="field"><label>Nominal (Rp)</label><input type="number" id="j-nom" min="1" step="1000" placeholder="0"></div>
          <div class="field grow"><label>Keterangan</label><input id="j-ket" placeholder="mis. Setoran infak masjid (opsional) — tampil di daftar, kwitansi & laporan"></div>
          <div class="bukti-box bukti-inline" id="j-bukti-transfer" hidden>
            <div class="bukti-head"><strong>📷 Foto Bukti Transfer</strong><span class="hint">tampil di kwitansi BKM — pratinjau (klik foto untuk memperbesar), cetak &amp; PNG</span></div>
            <div class="upload-row">
              <img class="up-prev" id="j-bt-prev" hidden alt="bukti transfer">
              <input type="file" id="j-bt-file" accept="image/*" hidden>
              <button type="button" class="btn btn-sm" id="j-bt-pick">📁 Pilih foto transfer</button>
              <button type="button" class="btn btn-sm btn-danger" id="j-bt-del" hidden>✕ Hapus foto</button>
            </div>
            <span class="hint muted">Otomatis dimunculkan untuk transfer bank (BRI / BSI / BPD) — bukti transfer ikut tercetak pada kwitansi.</span>
          </div>
          <div class="field field-btn"><label>&nbsp;</label>
            <div class="flex">
              <button class="btn btn-primary" id="j-entry">✔ Entry</button>
              <button class="btn" id="j-batal" hidden>Batal</button>
            </div>
          </div>
        </div>
        <div class="tagihan-box" id="j-tagihan-box" hidden>
          <div class="tagihan-head">
            <strong id="j-tagihan-title">📋 Tagihan Belum Terbayar</strong>
            <span class="tagihan-tools">
              <label class="tagihan-all"><input type="checkbox" id="j-pilih-semua"> Pilih semua</label>
              <span class="tagihan-total" id="j-tagihan-total"></span>
              <button class="btn btn-sm btn-gold" id="j-generate" title="Kelola & buat tagihan iuran">⚙️ Generate</button>
            </span>
          </div>
          <div class="tagihan-list" id="j-tagihan-list"></div>
        </div>
        <div class="kaskus-row" id="j-kaskus-row" hidden>
          <span class="muted">Tambah ke keranjang:</span>
          <button type="button" class="chip" data-kk="Uang Saku">🪙 Setor Uang Saku</button>
          <button type="button" class="chip" data-kk="Tabungan">🏦 Setor Tabungan</button>
          <button type="button" class="chip" data-kk="Tagihan Lain-lain">📄 Setor Tagihan Lain</button>
        </div>
        <div class="keranjang-box" id="j-keranjang" hidden>
          <div class="keranjang-head">
            <strong>🧺 Keranjang Pembayaran <span class="muted" id="ker-nama"></span></strong>
            <span class="hint">draf tersimpan otomatis di browser — terhapus setelah Entry / dikosongkan</span>
          </div>
          <div class="keranjang-list" id="ker-list"></div>
          <div class="keranjang-foot">
            <span class="keranjang-total" id="ker-total"></span>
            <div class="flex">
              <button type="button" class="btn btn-primary" id="ker-entry">✔ Entry dari Keranjang</button>
              <button type="button" class="btn btn-sm" id="ker-kosong">🗑 Kosongkan</button>
            </div>
          </div>
        </div>
        <div class="wa-wali-row">
          <label class="wa-wali"><input type="checkbox" id="j-wa-wali">
            <span>📤 Kirim info pembayaran + gambar kwitansi ke WhatsApp wali <span class="muted">(No WA dari Data Santri) — otomatis setelah Entry sukses</span></span>
          </label>
        </div>
        <p class="hint muted" id="j-hint" style="margin-top:10px">Pilih nama santri untuk munculkan daftar tagihan yang belum terbayar — atau langsung isi nominal & akun untuk kas masuk manual.</p>`
        : `
        <div class="entry-grid entry-row">
          <div class="field"><label>Tanggal</label><input type="date" id="j-tgl" value="${f.tanggal || today()}"></div>
          <div class="field"><label>No BKK</label><input id="j-bkk" value="${esc(next.no_bkk || '')}" placeholder="otomatis"></div>
          <div class="field grow" id="j-f-nama-k" hidden><label id="j-lbl-nama-k">Nama Santri</label>
            <input id="j-nama" list="dl-santri-k" placeholder="pilih nama santri dari data…" autocomplete="off">
            <datalist id="dl-santri-k">${JSANTRI.map(s => `<option value="${esc(s.nama)}">${esc(s.kelas)}</option>`).join('')}</datalist>
            <datalist id="dl-kreditur">${JKREDITUR.map(k => `<option value="${esc(k.nama)}">${esc(k.catatan || 'kreditur terdaftar')}</option>`).join('')}</datalist>
            <span class="hint muted" id="j-saldo-k"></span>
          </div>
          <div class="field grow"><label>Akun Pengeluaran</label><select id="j-akun"><option value="">— Pilih akun pengeluaran —</option></select></div>
          <div class="field grow"><label>Kas Keluar dari Akun Pemasukan</label><select id="j-sumber"><option value="">— Pilih sumber dana —</option></select></div>
          <div class="field"><label>Nominal (Rp)</label><input type="number" id="j-nom" min="1" step="1000" placeholder="0"></div>
          <div class="field grow"><label>Dibayarkan kepada</label><input id="j-dibayar" placeholder="diketik manual — tampil di kwitansi BKK"></div>
          <div class="field grow"><label>Keterangan</label><input id="j-ket" placeholder="mis. Listrik aula November"></div>
          <div class="field field-btn"><label>&nbsp;</label>
            <div class="flex">
              <button class="btn btn-primary" id="j-entry">✔ Entry</button>
              <button class="btn" id="j-batal" hidden>Batal</button>
            </div>
          </div>
        </div>
        <div class="bukti-box" id="j-bukti-keluar">
          <div class="bukti-grid">
            <div class="bukti-col">
              <strong>📷 Foto Nota</strong>
              <div class="upload-row">
                <img class="up-prev" id="j-nt-prev" hidden alt="foto nota">
                <input type="file" id="j-nt-file" accept="image/*" hidden>
                <button type="button" class="btn btn-sm" id="j-nt-pick">📁 Pilih foto nota</button>
                <button type="button" class="btn btn-sm btn-danger" id="j-nt-del" hidden>✕ Hapus</button>
              </div>
              <span class="hint muted">Nota / str pembayaran — dicetak pada kwitansi BKK; klik pratinjau untuk memperbesar.</span>
            </div>
            <div class="bukti-col">
              <strong>✍️ Tanda Tangan Penerima <span class="muted">(bila tanpa nota)</span></strong>
              <div class="upload-row">
                <img class="up-prev ttd" id="j-ttd-prev" hidden alt="tanda tangan penerima">
                <button type="button" class="btn btn-sm" id="j-ttd-open">✍️ Buat Tanda Tangan</button>
                <button type="button" class="btn btn-sm btn-danger" id="j-ttd-del" hidden>✕ Hapus</button>
              </div>
              <span class="hint muted">Ditandatangani langsung di layar (canvas) — tampil pada kolom penerima kwitansi BKK.</span>
            </div>
          </div>
        </div>
        <p class="hint muted" id="j-hint" style="margin-top:10px">Semua kas keluar dicatat sebagai <strong>Cas</strong> (tunai) — <strong>sumber dana</strong> hanya menentukan akun pemasukan yang berkurang; kas &amp; laporan ikut menyesuaikan.</p>`}
      </div>` : ''}
    </div>

    ${hanyaEntry ? '' : `
    <div class="filters card card-pad mt">
      <div class="field grow"><label>Cari</label><input id="j-q" value="${esc(f.q)}" placeholder="nama, No BKM/BKK, akun, atau keterangan…"></div>
      <div class="field"><label>Dari</label><input type="date" id="j-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="j-sampai" value="${f.sampai}"></div>
      <div class="field"><label>Jenis Transaksi</label><select id="j-fjenis">
        <option value="semua">Semua</option>
        ${['Cas', 'BRI', 'BSI', 'BPD'].map(v => `<option ${f.jenis_transaksi === v ? 'selected' : ''}>${v}</option>`).join('')}
      </select></div>
      <button class="btn" id="j-reset">Reset</button>
      <button class="btn btn-gold" id="j-ke-iuran2">⚙️ Generate Tagihan</button>
      <button class="btn" id="j-ke-kwitansi">🧾 Kwitansi</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>${masuk ? 'Jurnal Pemasukan' : 'Jurnal Pengeluaran'} (${list.length})</h3><span class="muted">Edit / hapus lewat kolom aksi — kas otomatis menyesuaikan</span></div>
      <div class="table-wrap">
        ${list.length ? `<table>
          <thead><tr>${masuk
            ? `<th>Tanggal</th><th>No BKM</th><th>Nama</th><th>Kelas</th><th>Jenis Tagihan</th><th>Akun</th><th>Jenis Transaksi</th><th class="num">Nominal</th><th></th>`
            : `<th>Tanggal</th><th>No BKK</th><th>Akun Pengeluaran</th><th>Sumber Dana</th><th>Keterangan</th><th>Jenis Transaksi</th><th class="num">Nominal</th><th></th>`}</tr></thead>
          <tbody>${list.map(j => masuk ? `
            <tr>
              <td class="nowrap">${tglLabel(j.tanggal)}</td>
              <td class="nowrap"><strong>${esc(j.no_bkm)}</strong></td>
              <td>${esc(j.nama)}</td>
              <td>${esc(j.kelas || '-')}</td>
              <td>${j.label_tagihan ? esc(j.label_tagihan) : '<span class="muted">Tanpa tagihan</span>'}${j.keterangan ? `<br><small class="muted">💬 ${esc(j.keterangan)}</small>` : ''}</td>
              <td>${j.akun ? esc(j.akun) : '<span class="muted">—</span>'}</td>
              <td>${badgeJenis(j.jenis_transaksi)}${j.bukti_transfer ? ' <span class="bukti-mark" title="Ada foto bukti transfer">📷</span>' : ''}</td>
              <td class="num pos">${fmt(j.nominal)}</td>
              <td class="actions">
                <button class="btn btn-sm" data-jedit="${j.id}">Edit</button>
                <button class="btn btn-sm btn-danger" data-jdel="${j.id}">Hapus</button>
              </td>
            </tr>` : `
            <tr>
              <td class="nowrap">${tglLabel(j.tanggal)}</td>
              <td class="nowrap"><strong>${esc(j.no_bkk || '-')}</strong></td>
              <td>${esc(j.akun || '-')}</td>
              <td>${esc(j.sumber_dana || '-')}</td>
              <td>${esc(j.keterangan || '-')}${j.dibayarkan ? `<br><small class="muted">→ Dibayarkan ke ${esc(j.dibayarkan)}</small>` : ''}${j.nama ? `<br><small class="muted">👤 ${esc(j.nama)}${j.kelas ? ' · ' + esc(j.kelas) : ''}</small>` : ''}${j.bukti_nota || j.ttd_penerima ? `<br><small class="muted" title="${j.bukti_nota ? 'Foto nota' : ''}${j.bukti_nota && j.ttd_penerima ? ' & ' : ''}${j.ttd_penerima ? 'tanda tangan penerima' : ''}">${j.bukti_nota ? '📷 foto nota' : ''}${j.bukti_nota && j.ttd_penerima ? ' · ' : ''}${j.ttd_penerima ? '✍️ ttd penerima' : ''}</small>` : ''}</td>
              <td>${badgeJenis(j.jenis_transaksi)}</td>
              <td class="num neg">${fmt(j.nominal)}</td>
              <td class="actions">
                ${jurnalKasKhusus(j) ? '' : `<button class="btn btn-sm btn-gold" data-jkw="${j.id}" title="Pratinjau & cetak kwitansi BKK">🧾 Kwitansi</button>`}
                <button class="btn btn-sm" data-jedit="${j.id}">Edit</button>
                <button class="btn btn-sm btn-danger" data-jdel="${j.id}">Hapus</button>
              </td>
            </tr>`).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)"><td colspan="${masuk ? 7 : 6}"><strong>Total</strong></td><td class="num"><strong>${fmt(total)}</strong></td><td></td></tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">📒</div><p>Belum ada jurnal ${masuk ? 'pemasukan' : 'pengeluaran'} pada filter ini.</p></div>`}
      </div>
    </div>`}`;

  /* --- aksi form --- */
  const bKwTerakhir = $('#j-kw-terakhir');
  if (bKwTerakhir) bKwTerakhir.onclick = cetakKwitansiTerakhir;
  $$('[data-arah]').forEach(b => b.onclick = () => {
    if (f.arah === b.dataset.arah) return;
    JEDIT = null; JCUR = null;
    STATE.jurnal.arah = b.dataset.arah;
    $$('#content .tab[data-arah]').forEach(t => t.classList.toggle('on', t === b));   // umpan balik instan
    pageJurnal();
  });

  /* cocokkan nama santri: persis → awalan → mengandung (unik) — dipakai arah masuk & keluar */
  const cocokSantri = (v) => {
    v = String(v || '').trim().toLowerCase();
    if (!v) return null;
    const n = (x) => String(x || '').trim().toLowerCase();
    const persis = JSANTRI.find(x => n(x.nama) === v);
    if (persis) return persis;
    const awal = JSANTRI.filter(x => n(x.nama).startsWith(v));
    if (awal.length === 1) return awal[0];
    const isi = JSANTRI.filter(x => n(x.nama).includes(v));
    return isi.length === 1 ? isi[0] : null;
  };

  if (!hanyaEntry) {
    /* mode riwayat (menu Jurnal Kas) — form tidak dirender, seluruh setup form dilewati */
  } else if (masuk) {
    JPILIH = new Set(); JKASKUS = []; JTAGIHAN = []; JNANTI = []; JLUNAS = 0; JEMPTY = ''; JNOM_OVR = {};
    if (!JEDIT) JNOM_AUTO = false;
    jurnalAkunSelect('masuk', '');
    if (!JEDIT) jurnalPasangPreset('masuk');
    jurnalToggleKreditur();
    /* foto bukti transfer — tampil utk jenis transaksi bank */
    buktiPasangFile('j-bt-pick', 'j-bt-file', 'j-bt-prev', 'j-bt-del', 'transfer');
    const selJenisM = $('#j-jenis');
    if (selJenisM) selJenisM.onchange = buktiTampilTransfer;
    buktiTampilTransfer();
    const boxEl  = $('#j-tagihan-box');
    const listEl = $('#j-tagihan-list');
    /* nominal efektif satu tagihan di keranjang: hasil edit manual (JNOM_OVR) bila valid,
       else nilai tampil (angsuran bulan berjalan) — batas maks tetap sisa riil */
    const nomTagihan = (t) => {
      const sisa = Number(t.sisa) || 0;
      const dasar = tampilSisa(t) || sisa;
      const o = Number(JNOM_OVR[t.id]);
      if (JNOM_OVR[t.id] === undefined || !(o > 0)) return dasar;
      return Math.min(o, sisa);
    };
    const totalPilih = () => JTAGIHAN.filter(t => JPILIH.has(t.id)).reduce((a, t) => a + nomTagihan(t), 0);
    const totalKer = () => totalPilih() + JKASKUS.reduce((a, x) => a + (Number(x.nominal) || 0), 0);

    const jurnalHint = () => {
      if (jurnalAkunKreditur()) {
        $('#j-hint').innerHTML = `Mode <strong>Kreditur</strong> — nama yang diisi tercatat pada <a href="#/kreditur">laporan Kreditur</a> (akun <strong>${esc(jurnalAkunKreditur())}</strong>). Pilih dari daftar kreditur atau ketik nama baru; nominal diisi manual.`;
      } else if (JPILIH.size > 0 || JKASKUS.length) {
        const bagian = [];
        if (JPILIH.size) bagian.push(`<strong>${JPILIH.size} tagihan</strong>`);
        if (JKASKUS.length) bagian.push(`<strong>${JKASKUS.length} kas khusus</strong>`);
        $('#j-hint').innerHTML = `✔ ${bagian.join(' + ')} dipilih — total <strong>${fmt(totalKer())}</strong>. <strong>Nominal tiap tagihan bisa diedit</strong> di kerangjang bila bayar sebagian (cicil). Akun tiap tagihan otomatis mengikuti jenis tagihannya; setoran kas khusus masuk ke akunnya sendiri. Klik <strong>Entry</strong> untuk menerbitkan <strong>satu nomor BKM</strong> & menandai tagihan terbayar.`;
      } else if (JCUR) {
        $('#j-hint').innerHTML = `Centang tagihan di atas untuk entry sekaligus (boleh lebih dari satu), atau isi <strong>Jenis Tagihan</strong> + nominal untuk satu per satu. Nama di luar data santri juga tetap bisa.`;
      } else {
        const v = $('#j-nama').value.trim();
        $('#j-hint').textContent = v ? 'Nama tidak ada di data santri — kas masuk manual: isi nominal & akun, lalu Entry.' : '';
      }
    };

    const renderKeranjang = () => {
      const box = $('#j-keranjang'); if (!box) return;
      /* preset kas khusus (uang saku/tabungan/tagihan lain): draf tagihan iuran tidak disentuh */
      if (STATE.jurnal.preset) { box.hidden = true; return; }
      const k = keranjangSimpan();
      if (!k) { box.hidden = true; return; }
      box.hidden = false;
      const nm = $('#ker-nama');
      if (nm) nm.textContent = '— ' + k.nama + (k.kelas ? ' • ' + k.kelas : '');
      const list = $('#ker-list');
      if (list) {
        const kkHtml = (k.kaskus || []).map((i, idx) => `
          <div class="ker-item ker-kk">
            <span class="ker-label">🪙 Setor ${esc(i.akun)}</span>
            <span class="ker-nom">${fmt(i.nominal)}</span>
            <button type="button" class="ker-hapus" data-kkidx="${idx}" title="Buang dari keranjang">✕</button>
          </div>`).join('');
        const tagHtml = k.items.map(i => {
          const sisa = Number(i.sisa) || 0;
          const tFresh = JTAGIHAN.find(x => x.id === i.id);
          const tampil = tFresh ? tampilSisa(tFresh)
            : (i.tampil !== undefined && i.tampil !== null ? Number(i.tampil) : sisa);
          const def = tampil > 0 ? tampil : sisa;
          const ovr = (i.nom !== null && i.nom !== undefined && Number(i.nom) > 0) ? Number(i.nom) : null;
          const val = ovr !== null ? ovr : def;
          const beda = ovr !== null && ovr !== def;
          return `
          <div class="ker-item${beda ? ' ker-ubah' : ''}">
            <span class="ker-label">${esc(i.label)} <span class="ker-sisa"${beda ? '' : ' hidden'}>sisa ${fmt(sisa)}</span></span>
            <span class="ker-nom">
              <input type="number" class="ker-nom-in${beda ? ' diubah' : ''}" data-tid="${esc(i.id)}"
                value="${val}" min="1" max="${sisa}" step="1000" inputmode="numeric"
                title="Nominal dibayar — boleh kurang dari sisa tagihan (cicil), maks ${fmt(sisa)}">
            </span>
            <button type="button" class="ker-hapus" data-tid="${esc(i.id)}" title="Buang dari keranjang">✕</button>
          </div>`;
        }).join('');
        list.innerHTML = tagHtml + kkHtml;
        $$('#ker-list .ker-hapus[data-tid]').forEach(b => b.onclick = () => {
          const tid = b.dataset.tid;
          const cb = $$('#j-tagihan-list input[type="checkbox"]').find(c => c.dataset.tid === tid);
          if (cb) { cb.click(); return; }
          JPILIH.delete(tid);      /* tagihan sudah tidak ada di daftar (mis. lunas) */
          delete JNOM_OVR[tid];
          renderTagihan();
          sinkronMode();
        });
        $$('#ker-list .ker-hapus[data-kkidx]').forEach(b => b.onclick = () => {
          JKASKUS.splice(Number(b.dataset.kkidx), 1);
          renderKeranjang();
          sinkronMode();
        });
        /* edit nominal per tagihan (cicil) — simpan override, perbarui total tanpa render ulang
           supaya fokus/kursor di input tidak hilang */
        $$('#ker-list .ker-nom-in').forEach(inp => {
          const tid = inp.dataset.tid;
          const t = JTAGIHAN.find(x => x.id === tid);
          const sisa = t ? (Number(t.sisa) || 0) : 0;
          const def = t ? (tampilSisa(t) || sisa) : 0;
          const tandai = (beda) => {
            inp.classList.toggle('diubah', beda);
            const item = inp.closest('.ker-item');
            if (item) item.classList.toggle('ker-ubah', beda);
            const badge = item && item.querySelector('.ker-sisa');
            if (badge) badge.hidden = !beda;
          };
          const terap = () => {
            const v = Number(inp.value);
            /* simpan sbg override bila berbeda dari nilai tampil & masih dalam sisa riil */
            const ubah = v > 0 && v <= sisa && v !== def;
            if (ubah) JNOM_OVR[tid] = v; else delete JNOM_OVR[tid];
            tandai(JNOM_OVR[tid] !== undefined);
            keranjangSimpan();     /* draf ikut menyimpan nominal hasil edit */
            renderTagihan();       /* daftar tagihan ikut menampilkan nominal cicil */
            perbaruiTotalKer();
          };
          inp.oninput = terap;
          inp.onchange = terap;
          inp.onblur = () => {
            /* nilai kosong / nol / > sisa → kembalikan ke nilai tampil */
            const v = Number(inp.value);
            if (!(v > 0) || v > sisa) { inp.value = def; delete JNOM_OVR[tid]; tandai(false); keranjangSimpan(); renderTagihan(); perbaruiTotalKer(); }
          };
        });
      }
      perbaruiTotalKer();
      const bEntry = $('#ker-entry');
      if (bEntry) bEntry.disabled = false;
    };

    /* total keranjang (tagihan dgn nominal edit + kas khusus) — dipakai renderKeranjang & saat user mengetik */
    const perbaruiTotalKer = () => {
      const nilai = totalKer();
      const nT = JPILIH.size, nKk = JKASKUS.length;
      const tot = $('#ker-total');
      if (tot) tot.innerHTML = `<strong>${nT} tagihan${nKk ? ` + ${nKk} kas khusus` : ''}</strong> • total <strong class="pos">${fmt(nilai)}</strong>`;
      const nom = $('#j-nom');
      if (nom && nom.readOnly) { nom.value = nilai; JNOM_AUTO = true; }
      const tt = $('#j-tagihan-total');
      if (tt && nT) tt.textContent = `${nT} tagihan • ${fmt(totalPilih())}`;
      jurnalHint();
    };

    const sinkronMode = () => {
      const n = JPILIH.size;
      const nKk = JKASKUS.length;
      const adaKer = n > 0 || nKk > 0;
      const fld = $('#j-f-jenis-tagihan');
      if (fld) fld.hidden = adaKer || !!STATE.jurnal.preset || !!jurnalAkunKreditur();
      /* preset kas khusus tidak relevan selama keranjang berisi item */
      $$('#j-preset-row .chip').forEach(c => { c.disabled = adaKer && (c.dataset.preset || '') !== ''; });
      const kkRow = $('#j-kaskus-row');
      if (kkRow) kkRow.hidden = !JCUR || !!STATE.jurnal.preset || !!JEDIT;
      $('#j-nom').readOnly = adaKer;
      if (adaKer) { $('#j-nom').value = totalKer(); JNOM_AUTO = true; }
      const tt = $('#j-tagihan-total');
      if (tt) tt.textContent = n ? `${n} tagihan • ${fmt(totalPilih())}` : (JTAGIHAN.length ? `${JTAGIHAN.length} tagihan tersedia` : '');
      const all = $('#j-pilih-semua');
      if (all) {
        all.checked = JTAGIHAN.length > 0 && n === JTAGIHAN.length;
        all.indeterminate = n > 0 && n < JTAGIHAN.length;
      }
      renderKeranjang();
      jurnalHint();
    };
    JSINKRON = sinkronMode;   /* sinkronMode berblok di cabang kas masuk — diekspor utk handler akun */

    const renderTagihan = () => {
      const item = (t, nanti) => {
        /* nominal sudah diedit di keranjang → tampilkan nilai efektif + nilai default dicoret;
           nilai default = angsuran bulan berjalan (tampil_sisa), bukan total sisa */
        const sisa = Number(t.sisa) || 0;
        const dasar = tampilSisa(t) || sisa;
        const o = Number(JNOM_OVR[t.id]);
        const ubah = !nanti && JNOM_OVR[t.id] !== undefined && o > 0;
        return `
        <label class="tagihan-item${nanti ? ' ti-nanti' : ''}${ubah ? ' ti-cicil' : ''}">
          ${nanti ? '' : `<input type="checkbox" data-tid="${esc(t.id)}" ${JPILIH.has(t.id) ? 'checked' : ''}>`}
          <span class="ti-periode">${periodeLabel(t.periode)}</span>
          <span class="ti-nama">${esc(t.jenis)}${t.status === 'sebagian' ? ' <span class="badge sebagian" style="font-size:10px">Sebagian</span>' : ''}${ubah ? ' <span class="badge" style="font-size:10px;background:#fef9c3;color:#854d0e">Cicil</span>' : ''}${nanti ? ' <span class="badge cuti" style="font-size:10px">Berikutnya</span>' : ''}</span>
          <span class="ti-nilai">${ubah ? `<s class="ti-sisa">${fmt(dasar)}</s> ${fmt(o)}` : fmt(dasar)}</span>
        </label>`;
      };
      if (!JTAGIHAN.length && !JNANTI.length) {
        if (JEMPTY === 'buat') {
          listEl.innerHTML = `<div class="tagihan-empty">Belum ada tagihan untuk santri ini.<br>
            <button class="btn btn-sm btn-primary" id="j-ke-iuran" style="margin-top:9px">⚙️ Buat Tagihan (Generate)</button></div>`;
          const b = $('#j-ke-iuran');
          if (b) b.onclick = bukaGenerate;
        } else {
          listEl.innerHTML = `<div class="tagihan-empty">${JEMPTY || `Tidak ada tagihan belum terbayar untuk santri ini.`}</div>`;
        }
        return;
      }
      listEl.innerHTML =
        (JTAGIHAN.length
          ? JTAGIHAN.map(t => item(t, false)).join('')
          : `<div class="tagihan-empty">Belum ada tagihan jatuh tempo s/d ${periodeLabel(thisMonth())}.</div>`)
        + (JNANTI.length
          ? `<div class="tagihan-next">⏱ Periode berikutnya — belum bisa di-entry sekarang:</div>` + JNANTI.map(t => item(t, true)).join('')
          : '');
      $$('#j-tagihan-list input[type="checkbox"]').forEach(c => c.onchange = () => {
        if (c.checked) JPILIH.add(c.dataset.tid);
        else { JPILIH.delete(c.dataset.tid); delete JNOM_OVR[c.dataset.tid]; }
        sinkronMode();
      });
    };

    $('#j-pilih-semua').onchange = (e) => {
      if (e.target.checked) JTAGIHAN.forEach(t => JPILIH.add(t.id));
      else { JPILIH.clear(); JNOM_OVR = {}; }
      renderTagihan();
      sinkronMode();
    };

    /* cocokkan nama: persis → awalan → mengandung (unik) */
    let jNamaT;
    const jurnalNamaPick = async () => {
      const el = $('#j-nama'); if (!el) return;
      /* mode kreditur (akun Hutang): nama bukan santri — jangan tawarkan tagihan iuran */
      if (jurnalAkunKreditur()) {
        JCUR = null;
        JPILIH = new Set(); JKASKUS = []; JTAGIHAN = []; JNANTI = []; JNOM_OVR = {};
        if (boxEl) boxEl.hidden = true;
        jurnalTagihanSelect(null, null);
        if (!JEDIT) isiNomOtomatis('');
        sinkronMode();
        return;
      }
      const s = cocokSantri(el.value);
      /* keranjang berisi santri lain → tanya dulu sebelum dibuang */
      const kerAwal = keranjangMuat();
      const idLama = JCUR ? String(JCUR.id) : (kerAwal ? String(kerAwal.santri_id) : '');
      if (!JEDIT && s && kerAwal && idLama && String(s.id) !== idLama) {
        const nKer = kerAwal.items.length + ((kerAwal.kaskus || []).length);
        const ok = confirm(`🧺 Keranjang berisi ${nKer} item untuk "${kerAwal.nama}".\nGanti santri & buang isi keranjang?`);
        if (!ok) { el.value = kerAwal.nama; return jurnalNamaPick(); }
        keranjangHapus();
      }
      JCUR = s || null;
      JPILIH = new Set(); JKASKUS = []; JTAGIHAN = []; JNANTI = []; JNOM_OVR = {};
      if (boxEl) boxEl.hidden = true;
      /* kas khusus (uang saku/tabungan/tagihan lain): tagihan iuran tidak relevan —
         kelas & santri_id tetap terisi, tapi daftar tagihan & Jenis Tagihan tidak dimunculkan */
      if (STATE.jurnal.preset) {
        if (s) $('#j-kelas').value = s.kelas || '';
        jurnalTagihanSelect(null, null);
        sinkronMode();
        return;
      }
      if (s) {
        $('#j-kelas').value = s.kelas || '';
        if (!JEDIT) {
          JEMPTY = ''; JLUNAS = 0;
          try {
            const r = await API.get('/api/tagihan?' + new URLSearchParams({ santri_id: s.id }));
            if (JCUR !== s) return; // nama sudah diganti lagi
            const semua = Array.isArray(r) ? r : [];
            const belum = semua.filter(t => Number(t.sisa) > 0)
              .sort((a, b) => String(a.periode).localeCompare(String(b.periode)));
            JTAGIHAN = belum.filter(t => String(t.periode) <= thisMonth());
            JNANTI   = belum.filter(t => String(t.periode) > thisMonth());
            JLUNAS   = semua.length - belum.length;
            if (!belum.length) {
              if (semua.length) {
                const tot = semua.reduce((a, t) => a + (Number(t.nominal) || 0), 0);
                JEMPTY = `✅ Semua tagihan santri ini sudah lunas — ${semua.length} tagihan, total ${fmt(tot)}.`;
              } else {
                JEMPTY = 'buat';
                try {
                  const sem2 = await API.get('/api/tagihan');
                  if (JCUR !== s) return;
                  const nm = String(s.nama).trim().toLowerCase();
                  const mirip = (Array.isArray(sem2) ? sem2 : []).filter(t => String(t.nama_santri || '').trim().toLowerCase() === nm);
                  if (mirip.length) {
                    JEMPTY = `⚠️ Ditemukan ${mirip.length} tagihan bernama <strong>${esc(s.nama)}</strong> tetapi tercatat pada <strong>santri lain</strong> (santri_id berbeda) — kemungkinan ada santri bernama sama. Periksa menu Data Santri / Iuran Santri.`;
                  }
                } catch (e) {}
              }
            }
          } catch (e) { JTAGIHAN = []; JNANTI = []; JEMPTY = ''; }
          /* pulihkan draf keranjang utk santri ini (tagihan yg sudah lunas dibuang otomatis) */
          const kerK = keranjangMuat();
          if (kerK && String(kerK.santri_id) === String(s.id)) {
            const ada = new Set(JTAGIHAN.map(t => t.id));
            JPILIH = new Set((kerK.items || []).map(i => i.id).filter(id => ada.has(id)));
            /* nominal hasil edit (cicil) ikut dipulihkan dari draf */
            JNOM_OVR = {};
            (kerK.items || []).forEach(i => {
              const n = Number(i.nom);
              if (i.nom !== null && i.nom !== undefined && n > 0 && ada.has(i.id)) JNOM_OVR[i.id] = n;
            });
            JKASKUS = Array.isArray(kerK.kaskus)
              ? kerK.kaskus.filter(x => x && x.akun && Number(x.nominal) > 0).map(x => ({ akun: String(x.akun), nominal: Number(x.nominal) }))
              : [];
            const hilang = (kerK.items || []).length - JPILIH.size;
            if (hilang > 0) toast(`${hilang} tagihan di keranjang tidak berlaku lagi (sudah terbayar) & dibuang`);
          }
          $('#j-tagihan-title').textContent = `📋 Tagihan Belum Terbayar s/d ${periodeLabel(thisMonth())}` +
            (JNANTI.length ? ` (+${JNANTI.length} periode berikutnya)` : '') +
            (JLUNAS ? ` • ${JLUNAS} sudah lunas` : '');
          if (boxEl) boxEl.hidden = false;
          renderTagihan();
        }
        jurnalTagihanSelect(s, null);
        const first = allJenisOpsi(s, JCUSTOM).find(o => o.nilai > 0);
        if (first) {
          $('#j-tagihan').value = first.key;
          isiNomOtomatis(first.nilai);
          const a = akunDariTagihanJS(first.key, JCUSTOM);
          if (a && !STATE.jurnal.preset) $('#j-akun').value = a;
        } else {
          isiNomOtomatis('');
        }
      } else {
        jurnalTagihanSelect(null, null);
        if (!JEDIT) isiNomOtomatis('');
      }
      sinkronMode();
    };

    $('#j-nama').onchange = jurnalNamaPick;
    const genHead = $('#j-generate');
    if (genHead) genHead.onclick = bukaGenerate;
    /* sebagian browser hanya mengirim 'input' saat memilih dari datalist — jadi pasang juga */
    if (!JEDIT) $('#j-nama').oninput = () => { clearTimeout(jNamaT); jNamaT = setTimeout(jurnalNamaPick, 250); };
    /* nominal yang diketik user ditandai manual — tidak boleh ditimpa auto-fill tagihan */
    $('#j-nom').oninput = () => { JNOM_AUTO = false; };

    $('#j-tagihan').onchange = () => {
      if (JPILIH.size > 0) return;
      const key = $('#j-tagihan').value;
      if (JCUR && key) isiNomOtomatis(nilaiSantri(JCUR, key));
      const a = akunDariTagihanJS(key, JCUSTOM);
      if (a && !STATE.jurnal.preset) $('#j-akun').value = a;
      jurnalToggleKreditur();
    };

    /* sakelar kirim info + kwitansi ke WA wali — pilihan diingat di browser */
    const cbWa = $('#j-wa-wali');
    if (cbWa) { cbWa.checked = waWaliAktif(); cbWa.onchange = () => waWaliSimpan(cbWa.checked); }

    /* tombol keranjang: Entry memakai alur entry biasa (satu nomor BKM) */
    const bKerEntry = $('#ker-entry');
    if (bKerEntry) bKerEntry.onclick = () => $('#j-entry').click();
    const bKerKosong = $('#ker-kosong');
    if (bKerKosong) bKerKosong.onclick = () => {
      if (!JPILIH.size && !JKASKUS.length && !keranjangMuat()) return;
      if (!confirm('Kosongkan keranjang pembayaran?')) return;
      JPILIH.clear();
      JKASKUS = [];
      JNOM_OVR = {};
      keranjangHapus();
      const all = $('#j-pilih-semua'); if (all) all.checked = false;
      renderTagihan();
      sinkronMode();
    };

    /* setoran kas khusus (uang saku/tabungan/tagihan lain) sebagai item keranjang */
    $$('#j-kaskus-row .chip').forEach(c => c.onclick = () => {
      const akun = c.dataset.kk;
      if (STATE.jurnal.preset || !JCUR) return toast('Pilih nama santri dulu', 'error');
      openModal('🪙 Setor ' + akun, `
        <div class="field"><label>Nominal Setor (Rp)</label>
          <input type="number" id="kk-nom" min="1" step="1000" placeholder="0" style="width:100%"></div>
        <p class="muted" style="font-size:12px;margin:8px 0 0">Menambah saldo <strong>${esc(akun)}</strong> milik <strong>${esc(JCUR.nama)}</strong> — masuk keranjang & jadi satu nomor BKM dengan tagihan iuran.</p>`,
        `<button class="btn" id="kk-batal">Batal</button><button class="btn btn-primary" id="kk-ok">✔ Tambah ke Keranjang</button>`);
      const batal = $('#kk-batal'); if (batal) batal.onclick = closeModal;
      const ok = () => {
        const v = Number($('#kk-nom').value);
        if (!(v > 0)) return toast('Nominal harus lebih dari 0', 'error');
        JKASKUS.push({ akun, nominal: v });
        closeModal();
        sinkronMode();
        toast(`Setor ${akun} ${fmt(v)} masuk keranjang`);
      };
      const okBtn = $('#kk-ok'); if (okBtn) okBtn.onclick = ok;
      const inp = $('#kk-nom');
      if (inp) { inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } }; inp.focus(); }
    });

    /* pulihkan draf sesi sebelumnya — nama santri & tagihan terpilih kembali otomatis */
    if (!JEDIT) {
      const kerDraf = keranjangMuat();
      if (kerDraf) {
        $('#j-nama').value = kerDraf.nama;
        $('#j-kelas').value = kerDraf.kelas || '';
        jurnalNamaPick();
      }
    }

    $('#j-entry').onclick = async () => {
      const nama = $('#j-nama').value.trim();
      const cocok = cocokSantri(nama);
      const base = {
        arah: 'masuk',
        tanggal: $('#j-tgl').value,
        nama,
        santri_id: cocok ? cocok.id : '',
        kelas: $('#j-kelas').value.trim(),
        keterangan: $('#j-ket').value.trim(),
        jenis_transaksi: $('#j-jenis').value
      };
      const tunggal = Object.assign({}, base, {
        no_bkm: $('#j-bkm').value.trim(),
        tagihan_jenis: $('#j-tagihan').value || '',
        akun: $('#j-akun').value || '',
        nominal: Number($('#j-nom').value)
      });
      buktiKePayload(tunggal, 'transfer', 'bukti_transfer_b64', 'hapus_bukti_transfer');

      if (JEDIT) {
        if (!tunggal.tanggal || !tunggal.nama || !(tunggal.nominal > 0)) return toast('Tanggal, nama & nominal wajib diisi', 'error');
        try {
          await API.put('/api/jurnal/' + JEDIT, tunggal);
          toast('Jurnal diperbarui — kas ikut disesuaikan');
        } catch (e) { return toast(e.message, 'error'); }
        JEDIT = null; refreshSaldo(); pageJurnal(); return;
      }

      if (JPILIH.size > 0 || JKASKUS.length > 0) {
        const dipilih = JTAGIHAN.filter(t => JPILIH.has(t.id));
        const kaskus = JKASKUS.map(x => ({ akun: x.akun, nominal: Number(x.nominal) }));
        if (kaskus.some(k => !(k.nominal > 0))) return toast('Nominal kas khusus harus > 0', 'error');
        /* nominal per tagihan: hasil edit manual (cicil) bila ada, else nilai tampil
           (angsuran bulan berjalan) — server menolak melebihi sisa riil */
        const items = dipilih.map(t => {
          const o = Number(JNOM_OVR[t.id]);
          const sisaT = Number(t.sisa) || 0;
          const nom = (JNOM_OVR[t.id] !== undefined && o > 0) ? Math.min(o, sisaT) : (tampilSisa(t) || sisaT);
          return { tagihan_id: t.id, nominal: nom };
        });
        if (items.some(i => !(i.nominal > 0))) return toast('Nominal tiap tagihan harus > 0', 'error');
        const payload = Object.assign({}, base, {
          items,
          kaskus,
          santri_id: (dipilih[0] && dipilih[0].santri_id) || (cocok ? cocok.id : ''),
          akun: $('#j-akun').value || ''
        });
        buktiKePayload(payload, 'transfer', 'bukti_transfer_b64', 'hapus_bukti_transfer');
        if (!payload.tanggal || !payload.nama) return toast('Tanggal & nama wajib diisi', 'error');
        let r = null;
        try {
          r = await API.post('/api/jurnal', payload);
          const nT = JPILIH.size, nK = kaskus.length;
          toast((nT ? `${nT} tagihan` : '') + (nT && nK ? ' + ' : '') + (nK ? `${nK} kas khusus` : '') + ` tercatat — total ${fmt(r.total)}`);
          STATE.jurnal.tanggal = payload.tanggal;
        } catch (e) { return toast(e.message, 'error'); }
        const noBkmMasuk = (Array.isArray(r.jurnal) && r.jurnal[0] && r.jurnal[0].no_bkm) || '';
        JPILIH = new Set(); JTAGIHAN = []; JKASKUS = []; JNOM_OVR = {};
        keranjangHapus();          /* draf selesai — entry sudah jadi satu BKM */
        refreshSaldo(); pageJurnal();
        if (noBkmMasuk) kirimInfoWaWali(noBkmMasuk, payload.nama);
        return;
      }

      if (!tunggal.tanggal || !tunggal.nama || !(tunggal.nominal > 0)) return toast('Tanggal, nama & nominal wajib diisi', 'error');
      let rT = null;
      try {
        rT = await API.post('/api/jurnal', tunggal);
        toast('Entry tersimpan ke jurnal & kas');
        STATE.jurnal.tanggal = tunggal.tanggal;
      } catch (e) { return toast(e.message, 'error'); }
      refreshSaldo(); pageJurnal();
      /* kas masuk utk santri (termasuk preset kas khusus) → info + kwitansi ke WA wali */
      if (rT && rT.no_bkm && cocok) kirimInfoWaWali(rT.no_bkm, tunggal.nama);
    };
  } else {
    jurnalAkunSelect('keluar', '');
    jurnalSumberSelect('');
    if (!JEDIT) jurnalPasangPreset('keluar');
    /* foto nota & tanda tangan penerima (canvas) utk kwitansi BKK */
    buktiPasangFile('j-nt-pick', 'j-nt-file', 'j-nt-prev', 'j-nt-del', 'nota');
    const bTTD = $('#j-ttd-open');
    if (bTTD) bTTD.onclick = () => modalTandaTangan((url) => { JB64.ttd = url; JHAPUS.ttd = false; buktiPreview('j-ttd-prev', 'j-ttd-del', url); });
    const bTTDdel = $('#j-ttd-del');
    if (bTTDdel) bTTDdel.onclick = () => { JB64.ttd = ''; JHAPUS.ttd = true; buktiPreview('j-ttd-prev', 'j-ttd-del', ''); };

    /* saldo kas khusus santri terpilih — tampil di bawah kolom nama;
       uang saku bernilai 0 → dilarang mencatat kas keluar */
    const jSaldoK = () => {
      const el = $('#j-saldo-k'); if (!el) return;
      const cfgP = MUTASI_CFG[STATE.jurnal.preset || ''];
      const v = ($('#j-nama') ? $('#j-nama').value : '').trim();
      if (!cfgP || !v) { el.textContent = ''; el.style.color = ''; return; }
      const sS = cocokSantri(v);
      if (!sS) { el.textContent = ''; el.style.color = ''; return; }
      const keyS = { us: 'saldo_us', tab: 'saldo_tab', lain: 'saldo_lain' }[cfgP.kode] || '';
      if (!keyS) { el.textContent = ''; el.style.color = ''; return; }
      const sisa = Number(sS[keyS]) || 0;
      const blok = cfgP.kode === 'us' && sisa <= 0;
      el.textContent = 'Saldo ' + cfgP.akun + ': ' + fmt(sisa)
        + (blok ? ' — saldo 0, tidak bisa mencatat kas keluar uang saku' : '');
      el.style.color = blok ? '#ef4444' : '';
    };
    const elNamaK = $('#j-nama');
    /* mode kreditur: "Dibayarkan kepada" ikut terisi nama kreditur selama belum diketik user */
    const dibEl = $('#j-dibayar');
    if (dibEl) dibEl.addEventListener('input', () => { delete dibEl.dataset.auto; });
    const syncKreditur = () => { jSaldoK(); jurnalToggleKreditur(); };
    if (elNamaK) { elNamaK.oninput = syncKreditur; elNamaK.onchange = syncKreditur; }
    jSaldoK();

    $('#j-entry').onclick = async () => {
      const presetKeluar = !!STATE.jurnal.preset;
      const namaEl = $('#j-nama');
      const namaK = namaEl ? namaEl.value.trim() : '';
      const cocokK = namaK ? cocokSantri(namaK) : null;
      const payload = {
        arah: 'keluar',
        tanggal: $('#j-tgl').value,
        no_bkk: $('#j-bkk').value.trim(),
        akun: $('#j-akun').value,
        sumber_dana: $('#j-sumber').value,
        /* kas keluar selalu lewat kas — Jenis Transaksi disembunyikan dari form */
        jenis_transaksi: 'Cas',
        nominal: Number($('#j-nom').value),
        dibayarkan: ($('#j-dibayar') ? $('#j-dibayar').value : '').trim(),
        keterangan: $('#j-ket').value.trim()
      };
      buktiKePayload(payload, 'nota', 'bukti_nota_b64', 'hapus_bukti_nota');
      buktiKePayload(payload, 'ttd', 'ttd_b64', 'hapus_ttd_penerima');
      if (presetKeluar) {
        payload.nama = namaK;
        payload.santri_id = cocokK ? cocokK.id : '';
        payload.kelas = cocokK ? (cocokK.kelas || '') : '';
      } else if (jurnalAkunKreditur()) {
        /* akun Biaya Angsuran Hutang — nama = kreditur, bukan santri */
        payload.nama = namaK;
        payload.santri_id = '';
        payload.kelas = '';
      }
      if (!payload.tanggal || !payload.akun || !payload.sumber_dana || !(payload.nominal > 0)) {
        return toast('Tanggal, akun pengeluaran, sumber dana & nominal wajib diisi', 'error');
      }
      if (presetKeluar && !payload.nama) return toast('Nama santri wajib diisi untuk kas keluar khusus', 'error');
      if (!presetKeluar && jurnalAkunKreditur() && !payload.nama) {
        return toast('Nama kreditur wajib diisi untuk akun ' + jurnalAkunKreditur(), 'error');
      }
      /* uang saku: saldo santri 0 → entry kas keluar ditolak (sesuai aturan backend) */
      if (!JEDIT && payload.sumber_dana === 'Uang Saku' && payload.nama) {
        const sUS = cocokK || cocokSantri(payload.nama);
        if (sUS && (Number(sUS.saldo_us) || 0) <= 0) {
          return toast('Saldo uang saku ' + sUS.nama + ' Rp 0 — tidak bisa mencatat kas keluar uang saku', 'error');
        }
      }
      try {
        if (JEDIT) {
          await API.put('/api/jurnal/' + JEDIT, payload);
          toast('Jurnal keluar diperbarui — kas ikut disesuaikan');
        } else {
          const rK = await API.post('/api/jurnal', payload);
          toast('Entry kas keluar tersimpan ke jurnal & kas'
            + (rK && rK.wa_antre ? ' • Info transaksi ke wali diantre' : ''));
          STATE.jurnal.tanggal = payload.tanggal;
        }
        JEDIT = null; refreshSaldo(); pageJurnal();
      } catch (e) { toast(e.message, 'error'); }
    };
  }
  const batalEl = $('#j-batal');   /* null di mode riwayat (form tak dirender) */
  if (batalEl) batalEl.onclick = () => { JEDIT = null; JCUR = null; pageJurnal(); };

  /* --- No BKK otomatis mengikuti seri sumber dana (kas khusus ↔ kas biasa) --- */
  const jBkkEl = $('#j-bkk');
  if (jBkkEl && !JEDIT) {
    JNO_AUTO = true;
    /* user mengetik sendiri → nomor tak lagi ditimpa; user mengosongkan lagi → otomatis aktif */
    jBkkEl.addEventListener('input', () => { JNO_AUTO = jBkkEl.value.trim() === ''; });
  }

  /* --- preset kas khusus (Uang Saku / Tabungan / Tagihan Lain) --- */
  $$('#j-preset-row .chip').forEach(c => c.onclick = () => {
    const kode = c.dataset.preset || '';
    if (f.arah === 'masuk' && kode && (JPILIH.size > 0 || JKASKUS.length)) {
      return toast('🧺 Keranjang masih berisi item — kosongkan dulu sebelum pindah ke kas khusus', 'error');
    }
    const aktifSebelum = STATE.jurnal.preset || '';
    STATE.jurnal.preset = kode;
    /* melepas preset kas khusus → sumber dana ikut dikosongkan (bila tadi dipaksa preset) */
    if (f.arah === 'keluar' && aktifSebelum && !kode) {
      const sEl = $('#j-sumber'); if (sEl) sEl.value = '';
    }
    jurnalPasangPreset(f.arah);
    if (f.arah === 'keluar') {
      const nk = $('#j-nama'); if (nk) nk.dispatchEvent(new Event('input'));   // segarkan hint saldo
      segarkanNoBkk();                                                        // ganti seri nomor BKK
    }
  });
  const jAkunEl = $('#j-akun');
  if (jAkunEl) jAkunEl.onchange = () => {
    /* keranjang tagihan masih berisi → menyalakan mode Kreditur membuangnya; tolak dulu
       (aturan sama dgn chip preset kas khusus) */
    if (f.arah === 'masuk' && jurnalAkunKreditur() && (JPILIH.size > 0 || JKASKUS.length > 0)) {
      jAkunEl.value = JAKUN_PREV;
      return toast('🧺 Keranjang masih berisi item — kosongkan dulu sebelum masuk mode Kreditur (akun Hutang)', 'error');
    }
    jurnalToggleKreditur();          // akun Hutang / Biaya Angsuran Hutang → mode kreditur
    if (masuk && JSINKRON) JSINKRON();
    const cfgP = MUTASI_CFG[STATE.jurnal.preset || ''];
    if (!cfgP) return;
    const harap = f.arah === 'keluar' ? cfgP.akunKeluar : cfgP.akun;
    if (jAkunEl.value !== harap) jurnalHapusPreset();
  };
  const jSumberEl = $('#j-sumber');
  if (jSumberEl) jSumberEl.onchange = () => {
    const cfgP = MUTASI_CFG[STATE.jurnal.preset || ''];
    if (cfgP && jSumberEl.value !== cfgP.akun) jurnalHapusPreset();
    jurnalToggleKKKeluar();
    segarkanNoBkk();   // sumber pindah antar seri → nomor BKK ikut berganti
  };

  /* --- filter (bukan di mode Entry Jurnal — elemennya tidak dirender) --- */
  pasangCari('j-q', () => STATE.jurnal, () => pageJurnal());
  const elDari = $('#j-dari');
  if (elDari) {
    const applyFilter = () => {
      STATE.jurnal = {
        dari: $('#j-dari').value, sampai: $('#j-sampai').value, q: $('#j-q').value.trim(),
        jenis_transaksi: $('#j-fjenis').value, tanggal: STATE.jurnal.tanggal, arah: f.arah,
        preset: STATE.jurnal.preset || '', entryOnly: f.entryOnly
      };
      pageJurnal();
    };
    ['j-dari', 'j-sampai', 'j-fjenis'].forEach(id => $('#' + id).onchange = applyFilter);
    $('#j-reset').onclick = () => { STATE.jurnal = { tanggal: STATE.jurnal.tanggal, arah: f.arah, preset: STATE.jurnal.preset || '', entryOnly: f.entryOnly }; pageJurnal(); };
    $('#j-ke-iuran2').onclick = bukaGenerate;
    $('#j-ke-kwitansi').onclick = () => { location.hash = '#/kwitansi'; };
  }

  /* --- aksi baris --- */
  $$('[data-jedit]').forEach(b => b.onclick = () => {
    /* mode riwayat (Jurnal Kas) tanpa form → buka formnya di Entry Jurnal */
    if (!hanyaEntry) { JEDIT = b.dataset.jedit; location.hash = '#/entry-jurnal'; return; }
    jurnalMuatEdit(b.dataset.jedit);
  });
  $$('[data-jkw]').forEach(b => b.onclick = () => bukaKwitansiBKK(b.dataset.jkw));
  $$('[data-jdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus jurnal ini? Transaksi kas terkait ikut terhapus & tagihan iurannya (bila ada) kembali belum terbayar.')) return;
    try { await API.del('/api/jurnal/' + b.dataset.jdel); toast('Jurnal dihapus'); JEDIT = null; refreshSaldo(); pageJurnal(); }
    catch (e) { toast(e.message, 'error'); }
  });

  if (JEDIT && hanyaEntry) {
    const j = JLIST.find(x => x.id === JEDIT);
    if (j) jurnalIsiForm(j); else JEDIT = null;
  } else if (JEDIT) { JEDIT = null; }   /* mode riwayat tanpa form — buang penanda edit */
}

function jurnalIsiForm(j) {
  const arah = j.arah === 'keluar' ? 'keluar' : 'masuk';
  buktiReset();
  if (arah === 'keluar') {
    $('#j-tgl').value = j.tanggal;
    $('#j-bkk').value = j.no_bkk || '';
    jurnalAkunSelect('keluar', j.akun || '');
    jurnalSumberSelect(j.sumber_dana || '');
    /* field Jenis Transaksi disembunyikan — kas keluar selalu Cas (tunai) */
    const jJenisK = $('#j-jenis');
    if (jJenisK) jJenisK.value = j.jenis_transaksi || 'Cas';
  $('#j-nom').value = j.nominal;
  JNOM_AUTO = false;
    $('#j-ket').value = j.keterangan || '';
    const jDib = $('#j-dibayar');
    if (jDib) jDib.value = j.dibayarkan || '';
    jurnalToggleKKKeluar();
    buktiPreview('j-nt-prev', 'j-nt-del', j.bukti_nota || '');
    buktiPreview('j-ttd-prev', 'j-ttd-del', j.ttd_penerima || '');
    const namaKEl = $('#j-nama');
    if (namaKEl) {
      namaKEl.value = j.nama || '';
      const fNK = $('#j-f-nama-k');
      if (fNK) fNK.hidden = !STATE.jurnal.preset && !j.nama;   // tampil bila preset aktif / entry punya nama
      namaKEl.dispatchEvent(new Event('input'));               // segarkan hint saldo kas khusus
    }
    jurnalToggleKreditur();                                    // entry berakun Biaya Angsuran Hutang → mode kreditur
    $('#j-entry').textContent = '💾 Update';
    $('#j-batal').hidden = false;
    $('#j-form-title').textContent = '✏️ Edit Jurnal Keluar — ' + (j.no_bkk || '');
    $('#j-hint').innerHTML = `Mengedit <strong>${esc(j.no_bkk || '')}</strong> — perubahan langsung disinkronkan ke kas.`;
    const cardK = $('#content .card');
    if (cardK) cardK.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  JCUR = JSANTRI.find(s => s.id === j.santri_id) || null;
  const boxEdit = $('#j-tagihan-box');
  if (boxEdit) { boxEdit.hidden = true; } // saat edit, pilihan multi tagihan disembunyikan
  $('#j-tgl').value = j.tanggal;
  $('#j-bkm').value = j.no_bkm;
  $('#j-nama').value = j.nama;
  $('#j-kelas').value = j.kelas || '-';
  $('#j-jenis').value = j.jenis_transaksi;
  jurnalTagihanSelect(JCUR, j.tagihan_jenis || '');
  if (j.tagihan_id && j.label_tagihan) {
    const selJ = $('#j-tagihan');
    selJ.innerHTML = `<option value="">${esc(j.label_tagihan)} — sudah ditandai terbayar</option>` + selJ.innerHTML;
  }
  jurnalAkunSelect('masuk', j.akun || akunDariTagihanJS(j.tagihan_jenis || '', JCUSTOM));
  jurnalToggleKreditur();
  if (!JCUR && j.tagihan_jenis) { /* mode manual: biarkan */ }
  $('#j-nom').value = j.nominal;
  $('#j-ket').value = j.keterangan || '';
  buktiPreview('j-bt-prev', 'j-bt-del', j.bukti_transfer || '');
  buktiTampilTransfer();
  $('#j-entry').textContent = '💾 Update';
  $('#j-batal').hidden = false;
  $('#j-form-title').textContent = '✏️ Edit Jurnal — ' + j.no_bkm;
  $('#j-hint').innerHTML = `Mengedit <strong>${esc(j.no_bkm)}</strong> — perubahan langsung disinkronkan ke kas.`;
  const card = $('#content .card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function jurnalMuatEdit(id) {
  const j = JLIST.find(x => x.id === id);
  if (!j) return;
  JEDIT = id;
  jurnalIsiForm(j);
}

/* =========================================================
   MUTASI KAS KHUSUS — Uang Saku, Tabungan, Tagihan Lain-lain
   ========================================================= */
const MUTASI_CFG = {
  us: {
    kode: 'us', sub: 'uang-saku', akun: 'Uang Saku', akunKeluar: 'Penarikan Uang Saku',
    ico: '🪙', label: 'Uang Saku & Pembagian'
  },
  tab: {
    kode: 'tab', sub: 'tabungan', akun: 'Tabungan', akunKeluar: 'Penarikan Tabungan',
    ico: '🏦', label: 'Tabungan'
  },
  lain: {
    kode: 'lain', sub: 'tagihan-lain', akun: 'Tagihan Lain-lain', akunKeluar: 'Tagihan Lain-lain',
    ico: '📄', label: 'Tagihan Lain-lain'
  }
};

/** Pengeluaran bersumber kas khusus (Uang Saku / Tabungan / Tagihan Lain-lain) — tidak
    memakai dokumen kwitansi kas keluar (BKK). Deteksi: nama sumber dana cocok dengan akun
    kas khusus (asli maupun setelah rename lewat peta JAKUN) ATAU seri nomor BKK terpisah
    US / TAB / TL yang diberi server per sumber dana. Nomor BKK pada jurnal tetap ada —
    yang dikecualikan hanya dokumen kwitansinya. */
function jurnalKasKhusus(j) {
  if (!j) return false;
  if (j.arah && j.arah !== 'keluar') return false;
  const s = String(j.sumber_dana || '').trim().toLowerCase();
  if (s) {
    const peta = (typeof JAKUN !== 'undefined' && JAKUN.peta) || {};
    if (Object.values(MUTASI_CFG).some(c => s === String(c.akun).toLowerCase()
      || s === String(peta[c.akun] || c.akun).toLowerCase())) return true;
  }
  const seri = String(j.no_bkk || '').split('/')[1] || '';
  return !!seri && !/^\d+$/.test(seri);
}

/* =========================================================
   ENTRY KAS KELUAR KHUSUS (format Jurnal Kas admin) — halaman UPJ:
   No BKK seri per sumber (counter sama dgn admin), nama wajib +
   cek saldo, akun keluar otomatis mengikuti sumber dana
   ========================================================= */
/** peta rename akun (Pengaturan → Kelola Akun) — {} bila tak terbaca */
async function upjPetaAkun() {
  try { const a = await API.get('/api/akun'); return (a && a.peta) || {}; } catch (e) { return {}; }
}
/** sumber dana → konfigurasi kas khusus (cocok nama asli maupun nama setelah rename) */
function upjCfgDariSumber(sumber, peta) {
  let hit = null;
  Object.values(MUTASI_CFG).forEach(c => {
    const kini = (peta && peta[c.akun]) || c.akun;
    if (sumber && (sumber === c.akun || sumber === kini)) hit = c;
  });
  return hit;
}
/** nama kanonik → nama akun saat ini (ikut rename) */
function upjAkunKini(nama, peta) { return (peta && peta[nama]) || nama; }
/** No BKK berikutnya utk seri sumber dana — ditulis selama belum diketik user (autoRef.on) */
async function upjIsiNoBkk(el, sumber, autoRef) {
  if (!el || !sumber) return;
  try {
    const r = await API.get('/api/jurnal?act=next&arah=keluar&sumber=' + encodeURIComponent(sumber));
    const no = (r && r.no_bkk) || '';
    if (!no) return;
    if (autoRef.on || el.value.trim() === '') el.value = no;
  } catch (e) { /* senyap — form tetap bisa dipakai */ }
}
/** cocokkan nama santri: persis → awalan unik → mengandung unik (sama dgn Jurnal Kas admin) */
function upjCocokSantri(list, v) {
  v = String(v || '').trim().toLowerCase();
  if (!v) return null;
  const arr = Array.isArray(list) ? list : [];
  const n = x => String(x || '').trim().toLowerCase();
  const persis = arr.find(x => n(x.nama) === v);
  if (persis) return persis;
  const awal = arr.filter(x => n(x.nama).startsWith(v));
  if (awal.length === 1) return awal[0];
  const isi = arr.filter(x => n(x.nama).includes(v));
  return isi.length === 1 ? isi[0] : null;
}
/** hint saldo kas khusus santri di bawah kolom nama — Uang Saku saldo 0 ditandai merah */
function upjHintSaldo(el, cfg, v, list) {
  if (!el) return;
  const s = v ? upjCocokSantri(list, v) : null;
  if (!cfg || !s) { el.textContent = ''; el.style.color = ''; return; }
  const keyS = { us: 'saldo_us', tab: 'saldo_tab', lain: 'saldo_lain' }[cfg.kode] || '';
  if (!keyS) { el.textContent = ''; el.style.color = ''; return; }
  const sisa = Number(s[keyS]) || 0;
  const blok = cfg.kode === 'us' && sisa <= 0;
  el.textContent = 'Saldo ' + cfg.akun + ': ' + fmt(sisa)
    + (blok ? ' — saldo 0, tidak bisa mencatat kas keluar uang saku' : '');
  el.style.color = blok ? '#ef4444' : '';
}

/** Buka Entry Jurnal dengan preset akun kas khusus (form entry ada di halaman ini) */
function bukaJurnalKas(cfg, arah) {
  STATE.jurnal = Object.assign({}, STATE.jurnal, { arah: arah === 'keluar' ? 'keluar' : 'masuk', preset: cfg ? cfg.kode : '' });
  JEDIT = null;
  if (location.hash.split('?')[0] === '#/entry-jurnal') pageJurnal();
  else location.hash = '#/entry-jurnal';
}

/* =========================================================
   PEMBAGIAN UANG SAKU KUMULATIF — 1 tombol:
   jurnal kas keluar (satu BKK) + file PDF daftar + info wali
   ========================================================= */
function modalPembagian(listSantri, kode) {
  const semua = (Array.isArray(listSantri) ? listSantri : []);
  const byId  = new Map(semua.map(s => [s.id, s]));
  const saldoOf = (s) => Number(s && s.saldo_us) || 0;
  /* saldo uang saku 0 → nama santri tidak muncul pada daftar pembagian */
  const aktif = semua.filter(s => (s.status || 'aktif') === 'aktif' && saldoOf(s) > 0);
  if (!aktif.length) return toast('Tidak ada santri dengan saldo uang saku > 0 — isi dulu Saldo Awal Uang Saku di menu Data Santri', 'error');
  const kelasList = [...new Set(aktif.map(s => String(s.kelas || '-').trim()))].sort();
  const pilih = new Set();          // id santri tercentang
  const nom   = new Map();          // id -> nominal per baris (override nominal global)
  let gNom = 50000, gQ = '', gKelas = '';
  const autoKet = (tg) => { const [y, m, d] = String(tg || '').split('-'); return `Penarikan Uang Saku ${d} - ${m} - ${y}`; };
  /* nominal OTOMATIS dari kolom "Nominal Pembagian Uang Saku" tiap santri (fallback: nominal default),
     dipatok saldo terakhir — saldo kurang dari nominal = yang terbagi hanya sisa saldonya */
  const autoOf = (s) => { const n = Number(s.nominal_us) || 0; return n > 0 ? n : gNom; };
  const valOf  = (s) => Math.min(Number(nom.has(s.id) ? nom.get(s.id) : autoOf(s)) || 0, saldoOf(s));

  openModal('💰 Pembagian Uang Saku Kumulatif', `
    <div class="filters" style="margin-bottom:6px">
      <div class="field"><label>Tanggal</label><input type="date" id="pg-tgl" value="${today()}"></div>
      ${peranUpj() ? '' : `<div class="field"><label>Jenis Transaksi</label><select id="pg-jenis">${['Cas', 'BRI', 'BSI', 'BPD'].map(v => `<option>${v}</option>`).join('')}</select></div>`}
      <div class="field"><label>Kelompok (judul PDF)</label><select id="pg-kelompok"><option value="">Tanpa label</option><option>Putra</option><option>Putri</option></select></div>
      <div class="field grow"><label>Keterangan</label><input id="pg-ket" value="${esc(autoKet(today()))}"></div>
    </div>
    <div class="filters" style="margin-bottom:6px">
      <div class="field" title="Nominal tiap santri otomatis memakai kolom 'Nominal Pembagian Uang Saku' di Data Santri — nilai ini dipakai bila kolom itu kosong"><label>Nominal default</label><input type="number" id="pg-nom" value="${gNom}" min="0" step="1000"></div>
      <div class="field"><button class="btn" id="pg-apply" style="margin-top:24px">Terapkan ke terpilih</button></div>
      <div class="field grow"><label>Cari santri</label><input id="pg-q" placeholder="nama atau NIS…"></div>
      <div class="field"><label>Kelas</label><select id="pg-kelas"><option value="">Semua kelas</option>${kelasList.map(k => `<option>${esc(k)}</option>`).join('')}</select></div>
    </div>
    <div class="table-wrap" style="max-height:300px;border:1px solid var(--border);border-radius:10px">
      <table>
        <thead><tr><th style="width:34px"><input type="checkbox" id="pg-all" title="Pilih semua hasil filter"></th><th class="num" style="width:38px">#</th><th style="width:92px">Kode</th><th>Nama Santri</th><th style="width:92px">Kelas</th><th class="num" style="width:118px">Saldo (Rp)</th><th class="num" style="width:132px">Jumlah (Rp)</th></tr></thead>
        <tbody id="pg-body"></tbody>
      </table>
    </div>
    <p id="pg-info" class="muted" style="margin:8px 0 0;font-size:13px"></p>
  `, `
    <button class="btn" onclick="closeModal()">Batal</button>
    <button class="btn btn-gold" id="pg-simpan">💰 Simpan & Buat PDF</button>
  `, 880);

  const rows = () => aktif.filter(s =>
    (!gKelas || String(s.kelas || '-').trim() === gKelas) &&
    (!gQ || (String(s.nama) + ' ' + String(s.nis || '')).toLowerCase().includes(gQ)));
  const info = () => {
    let t = 0, terbatas = 0;
    aktif.forEach(s => {
      if (!pilih.has(s.id)) return;
      t += valOf(s);
      if ((Number(nom.has(s.id) ? nom.get(s.id) : autoOf(s)) || 0) > saldoOf(s)) terbatas++;
    });
    $('#pg-info').innerHTML = `<strong>${pilih.size}</strong> santri dipilih — total pembagian <strong>${fmt(t)}</strong>`
      + (terbatas ? ` • <strong>${terbatas}</strong> santri dibatasi sisa saldo terakhir` : '')
      + ` • pesan info ke wali otomatis diantre (No WA dari Data Santri, dikirim bot)`;
  };
  const render = () => {
    const list = rows();
    $('#pg-body').innerHTML = list.length ? list.map((s, i) => `
      <tr>
        <td><input type="checkbox" data-pgid="${esc(s.id)}" ${pilih.has(s.id) ? 'checked' : ''}></td>
        <td class="num muted">${i + 1}</td>
        <td class="nowrap">${esc(s.nis || '-')}</td>
        <td>${esc(s.nama)}</td>
        <td class="nowrap">${esc(s.kelas || '-')}</td>
        <td class="num muted">${fmt(saldoOf(s))}</td>
        <td class="num"><input type="number" data-pgnom="${esc(s.id)}" value="${valOf(s)}" min="0" step="1000" style="width:114px;text-align:right"></td>
      </tr>`).join('') : `<tr><td colspan="7" class="muted" style="padding:14px;text-align:center">Tidak ada santri pada filter ini</td></tr>`;
    $$('#pg-body [data-pgid]').forEach(c => c.onchange = () => {
      if (c.checked) { pilih.add(c.dataset.pgid); } else { pilih.delete(c.dataset.pgid); }
      $('#pg-all').checked = list.length > 0 && list.every(s => pilih.has(s.id));
      info();
    });
    $$('#pg-body [data-pgnom]').forEach(inp => inp.oninput = () => {
      const s = byId.get(inp.dataset.pgnom);
      let v = Number(inp.value) || 0;
      if (s && v > saldoOf(s)) { v = saldoOf(s); inp.value = v; }   // saldo kurang → dipatok sisa saldo
      nom.set(inp.dataset.pgnom, v);
      info();
    });
    $('#pg-all').checked = list.length > 0 && list.every(s => pilih.has(s.id));
    info();
  };

  $('#pg-all').onchange = (e) => {
    rows().forEach(s => { if (e.target.checked) { pilih.add(s.id); } else { pilih.delete(s.id); } });
    render();
  };
  let qT; $('#pg-q').oninput = () => {
    clearTimeout(qT);
    qT = setTimeout(() => { gQ = $('#pg-q').value.trim().toLowerCase(); render(); }, 300);
  };
  $('#pg-kelas').onchange = (e) => { gKelas = e.target.value; render(); };
  $('#pg-nom').oninput = (e) => { gNom = Number(e.target.value) || 0; render(); };
  $('#pg-tgl').onchange = (e) => { $('#pg-ket').value = autoKet(e.target.value); };
  $('#pg-apply').onclick = () => {
    if (!pilih.size) { return toast('Centang dulu santri yang diberi nominal ini', 'error'); }
    pilih.forEach(sid => nom.set(sid, gNom));
    render();
    toast(`Nominal ${fmt(gNom)} diterapkan ke ${pilih.size} santri`);
  };
  $('#pg-simpan').onclick = async () => {
    const tanggal = $('#pg-tgl').value;
    if (!tanggal) { return toast('Tanggal wajib diisi', 'error'); }
    if (!pilih.size) { return toast('Pilih minimal satu santri', 'error'); }
    const items = [...pilih].map(sid => ({ santri_id: sid, nominal: byId.has(sid) ? valOf(byId.get(sid)) : 0 }));
    if (items.some(x => !(x.nominal > 0))) { return toast('Nominal tiap santri harus lebih dari 0', 'error'); }
    const btn = $('#pg-simpan');
    btn.disabled = true; btn.textContent = '⏳ Menyimpan…';
    try {
      const r = await API.post('/api/pembagian', {
        tanggal,
        /* pengguna UPJ: field Jenis Transaksi disembunyikan — selalu Cas */
        jenis_transaksi: (peranUpj() || !$('#pg-jenis')) ? 'Cas' : $('#pg-jenis').value,
        kelompok: $('#pg-kelompok').value,
        keterangan: $('#pg-ket').value.trim(),
        items
      });
      closeModal();
      toast(`Pembagian ${r.dibuat} santri • ${r.no_bkk} • total ${fmt(r.total)} — daftar tersimpan sbg PDF`
        + (r.dilewati ? ` • ${r.dilewati} dilewati (saldo 0)` : '')
        + (r.wa_antre ? ` • ${r.wa_antre} info ke wali diantre${r.wa_lewat ? ` (${r.wa_lewat} tanpa No WA)` : ''}` : ''));
      if (r.pdf) { window.open(linkAuth(r.pdf), '_blank'); }
      refreshSaldo();
      if (kode) { pageMutasi(kode); }
    } catch (e) {
      toast(e.message, 'error');
      btn.disabled = false; btn.textContent = '💰 Simpan & Buat PDF';
    }
  };
  render();
}

async function pageMutasi(kode) {
  const cfg = MUTASI_CFG[kode];
  if (!cfg) { location.hash = '#/dashboard'; return; }
  const upj = peranUpj();
  const f = Object.assign({ dari: '', sampai: '', q: '', jenis_transaksi: 'semua', santri_id: '', tab: 'mutasi' }, STATE.mutasi[kode]);
  /* UPJ: tab Rekap Saldo per Santri dipindah ke menu terpisah (#/rekap-saldo) */
  f.tab = upj ? 'mutasi' : (f.tab === 'rekap' ? 'rekap' : 'mutasi');
  STATE.mutasi[kode] = f;
  const diMutasi = f.tab === 'mutasi';

  const qs = new URLSearchParams({ sub: cfg.sub });
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);
  if (f.q) qs.set('q', f.q);
  if (f.jenis_transaksi && f.jenis_transaksi !== 'semua') qs.set('jenis_transaksi', f.jenis_transaksi);
  if (f.santri_id) qs.set('santri_id', f.santri_id);

  const [data, set, santri, pemb, akunP] = await Promise.all([
    API.get('/api/mutasi?' + qs),
    API.get('/api/pengaturan'),
    API.get('/api/santri'),
    kode === 'us' ? API.get('/api/pembagian') : Promise.resolve({ list: [] }),
    upj ? API.get('/api/akun').catch(() => ({})) : Promise.resolve({})
  ]);

  const peta = (akunP && akunP.peta) || {};
  /* UPJ — entry jurnal per-akun: sumber dana & akun keluar memakai nama saat ini
     (ikut rename), No BKK seri mengikuti counter Jurnal Kas admin */
  const sumberK = upjAkunKini(cfg.akun, peta);
  const akunKeluarK = (() => {
    const kini = upjAkunKini(cfg.akunKeluar, peta);
    const daftar = (akunP && akunP.pengeluaran) || [];
    if (daftar.includes(kini)) return kini;
    const lo = String(kini).toLowerCase();
    return daftar.find(a => String(a).toLowerCase() === lo) || kini;
  })();
  let nextBkk = '';
  if (upj) {
    try {
      const rNext = await API.get('/api/jurnal?act=next&arah=keluar&sumber=' + encodeURIComponent(sumberK));
      nextBkk = (rNext && rNext.no_bkk) || '';
    } catch (e) { nextBkk = ''; }
  }
  const seriBkk = (String(nextBkk).match(/^BKK\/([^/]+)/) || [])[1] || '-';
  /* user sudah pindah halaman saat data dimuat → jangan timpa konten halaman baru */
  if (STATE.page !== 'mutasi-' + kode) return;
  const list = Array.isArray(data.list) ? data.list : [];
  const rekap = Array.isArray(data.per_santri) ? data.per_santri : [];
  const pembList = Array.isArray(pemb.list) ? pemb.list : [];
  const badgeJenis = (v) => `<span class="badge ${v === 'Cas' ? 'cash' : 'bank'}${['BRI', 'BSI', 'BPD'].includes(v) ? ' bank-' + String(v).toLowerCase() : ''}">${esc(v)}</span>`;
  const periodeTxt = (f.dari || f.sampai)
    ? `${f.dari ? tglLabel(f.dari) : 'Awal'} s/d ${f.sampai ? tglLabel(f.sampai) : 'Sekarang'}`
    : 'Seluruh periode';

  cariSebelum('m-q');
  $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>${diMutasi ? 'LAPORAN MUTASI ' + esc(cfg.akun.toUpperCase()) : 'REKAP SALDO PER SANTRI — ' + esc(cfg.akun.toUpperCase())}</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo awal ${fmt(data.saldo_awal)} • Masuk ${fmt(data.total_masuk)} • Keluar ${fmt(data.total_keluar)} • <strong>Saldo akhir ${fmt(data.saldo_akhir)}</strong></p>
    </div>

    <div class="grid grid-4">
      <div class="stat saldo"><div class="stat-ico">${cfg.ico}</div><div class="stat-label">Saldo ${esc(cfg.akun)}</div><div class="stat-value" style="font-size:19px">${fmt(data.saldo_akhir)}</div><div class="stat-sub">Saldo awal ${fmt(data.saldo_awal)}</div></div>
      <div class="stat masuk"><div class="stat-ico">⬆️</div><div class="stat-label">Total Masuk</div><div class="stat-value" style="font-size:19px">${fmt(data.total_masuk)}</div><div class="stat-sub">periode ditampilkan</div></div>
      <div class="stat keluar"><div class="stat-ico">⬇️</div><div class="stat-label">Total Keluar</div><div class="stat-value" style="font-size:19px">${fmt(data.total_keluar)}</div><div class="stat-sub">periode ditampilkan</div></div>
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">Jumlah Mutasi</div><div class="stat-value">${data.jumlah}</div><div class="stat-sub">baris pada filter ini</div></div>
    </div>

    ${upj ? '' : `
    <div class="card card-pad mt no-print">
      <div class="tabs" style="border:none;background:none;padding:0">
        <button type="button" class="tab ${diMutasi ? 'on' : ''}" data-mtab="mutasi">📒 Mutasi</button>
        <button type="button" class="tab ${diMutasi ? '' : 'on'}" data-mtab="rekap">🧾 Rekap Saldo per Santri (${rekap.length})</button>
        <span class="muted" style="font-size:12px;margin-left:auto">Filter tanggal & santri di bawah berlaku untuk mutasi maupun rekap</span>
      </div>
    </div>`}

    ${kode === 'us' ? `
    <div class="card card-pad mt no-print" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <div style="max-width:660px">
        <strong>💰 Pembagian Uang Saku kumulatif</strong>
        <p class="muted" style="margin:4px 0 0;font-size:12.5px">Satu tombol utk banyak santri — langsung menjadi <strong>jurnal kas keluar (satu nomor BKK)</strong>, daftar pembagian <strong>tersimpan sebagai file PDF</strong>, dan tiap penerima otomatis dikirimi <strong>info transaksi ke WhatsApp wali</strong> lewat bot.</p>
      </div>
      <button class="btn btn-gold" id="m-pembagian">💰 Pembagian Uang Saku</button>
    </div>

    ${pembList.length ? `<div class="card no-print">
      <div class="card-head"><h3>📄 Riwayat Pembagian (${pembList.length})</h3><span class="muted">daftar PDF bisa diunduh ulang kapan saja</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Tanggal</th><th>No BKK</th><th>Kelompok</th><th>Keterangan</th><th class="num">Santri</th><th class="num">Total</th><th class="num">Info WA</th><th></th></tr></thead>
        <tbody>${pembList.map(b => `
          <tr>
            <td class="nowrap">${tglLabel(b.tanggal)}</td>
            <td class="nowrap"><strong>${esc(b.no_bkk)}</strong></td>
            <td class="nowrap">${esc(b.kelompok || '-')}</td>
            <td>${esc(b.keterangan)}</td>
            <td class="num">${b.jumlah}</td>
            <td class="num"><strong>${fmt(b.total)}</strong></td>
            <td class="num">${b.wa_antre || 0}</td>
            <td class="actions"><button class="btn btn-sm" data-pemb-pdf="${esc(b.id)}">📥 PDF</button></td>
          </tr>`).join('')}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="5"><strong>Total ${pembList.length} pembagian</strong></td>
          <td class="num"><strong>${fmt(pembList.reduce((a, b) => a + (Number(b.total) || 0), 0))}</strong></td>
          <td class="num"><strong>${pembList.reduce((a, b) => a + (Number(b.wa_antre) || 0), 0)}</strong></td>
          <td></td>
        </tr></tfoot>
      </table></div>
    </div>` : ''}` : ''}

    ${diMutasi ? (upj ? `
    <div class="card card-pad mt no-print">
      <div class="card-head" style="border:none;padding:0 0 10px"><h3>✏️ Entry Jurnal ${esc(cfg.akun)}</h3>
        <span class="muted">sumber dana <strong>${esc(sumberK)}</strong>, akun keluar <strong>${esc(akunKeluarK)}</strong>, No BKK seri <strong>${esc(seriBkk)}</strong> — counter sama dengan Jurnal Kas admin</span></div>
      <div class="entry-grid entry-row">
        <div class="field"><label>Tanggal</label><input type="date" id="mj-tgl" value="${today()}"></div>
        <div class="field"><label>No BKK</label><input id="mj-bkk" value="${esc(nextBkk)}" placeholder="otomatis"></div>
        <div class="field grow"><label>Nama Santri</label>
          <input id="mj-nama" list="mj-dl-santri" placeholder="pilih nama santri dari data…" autocomplete="off">
          <datalist id="mj-dl-santri">${(Array.isArray(santri) ? santri : []).map(s => `<option value="${esc(s.nama)}">${esc(s.kelas || '')}</option>`).join('')}</datalist>
          <span class="hint muted" id="mj-saldo-k"></span>
        </div>
        <div class="field"><label>Nominal (Rp)</label><input type="number" id="mj-nom" min="1" step="1000" placeholder="0"></div>
        <div class="field grow"><label>Keterangan</label><input id="mj-ket" placeholder="mis. ${cfg.kode === 'us' ? 'pengambilan uang saku' : (cfg.kode === 'tab' ? 'penarikan tabungan' : 'pengembalian tagihan')}"></div>
        <div class="field field-btn"><label>&nbsp;</label>
          <div class="flex">
            <button class="btn btn-primary" id="mj-simpan">✔ Entry</button>
            <button class="btn" id="mj-reset">Reset</button>
          </div>
        </div>
      </div>
      <p class="hint muted" style="margin-top:10px">Tersimpan sebagai <strong>mutasi keluar ${esc(cfg.akun)}</strong> pada tabel di bawah; form lengkap dengan <strong>foto nota / tanda tangan &amp; jenis transaksi</strong> ada di menu <strong>Jurnal Kas Keluar</strong>.</p>
    </div>` : `
    <div class="card mt no-print">
      <div class="card-pad flex between" style="flex-wrap:wrap;gap:12px;align-items:center">
        <div style="max-width:620px">
          <strong>✏️ Entry kas khusus ${esc(cfg.label)} — lewat Jurnal Kas</strong>
          <p class="muted" style="margin:4px 0 0;font-size:12.5px">Setoran & pembagian <strong>${esc(cfg.akun)}</strong> dicatat di satu form <strong>Jurnal Kas</strong> (akun sudah terpreset otomatis). Halaman ini khusus <strong>laporan mutasi, saldo berjalan & saldo akhir per santri</strong>.</p>
        </div>
        <div class="flex" style="flex-wrap:wrap;gap:8px">
          <button class="btn btn-primary" id="m-ke-masuk">⬆ Entry Kas Masuk</button>
          <button class="btn" id="m-ke-keluar">⬇ Entry Kas Keluar</button>
          <button class="btn btn-gold" id="m-ke-kwitansi">🧾 Kwitansi</button>
        </div>
      </div>
    </div>`) : ''}

    <div class="filters card card-pad mt">
      <div class="field grow"><label>Cari</label><input id="m-q" value="${esc(f.q)}" placeholder="nama, No BKM/BKK, akun, atau keterangan…"></div>
      <div class="field"><label>Dari</label><input type="date" id="m-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="m-sampai" value="${f.sampai}"></div>
      <div class="field"><label>Jenis Transaksi</label><select id="m-fjenis">
        <option value="semua">Semua</option>
        ${['Cas', 'BRI', 'BSI', 'BPD'].map(v => `<option ${f.jenis_transaksi === v ? 'selected' : ''}>${v}</option>`).join('')}
      </select></div>
      <div class="field grow"><label>Santri</label><select id="m-santri">
        <option value="">Semua santri</option>
        ${(Array.isArray(santri) ? santri : []).map(s => `<option value="${esc(s.id)}" ${f.santri_id === s.id ? 'selected' : ''}>${esc(s.nama)} — ${esc(s.kelas || '-')}</option>`).join('')}
      </select></div>
      <button class="btn" id="m-reset">Reset</button>
      <button class="btn" id="m-csv">⬇ CSV</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak</button>
    </div>

    ${diMutasi ? `<div class="card">
      <div class="card-head"><h3>Mutasi ${esc(cfg.label)} (${list.length})</h3><span class="muted">Saldo berjalan per baris — edit / hapus lewat kolom aksi</span></div>
      <div class="table-wrap">
        ${list.length ? `<table>
          <thead><tr><th>Tanggal</th><th>No VCH</th><th>Keterangan</th><th>Jenis Transaksi</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo</th><th class="actions"></th></tr></thead>
          <tbody>${list.map(j => {
            const m = j.arah === 'masuk';
            const ket = m
              ? esc(j.nama || '-') + (j.label_tagihan ? ` <span class="muted">• ${esc(j.label_tagihan)}</span>` : '') + (j.keterangan ? `<br><small class="muted">${esc(j.keterangan)}</small>` : '')
              : esc(j.akun || '-') + (j.sumber_dana ? ` <span class="muted">← ${esc(j.sumber_dana)}</span>` : '') + (j.nama ? ` <span class="muted">• ${esc(j.nama)}</span>` : '') + (j.keterangan ? `<br><small class="muted">${esc(j.keterangan)}</small>` : '');
            return `
            <tr>
              <td class="nowrap">${tglLabel(j.tanggal)}</td>
              <td class="nowrap"><strong>${esc(m ? (j.no_bkm || '') : (j.no_bkk || ''))}</strong></td>
              <td>${ket}</td>
              <td>${badgeJenis(j.jenis_transaksi)}</td>
              <td class="num pos">${m ? fmt(j.nominal) : ''}</td>
              <td class="num neg">${m ? '' : fmt(j.nominal)}</td>
              <td class="num"><strong>${fmt(j.saldo)}</strong></td>
              <td class="actions">${upj
                ? (m ? '' : `<button class="btn btn-sm btn-danger" data-mdel="${j.id}">Hapus</button>`)
                : `<button class="btn btn-sm" data-medit="${j.id}">Edit</button>
                   <button class="btn btn-sm btn-danger" data-mdel="${j.id}">Hapus</button>`}</td>
            </tr>`;
          }).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)">
            <td colspan="4"><strong>Total</strong></td>
            <td class="num pos"><strong>${fmt(data.total_masuk)}</strong></td>
            <td class="num neg"><strong>${fmt(data.total_keluar)}</strong></td>
            <td class="num"><strong>${fmt(data.saldo_akhir)}</strong></td><td class="actions"></td>
          </tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">${cfg.ico}</div><p>Belum ada mutasi ${esc(cfg.akun)} pada filter ini.</p></div>`}
      </div>
    </div>` : ''}

    ${diMutasi ? '' : `<div class="card">
      <div class="card-head"><h3>🧾 Rekap Saldo per Santri (${rekap.length})</h3><span class="muted">Saldo akhir ${esc(cfg.akun)} tiap santri pada periode ${periodeTxt}</span></div>
      <div class="table-wrap">
        ${rekap.length ? `<table>
          <thead><tr><th class="num">#</th><th>Nama Santri</th><th>Kelas</th><th class="num">Saldo Awal</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo Akhir</th></tr></thead>
          <tbody>${rekap.map((r, i) => `
            <tr>
              <td class="num muted">${i + 1}</td>
              <td>${esc(r.nama)}${r.santri_id ? '' : ' <span class="muted">(manual)</span>'}</td>
              <td class="nowrap">${esc(r.kelas || '-')}</td>
              <td class="num">${r.saldo_awal ? fmt(r.saldo_awal) : '<span class="muted">—</span>'}</td>
              <td class="num pos">${r.masuk ? fmt(r.masuk) : ''}</td>
              <td class="num neg">${r.keluar ? fmt(r.keluar) : ''}</td>
              <td class="num"><strong class="${r.saldo < 0 ? 'neg' : ''}">${fmt(r.saldo)}</strong></td>
            </tr>`).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)">
            <td colspan="3"><strong>Total ${rekap.length} santri</strong></td>
            <td class="num"><strong>${fmt(data.saldo_awal)}</strong></td>
            <td class="num pos"><strong>${fmt(rekap.reduce((a, r) => a + r.masuk, 0))}</strong></td>
            <td class="num neg"><strong>${fmt(rekap.reduce((a, r) => a + r.keluar, 0))}</strong></td>
            <td class="num"><strong>${fmt(data.saldo_akhir)}</strong></td>
          </tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">${cfg.ico}</div><p>Belum ada mutasi per santri pada periode ini.</p></div>`}
      </div>
    </div>`}`;

  /* --- submenu tab: Mutasi | Rekap Saldo per Santri --- */
  $$('[data-mtab]').forEach(b => b.onclick = () => {
    if (STATE.mutasi[kode].tab === b.dataset.mtab) return;
    STATE.mutasi[kode].tab = b.dataset.mtab;
    pageMutasi(kode);
  });

  /* --- pembagian uang saku kumulatif (khusus halaman Uang Saku) --- */
  const bPemb = $('#m-pembagian');
  if (bPemb) bPemb.onclick = () => modalPembagian(santri, kode);
  $$('[data-pemb-pdf]').forEach(b => b.onclick = () => {
    window.open(linkAuth('api.php?p=pembagian&id=' + encodeURIComponent(b.dataset.pembPdf) + '&act=pdf'), '_blank');
  });

  /* --- aksi toolbar (khusus tab Mutasi) --- */
  if (diMutasi) {
    if (upj) {
      /* --- entry jurnal per-akun: Tanggal, No BKK, Nama, Nominal, Keterangan --- */
      const bkkEl = $('#mj-bkk');
      const autoBkk = { on: true };
      /* user mengetik sendiri → nomor tak lagi ditimpa; user mengosongkan lagi → otomatis aktif */
      bkkEl.addEventListener('input', () => { autoBkk.on = bkkEl.value.trim() === ''; });
      const namaEl = $('#mj-nama');
      const hintK = () => upjHintSaldo($('#mj-saldo-k'), cfg, namaEl.value, santri);
      namaEl.oninput = hintK;
      hintK();
      $('#mj-reset').onclick = () => {
        $('#mj-tgl').value = today(); $('#mj-nom').value = ''; $('#mj-ket').value = '';
        namaEl.value = '';
        autoBkk.on = true; bkkEl.value = nextBkk;
        hintK();
      };
      $('#mj-simpan').onclick = async () => {
        const namaK = namaEl.value.trim();
        const cocokK = namaK ? upjCocokSantri(santri, namaK) : null;
        const payload = {
          arah: 'keluar',
          tanggal: $('#mj-tgl').value,
          no_bkk: bkkEl.value.trim(),
          akun: akunKeluarK,
          sumber_dana: sumberK,
          jenis_transaksi: 'Cas',
          nominal: Number($('#mj-nom').value),
          keterangan: $('#mj-ket').value.trim(),
          nama: namaK,
          santri_id: cocokK ? cocokK.id : '',
          kelas: cocokK ? (cocokK.kelas || '') : ''
        };
        if (!payload.tanggal || !(payload.nominal > 0)) return toast('Tanggal & nominal wajib diisi', 'error');
        if (!payload.nama) return toast('Nama santri wajib diisi untuk kas keluar khusus', 'error');
        /* uang saku: saldo santri 0 → entry kas keluar ditolak (sesuai aturan backend) */
        if (cfg.kode === 'us' && payload.nama) {
          const sUS = cocokK || upjCocokSantri(santri, payload.nama);
          if (sUS && (Number(sUS.saldo_us) || 0) <= 0) {
            return toast('Saldo uang saku ' + sUS.nama + ' Rp 0 — tidak bisa mencatat kas keluar uang saku', 'error');
          }
        }
        const btn = $('#mj-simpan');
        btn.disabled = true; btn.textContent = '⏳ Menyimpan…';
        try {
          const r = await API.post('/api/jurnal', payload);
          toast('Entry ' + cfg.akun + ' tersimpan — ' + (r.no_bkk || '')
            + (r && r.wa_antre ? ' • Info transaksi ke wali diantre' : ''));
          refreshSaldo();
          pageMutasi(kode);
        } catch (e) {
          btn.disabled = false; btn.textContent = '✔ Entry';
          toast(e.message, 'error');
        }
      };
    } else {
      const bMasuk = $('#m-ke-masuk'), bKeluar = $('#m-ke-keluar'), bKwit = $('#m-ke-kwitansi');
      if (bMasuk)  bMasuk.onclick  = () => bukaJurnalKas(cfg, 'masuk');
      if (bKeluar) bKeluar.onclick = () => bukaJurnalKas(cfg, 'keluar');
      if (bKwit)   bKwit.onclick   = () => { location.hash = '#/kwitansi'; };
    }
  }

  /* --- filter --- */
  pasangCari('m-q', () => STATE.mutasi[kode], () => pageMutasi(kode));
  const applyFilter = () => {
    STATE.mutasi[kode] = Object.assign({}, STATE.mutasi[kode], {
      dari: $('#m-dari').value, sampai: $('#m-sampai').value, q: $('#m-q').value.trim(),
      jenis_transaksi: $('#m-fjenis').value, santri_id: $('#m-santri').value
    });
    pageMutasi(kode);
  };
  ['m-dari', 'm-sampai', 'm-fjenis', 'm-santri'].forEach(id => $('#' + id).onchange = applyFilter);
  $('#m-reset').onclick = () => { STATE.mutasi[kode] = { tab: f.tab }; pageMutasi(kode); };
  $('#m-csv').onclick = () => {
    const head = ['Tanggal', 'No VCH', 'Arah', 'Nama', 'Akun', 'Sumber Dana', 'Jenis Transaksi', 'Masuk', 'Keluar', 'Saldo', 'Keterangan'];
    const rows = list.map(j => [
      j.tanggal, j.no_bkm || j.no_bkk || '', j.arah === 'masuk' ? 'Masuk' : 'Keluar', j.nama || '',
      j.akun || '', j.sumber_dana || '', j.jenis_transaksi || '',
      j.arah === 'masuk' ? j.nominal : '', j.arah === 'keluar' ? j.nominal : '', j.saldo, j.keterangan || ''
    ]);
    const rec = rekap.map((r, i) => [i + 1, r.nama, r.kelas || '-', r.saldo_awal, r.masuk, r.keluar, r.saldo]);
    downloadCsv(`mutasi-${cfg.sub}-${today()}.csv`, [
      ['LAPORAN MUTASI', cfg.akun.toUpperCase(), periodeTxt],
      ['Saldo Awal', data.saldo_awal, 'Total Masuk', data.total_masuk, 'Total Keluar', data.total_keluar, 'Saldo Akhir', data.saldo_akhir],
      [], head, ...rows,
      [], ['REKAP SALDO PER SANTRI'],
      ['No', 'Nama Santri', 'Kelas', 'Saldo Awal', 'Masuk', 'Keluar', 'Saldo Akhir'], ...rec
    ]);
  };

  /* --- aksi baris --- */
  $$('[data-medit]').forEach(b => b.onclick = () => {
    const j = list.find(x => x.id === b.dataset.medit);
    if (!j) return;
    JEDIT = j.id;
    STATE.jurnal = Object.assign({}, STATE.jurnal, {
      arah: j.arah === 'keluar' ? 'keluar' : 'masuk', preset: ''
    });
    toast('Membuka ' + (j.no_bkm || j.no_bkk || '') + ' di Entry Jurnal untuk diedit');
    if (location.hash.split('?')[0] === '#/entry-jurnal') pageJurnal();
    else location.hash = '#/entry-jurnal';
  });
  $$('[data-mdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus mutasi ini? Transaksi kas terkait ikut terhapus & saldo akun menyesuaikan.')) return;
    try { await API.del('/api/jurnal/' + b.dataset.mdel); toast('Mutasi dihapus'); refreshSaldo(); pageMutasi(kode); }
    catch (e) { toast(e.message, 'error'); }
  });
}

/* =========================================================
   SALDO AKUN PEMASUKAN
   ========================================================= */
async function pageSaldoAkun() {
  const f = Object.assign({ dari: '', sampai: '' }, STATE.saldoAkun);
  STATE.saldoAkun = f;
  const qs = new URLSearchParams();
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);
  const [data, set, bk] = await Promise.all([
    API.get('/api/saldo-akun' + (qs.toString() ? '?' + qs : '')),
    API.get('/api/pengaturan'),
    API.get('/api/saldo-bank')
  ]);
  const list = Array.isArray(data.list) ? data.list : [];
  const banks = Array.isArray(bk.banks) ? bk.banks : [];
  const riwayat = Array.isArray(bk.riwayat) ? bk.riwayat : [];
  const periodeTxt = (f.dari || f.sampai)
    ? `${f.dari ? tglLabel(f.dari) : 'Awal'} s/d ${f.sampai ? tglLabel(f.sampai) : 'Sekarang'}`
    : 'Seluruh periode';

  /* baris "Saldo awal" kartu Saldo CASH = input Saldo Awal Kas Tunai (pengaturan.saldo_awal),
     BUKAN saldo awal akun pemasukan; tahun carry-over tak punya input → pakai saldo awal efektif */
  const awalCash = Number(bk.carry) ? (bk.saldo_awal_cash || 0) : (bk.saldo_awal_kas_tunai || 0);

  /* ---------- Rekonsiliasi singkat: kartu Bank + CASH vs kartu Saldo Akhir ----------
     baris 2 = selisih dasar hitung (saldo awal kas khusus + saldo awal akun pemasukan
     − saldo awal kas tunai − saldo awal bank) → baris 1 + 2 harus = baris 3,
     sehingga SELISIH = 0 (hijau). Bila ≠ 0 (merah) Jurnal & Buku Kas belum sinkron. */
  const rekBankTot  = banks.reduce((a, b) => a + (Number(b.saldo) || 0), 0);
  const rekCash     = Number(bk.cash) || 0;
  const rekAwKk     = Number(bk.kas_khusus_awal) || 0;
  const rekAwAkun   = Number(bk.saldo_awal_akun_pemasukan) || 0;
  const rekAwKas    = Number(bk.saldo_awal_kas_tunai) || 0;
  const rekAwBank   = banks.reduce((a, b) => a + (Number(b.awal) || 0), 0);
  const rekBankCash = rekBankTot + rekCash;                       /* baris 1 */
  const rekJelas    = rekAwKk + rekAwAkun - rekAwKas - rekAwBank; /* baris 2 */
  const rekSalAkhir = rekBankCash + rekJelas;                     /* baris 1 + 2 */
  const rekSelisih  = Math.round(rekSalAkhir - (Number(data.total_saldo_akhir) || 0));
  const rekOk = rekSelisih === 0;
  const rekHl = rekOk ? 'var(--gold)' : 'var(--red)';

  const rekTabel = `<div class="table-wrap"><table>
    <thead><tr><th class="num" style="width:40px">NO</th><th>Keterangan</th><th class="num" style="width:170px">Nilai</th></tr></thead>
    <tbody>
      <tr><td class="num muted">1</td><td>Jumlah Saldo Bank (BRI + BSI + BPD) + Saldo CASH</td><td class="num">${fmt(rekBankCash)}</td></tr>
      <tr><td class="num muted">2</td><td>Penjelas selisih — lihat catatan di bawah</td><td class="num">${fmt(rekJelas)}</td></tr>
      <tr><td class="num muted">3</td><td>Saldo Akhir — kartu di bawah & Laporan Saldo Keuangan</td><td class="num"><strong>${fmt(data.total_saldo_akhir)}</strong></td></tr>
    </tbody>
    <tfoot><tr style="background:${rekOk ? 'var(--green-100)' : 'var(--red-soft)'}">
      <td style="color:${rekHl}"></td>
      <td style="color:${rekHl}"><strong>Selisih = baris 3 − baris 1 − baris 2 (harus 0)</strong></td>
      <td class="num" style="color:${rekHl}"><strong>${fmt(rekSelisih)}</strong></td>
    </tr></tfoot>
  </table></div>`;

  const rekCatatan = `Kenapa baris 1 belum sama dengan baris 3: kartu <strong>Bank + CASH</strong> memuat <strong>saldo awal kas tunai</strong> & <strong>saldo awal bank</strong> beserta seluruh mutasi kas — termasuk setoran & pengeluaran <strong>kas khusus</strong> yang seluruhnya dicatat lewat <strong>Cas</strong>, sehingga ikut menambah/mengurangi Saldo CASH — tetapi <strong>tidak</strong> memuat <strong>saldo awal kas khusus</strong> (uang saku, tabungan & tagihan lain — angka pembuka di kolom Data Santri, bukan kas fisik). Kartu <strong>Saldo Akhir</strong> (Laporan Saldo Keuangan) justru memuat <strong>saldo awal akun pemasukan</strong> & <strong>saldo awal kas khusus</strong>. Baris 2 adalah selisih keempat komponen itu: saldo awal kas khusus ${fmt(rekAwKk)} + saldo awal akun pemasukan ${fmt(rekAwAkun)} − saldo awal kas tunai ${fmt(rekAwKas)} − saldo awal bank ${fmt(rekAwBank)} = <strong>${fmt(rekJelas)}</strong>. Baris 1 + 2 = baris 3, jadi <strong>selisihnya 0</strong> — kedua kartu sudah seimbang.`;

  const kartuBank = [
    ...banks.map(b => `
      <div class="stat">
        <div class="stat-ico">🏦</div>
        <div class="stat-label">Saldo ${esc(b.kode)}</div>
        <div class="stat-value ${b.saldo < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(b.saldo)}</div>
        <div class="stat-sub">Saldo awal ${fmt(b.awal || 0)}</div>
        <div class="stat-sub"><button class="btn btn-sm" data-tarik="${b.kode}" title="Tarik tunai dari ${b.kode} — saldo bank berkurang, saldo cash otomatis bertambah" ${b.saldo > 0 ? '' : 'disabled'}>⬇ Tarik Tunai</button></div>
      </div>`).join(''),
    `
      <div class="stat saldo">
        <div class="stat-ico">💵</div>
        <div class="stat-label">Saldo CASH</div>
        <div class="stat-value ${bk.cash < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(bk.cash)}</div>
        <div class="stat-sub">Saldo awal${Number(bk.carry) ? '' : ' kas tunai'} ${fmt(awalCash)}</div>
        <div class="stat-sub">saldo awal kas tunai + mutasi kas — semua kas khusus lewat Cas</div>
        ${Number(bk.kas_khusus) ? `<div class="stat-sub">Kas khusus santri ${fmt(bk.kas_khusus)} (uang santri)</div>` : ''}
      </div>`
  ].join('');

  $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>SALDO AKUN PEMASUKAN</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo awal ${fmt(data.total_saldo_awal)} • Masuk ${fmt(data.total_masuk)} • Keluar ${fmt(data.total_keluar)} • <strong>Saldo akhir ${fmt(data.total_saldo_akhir)}</strong></p>
    </div>

    <div class="card">
      <div class="card-head"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3>Saldo Bank &amp; Cash</h3><button class="btn btn-sm" id="bk-awal" title="Isi saldo awal kas tunai & tiap bank — menambah Saldo Kas total">⚙ Saldo Awal</button></div><span class="muted">Saldo saat ini — tarik tunai memindahkan dana dari bank ke cash · ⚙ Saldo Awal mengatur saldo awal kas tunai & per bank</span></div>
      <div class="card-pad">
        <div class="grid grid-4">${kartuBank}</div>
      </div>
      <div class="card-head" style="border-top:1px solid var(--border)"><h3>Rekonsiliasi — Bank + Cash vs Saldo Akhir</h3><span class="muted">selisih harus 0</span></div>
      <div class="card-pad">
        ${rekTabel}
        <p class="hint muted">${rekCatatan}</p>
      </div>
      ${riwayat.length ? `
      <div class="card-head" style="border-top:1px solid var(--border)"><h3>Riwayat Tarik Tunai (${riwayat.length})</h3><span class="muted">saldo bank berkurang — saldo cash otomatis bertambah</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Tanggal</th><th>Bank</th><th>Keterangan</th><th class="num">Nominal</th><th></th></tr></thead>
        <tbody>${riwayat.map((r, i) => `
          <tr>
            <td class="num muted">${i + 1}</td>
            <td class="nowrap">${tglLabel(r.tanggal)}</td>
            <td><span class="badge bank${['BRI', 'BSI', 'BPD'].includes(r.bank) ? ' bank-' + String(r.bank).toLowerCase() : ''}">${esc(r.bank)}</span></td>
            <td>${esc(r.keterangan || '-')}</td>
            <td class="num neg">${fmt(r.nominal)}</td>
            <td class="actions"><button class="btn btn-sm btn-danger" data-ttdel="${r.id}" title="Batalkan tarik tunai">Hapus</button></td>
          </tr>`).join('')}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="4"><strong>Total ${riwayat.length} tarik tunai</strong></td>
          <td class="num neg"><strong>${fmt(riwayat.reduce((a, r) => a + (Number(r.nominal) || 0), 0))}</strong></td><td></td>
        </tr></tfoot>
      </table></div>` : ''}
    </div>

    <div class="grid grid-4 mt">
      <div class="stat saldo"><div class="stat-ico">🏦</div><div class="stat-label">Saldo Akhir</div><div class="stat-value" style="font-size:19px">${fmt(data.total_saldo_akhir)}</div><div class="stat-sub">${list.length} akun aktif</div></div>
      <div class="stat masuk"><div class="stat-ico">⬆️</div><div class="stat-label">Total Masuk</div><div class="stat-value" style="font-size:19px">${fmt(data.total_masuk)}</div><div class="stat-sub">periode ditampilkan</div></div>
      <div class="stat keluar"><div class="stat-ico">⬇️</div><div class="stat-label">Total Keluar</div><div class="stat-value" style="font-size:19px">${fmt(data.total_keluar)}</div><div class="stat-sub">periode ditampilkan</div></div>
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">Saldo Awal</div><div class="stat-value" style="font-size:19px">${fmt(data.total_saldo_awal)}</div><div class="stat-sub">sebelum periode</div></div>
    </div>

    <div class="filters card card-pad mt no-print">
      <div class="field"><label>Dari</label><input type="date" id="sa-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="sa-sampai" value="${f.sampai}"></div>
      <button class="btn" id="sa-reset">Reset</button>
      <button class="btn" id="sa-csv">⬇ CSV</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>Saldo per Akun Pemasukan (${list.length})</h3><span class="muted">Saldo akhir = saldo awal + masuk − keluar</span></div>
      <div class="table-wrap">
        ${list.length ? `<table>
          <thead><tr><th class="num">NO</th><th>Nama Akun</th><th class="num">Saldo Awal</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo Akhir</th></tr></thead>
          <tbody>${list.map((r, i) => `
            <tr>
              <td class="num muted">${i + 1}</td>
              <td>${esc(r.nama)}</td>
              <td class="num">${r.saldo_awal ? fmt(r.saldo_awal) : '<span class="muted">—</span>'}</td>
              <td class="num pos">${r.masuk ? fmt(r.masuk) : ''}</td>
              <td class="num neg">${r.keluar ? fmt(r.keluar) : ''}</td>
              <td class="num"><strong class="${r.saldo_akhir < 0 ? 'neg' : ''}">${fmt(r.saldo_akhir)}</strong></td>
            </tr>`).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)">
            <td colspan="2"><strong>Total ${list.length} akun</strong></td>
            <td class="num"><strong>${fmt(data.total_saldo_awal)}</strong></td>
            <td class="num pos"><strong>${fmt(data.total_masuk)}</strong></td>
            <td class="num neg"><strong>${fmt(data.total_keluar)}</strong></td>
            <td class="num"><strong>${fmt(data.total_saldo_akhir)}</strong></td>
          </tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">🧾</div><p>Belum ada mutasi akun pemasukan pada filter ini.</p></div>`}
      </div>
    </div>`;

  const applyFilter = () => {
    STATE.saldoAkun = { dari: $('#sa-dari').value, sampai: $('#sa-sampai').value };
    pageSaldoAkun();
  };
  ['sa-dari', 'sa-sampai'].forEach(id => $('#' + id).onchange = applyFilter);
  $('#sa-reset').onclick = () => { STATE.saldoAkun = {}; pageSaldoAkun(); };
  $$('[data-tarik]').forEach(b => b.onclick = () => {
    const kode = b.dataset.tarik;
    const x = banks.find(v => v.kode === kode);
    modalTarikTunai(kode, x ? Number(x.saldo) : 0);
  });
  $$('[data-ttdel]').forEach(b => b.onclick = async () => {
    if (!confirm('Batalkan tarik tunai ini? Saldo bank & saldo cash akan kembali seperti semula.')) return;
    try { await API.del('/api/saldo-bank/' + b.dataset.ttdel); toast('Tarik tunai dibatalkan'); refreshSaldo(); pageSaldoAkun(); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('#bk-awal').onclick = () => modalSaldoAwalBank(bk);
  $('#sa-csv').onclick = () => {
    const awalBank = banks.reduce((a, b) => a + (Number(b.awal) || 0), 0);
    downloadCsv(`saldo-akun-pemasukan-${today()}.csv`, [
      ['SALDO AKUN PEMASUKAN', periodeTxt],
      ['Saldo Awal', data.total_saldo_awal, 'Total Masuk', data.total_masuk, 'Total Keluar', data.total_keluar, 'Saldo Akhir', data.total_saldo_akhir],
      [],
      ['SALDO BANK & CASH', 'Saldo', 'Saldo Awal'],
      ...banks.map(b => [b.nama, b.saldo, b.awal || 0]),
      ['CASH', bk.cash, ''],
      ['Total (Bank + Cash)', rekBankCash, awalBank],
      ['Kas khusus santri (uang santri — ada di dalam Bank/Cash)', bk.kas_khusus || 0, ''],
      [],
      ['REKONSILIASI — BANK + CASH vs SALDO AKHIR', 'Nilai'],
      [1, 'Jumlah Saldo Bank + Saldo CASH', rekBankCash],
      [2, 'Penjelas selisih', rekJelas],
      [3, 'Saldo Akhir (kartu & Laporan Saldo)', data.total_saldo_akhir],
      ['Selisih (harus 0)', rekSelisih],
      ['rincian baris 2: saldo awal kas khusus', rekAwKk],
      ['rincian baris 2: saldo awal akun pemasukan', rekAwAkun],
      ['rincian baris 2: - saldo awal kas tunai', -rekAwKas],
      ['rincian baris 2: - saldo awal bank', -rekAwBank],
      [],
      ['NO', 'Nama Akun', 'Saldo Awal', 'Masuk', 'Keluar', 'Saldo Akhir'],
      ...list.map((r, i) => [i + 1, r.nama, r.saldo_awal, r.masuk, r.keluar, r.saldo_akhir])
    ]);
  };
}

/* Modal tarik tunai dari bank — saldo bank berkurang, saldo cash otomatis bertambah */
function modalTarikTunai(bank, saldo) {
  openModal('Tarik Tunai — ' + bank, `
    <div class="field"><label>Tanggal</label><input type="date" id="tt-tgl" value="${today()}"></div>
    <div class="field"><label>Nominal (Rp)</label><input type="number" id="tt-nom" min="1" step="1000" max="${Math.floor(saldo)}" placeholder="0"></div>
    <div class="field"><label>Keterangan</label><input id="tt-ket" placeholder="mis. tarik tunai untuk kas kegiatan"></div>
    <p class="hint muted">Saldo ${esc(bank)} saat ini <strong>${fmt(saldo)}</strong> — saldo bank berkurang & saldo CASH otomatis bertambah sebesar nominal yang ditarik.</p>
  `, `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="tt-simpan">✔ Simpan Tarik Tunai</button>`);

  $('#tt-simpan').onclick = async () => {
    const nominal = Number($('#tt-nom').value);
    if (!nominal || nominal <= 0) return toast('Nominal harus lebih dari 0', 'error');
    const btn = $('#tt-simpan');
    btn.disabled = true;
    try {
      await API.post('/api/saldo-bank?act=tarik-tunai', {
        bank, tanggal: $('#tt-tgl').value, nominal, keterangan: $('#tt-ket').value
      });
      closeModal();
      toast(`Tarik tunai ${fmt(nominal)} dari ${bank} tersimpan — saldo cash bertambah`);
      refreshSaldo();
      pageSaldoAkun();
    } catch (e) {
      btn.disabled = false;
      toast(e.message, 'error');
    }
  };
}

/* Modal saldo awal per bank — mengisi/mengubah saldo awal BRI/BSI/BPD,
   nilai ini menambah Saldo Kas total & saldo tiap bank */
function modalSaldoAwalBank(bk) {
  const awal = bk.saldo_awal_bank || {};
  const carry = !!bk.carry;
  const banks = Array.isArray(bk.banks) ? bk.banks : [];
  const isi = carry
    ? `<p class="hint muted">Tahun aktif memakai saldo akhir tahun sebelumnya — saldo awal tiap bank & kas tunai dihitung otomatis dan tidak bisa diubah dari sini. Saldo bank saat ini:</p>
       <ul style="margin:0;padding-left:18px">${banks.map(b => `<li>${esc(b.nama)}: <strong>${fmt(b.saldo)}</strong></li>`).join('')}</ul>`
    : `<div class="field"><label>Saldo Awal Kas Tunai (Rp)</label><input type="number" id="ab-cas" step="1000" value="${Number(bk.saldo_awal_kas_tunai) || 0}"></div>
       <div class="field"><label>Total Saldo Awal Bank</label><input id="ab-total" readonly value="0"></div>
       ${['BRI', 'BSI', 'BPD'].map(k => `<div class="field"><label>Saldo Awal ${k} (Rp)</label><input type="number" id="ab-${k.toLowerCase()}" step="1000" value="${Number(awal[k]) || 0}"></div>`).join('')}
       <p class="hint muted">Nilai <strong>Saldo Awal Kas Tunai</strong> ini tampil sebagai baris <em>Saldo awal kas tunai</em> di kartu Saldo CASH. <strong>Saldo awal akun pemasukan</strong> (Kelola Akun) <strong>tidak ikut</strong> menambah Saldo CASH maupun Saldo Kas di halaman ini — tetap tercatat di tabel Kelola Akun &amp; Laporan Saldo Keuangan; saldo awal uang saku, tabungan &amp; tagihan lain juga tidak ikut (bukan kas fisik). Saldo awal bank menambah <strong>Saldo Kas total</strong> (transaksi & tarik tunai menghitung di atasnya).</p>`;
  openModal('⚙ Saldo Awal Bank', isi, carry
    ? `<button class="btn" onclick="closeModal()">Tutup</button>`
    : `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="ab-simpan">✔ Simpan</button>`);
  if (carry) return;

  const hitungTotal = () => {
    const t = ['BRI', 'BSI', 'BPD'].reduce((a, k) => a + (Number($('#ab-' + k.toLowerCase()).value) || 0), 0);
    $('#ab-total').value = t.toLocaleString('id-ID');
  };
  ['BRI', 'BSI', 'BPD'].forEach(k => { const el = $('#ab-' + k.toLowerCase()); if (el) { el.oninput = hitungTotal; } });
  hitungTotal();

  const btn = $('#ab-simpan');
  if (!btn) return;
  btn.onclick = async () => {
    const body = { CAS: $('#ab-cas').value };
    ['BRI', 'BSI', 'BPD'].forEach(k => { body[k] = $('#ab-' + k.toLowerCase()).value; });
    btn.disabled = true;
    try {
      await API.post('/api/saldo-bank?act=saldo-awal', body);
      closeModal();
      toast('Saldo awal kas tunai & bank tersimpan — Saldo CASH dan Saldo Kas diperbarui');
      refreshSaldo();
      pageSaldoAkun();
    } catch (e) {
      btn.disabled = false;
      toast(e.message, 'error');
    }
  };
}

/* =========================================================
   DASHBOARD UPJ — kartu Saldo Pengeluaran + tombol Tarik Tunai,
   3 kartu pot (Uang Saku / Tabungan / Tagihan Lain), jumlah
   jurnal kas keluar & pintu cepat ke mutasi kas khusus
   ========================================================= */
async function pageUpjDashboard() {
  const c = $('#content');
  c.innerHTML = `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat data…</p></div>`;

  let d, set, jk;
  try {
    [d, set, jk] = await Promise.all([
      API.get('/api/kaskus-keluar'),
      API.get('/api/pengaturan'),
      API.get('/api/jurnal')     /* server: arah dipaksa keluar + kas khusus (utk sinkron) & yang dicatat UPJ */
    ]);
  } catch (e) {
    c.innerHTML = `<div class="empty"><div class="empty-ico">⚠️</div><p>${esc(e.message || e)}</p>
      <button class="btn" id="upj-ulang">Coba Lagi</button></div>`;
    const u = $('#upj-ulang'); if (u) u.onclick = () => pageUpjDashboard();
    return;
  }

  const pot       = Array.isArray(d.pot) ? d.pot : [];
  const saldo     = Number(d.saldo_pengeluaran) || 0;
  const riwayatJk = Array.isArray(jk) ? jk : [];
  const jmlJk     = riwayatJk.length;
  const totJk     = riwayatJk.reduce((a, x) => a + (Number(x.nominal) || 0), 0);
  const riil      = Number(d.saldo_kas_khusus) || 0;
  $('#sidebarSaldo').textContent = fmt(saldo);

  const potKartu = pot.map(p => `
    <div class="stat">
      <div class="stat-ico">🪙</div>
      <div class="stat-label">${esc(p.akun)}</div>
      <div class="stat-value ${p.saldo < 0 ? 'neg' : ''}" style="font-size:18px">${fmt(p.saldo)}</div>
      <div class="stat-sub">Masuk ${fmt(p.masuk)} • Keluar ${fmt(p.keluar)}</div>
    </div>`).join('');

  c.innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>DASHBOARD KAS KHUSUS — UPJ</strong> — Seluruh periode (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo Pengeluaran (UPJ) <strong>${fmt(saldo)}</strong> • ${d.jumlah || 0} transaksi dicatat UPJ • Jumlah jurnal kas keluar <strong>${jmlJk}</strong> (total ${fmt(totJk)})</p>
    </div>

    <div class="card">
      <div class="card-head"><h3>📤 Saldo Pengeluaran</h3>
        <span class="muted">saldo berjalan kas keluar yang <strong>dicatat lewat halaman Jurnal Kas Keluar</strong> — mulai 0, bisa minus</span></div>
      <div class="card-pad">
        <div style="display:flex;gap:14px;align-items:stretch;flex-wrap:wrap">
          <div class="stat saldo" style="flex:1;min-width:250px">
            <div class="stat-ico">📤</div>
            <div class="stat-label">Saldo Pengeluaran</div>
            <div class="stat-value ${saldo < 0 ? 'neg' : ''}" id="kkj-saldo">${fmt(saldo)}</div>
            <div class="stat-sub">${d.jumlah || 0} transaksi dicatat UPJ • saldo riil 3 akun ${fmt(riil)} • periode Seluruh periode</div>
          </div>
          <div class="stat" style="display:flex;flex-direction:column;justify-content:center;min-width:230px">
            <div class="stat-label">Tindakan</div>
            <button class="btn btn-primary" id="kkj-tarik-admin" style="margin-top:10px" ${saldo < 0 ? '' : 'disabled'}>⬇ Tarik Tunai dari Kas Admin</button>
            <p class="hint muted" style="margin:8px 0 0">Dari <strong>Saldo Kas admin</strong> → saldo pengeluaran UPJ naik (<strong>minus menyusut</strong>).</p>
          </div>
        </div>
        <div class="grid grid-3 mt">${potKartu || '<p class="muted">Belum ada akun kas khusus.</p>'}</div>
      </div>
    </div>

    <div class="grid grid-3 mt">
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">Jumlah Jurnal Kas Keluar</div>
        <div class="stat-value">${jmlJk}</div>
        <div class="stat-sub">total keluar kas khusus + yang dicatat UPJ ${fmt(totJk)} — sinkron dengan jurnal pengurus</div></div>
      <div class="stat masuk"><div class="stat-ico">📤</div><div class="stat-label">Dicatat UPJ</div>
        <div class="stat-value">${d.jumlah || 0}</div>
        <div class="stat-sub">total ${fmt(d.total_keluar || 0)} — lewat halaman Jurnal Kas Keluar</div></div>
      <div class="stat saldo"><div class="stat-ico">🏦</div><div class="stat-label">Saldo Riil 3 Akun</div>
        <div class="stat-value ${riil < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(riil)}</div>
        <div class="stat-sub">Uang Saku + Tabungan + Tagihan Lain — acuan tarik tunai</div></div>
    </div>

    <div class="card card-pad mt no-print" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <div style="max-width:640px">
        <strong>🗂️ Mutasi Kas Khusus</strong>
        <p class="muted" style="margin:4px 0 0;font-size:12.5px">Buka halaman mutasi (sisi masuk &amp; keluar) untuk Uang Saku, Tabungan, dan Tagihan Lain-lain — rekap saldonya ada di menu <strong>Rekap Saldo</strong>.</p>
      </div>
      <div class="flex" style="flex-wrap:wrap;gap:8px">
        <button class="btn" data-kkmenu="mutasi-us">🪙 Uang Saku</button>
        <button class="btn" data-kkmenu="mutasi-tab">🏦 Tabungan</button>
        <button class="btn" data-kkmenu="mutasi-lain">📄 Tagihan Lain</button>
      </div>
    </div>`;

  /* --- tarik tunai dari kas admin --- */
  const bTarikAdmin = $('#kkj-tarik-admin');
  if (bTarikAdmin) bTarikAdmin.onclick = () => modalTarikTunaiAdmin(saldo);
  /* --- pintu cepat ke halaman mutasi kas khusus --- */
  $$('[data-kkmenu]').forEach(b => b.onclick = () => { location.hash = '#/' + b.dataset.kkmenu; });
}

/* =========================================================
   JURNAL KAS KELUAR (halaman UPJ) — form entry satu baris +
   riwayat pencatatan UPJ; kartu saldo & tarik tunai ada di Dashboard
   ========================================================= */
async function pageKaskusKeluar() {
  const f = Object.assign({ dari: '', sampai: '', q: '' }, STATE.kaskusKeluar);
  STATE.kaskusKeluar = f;
  const c = $('#content');
  c.innerHTML = `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat data…</p></div>`;

  const qs = new URLSearchParams();
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);
  if (f.q) qs.set('q', f.q);

  let d, set, akunP;
  try {
    [d, set, akunP] = await Promise.all([
      API.get('/api/kaskus-keluar' + (qs.toString() ? '?' + qs : '')),
      API.get('/api/pengaturan'),
      API.get('/api/akun').catch(() => ({}))
    ]);
  } catch (e) {
    c.innerHTML = `<div class="empty"><div class="empty-ico">⚠️</div><p>${esc(e.message || e)}</p>
      <button class="btn" id="kkj-ulang">Coba Lagi</button></div>`;
    const u = $('#kkj-ulang'); if (u) u.onclick = () => pageKaskusKeluar();
    return;
  }

  const pot         = Array.isArray(d.pot) ? d.pot : [];
  const riw         = Array.isArray(d.riwayat) ? d.riwayat : [];
  const akunKeluar  = Array.isArray(d.akun_keluar) ? d.akun_keluar : [];
  const pemasukan   = (akunP && Array.isArray(akunP.pemasukan)) ? akunP.pemasukan : [];
  const saldo       = Number(d.saldo_pengeluaran) || 0;
  const periodeTxt  = (f.dari || f.sampai)
    ? `${f.dari ? tglLabel(f.dari) : 'Awal'} s/d ${f.sampai ? tglLabel(f.sampai) : 'Sekarang'}`
    : 'Seluruh periode';
  $('#sidebarSaldo').textContent = fmt(saldo);

  const peta = (akunP && akunP.peta) || {};
  /* user sudah pindah halaman saat data dimuat → jangan timpa konten halaman baru */
  if (STATE.page !== 'kaskus-keluar') return;

  const barisRiw = (j, i) => {
    const penerima = j.dibayarkan || j.nama || '';
    const ket = (penerima ? esc(penerima) + ' • ' : '')
      + (j.keterangan ? `<br><small class="muted">${esc(j.keterangan)}</small>` : '');
    const sumberLbl = j.tipe === 'setor-admin' ? 'Kas Admin' : (j.sumber_dana || '');
    return `
      <tr>
        <td class="nowrap">${tglLabel(j.tanggal)}</td>
        <td class="nowrap"><strong>${esc(j.no_bkk || '')}</strong></td>
        <td><span class="badge cash">${esc(sumberLbl)}</span></td>
        <td>${esc(j.akun || '')}</td>
        <td>${ket || '<span class="muted">—</span>'}</td>
        <td><span class="badge ${j.jenis_transaksi === 'Cas' ? 'cash' : 'bank'}${['BRI', 'BSI', 'BPD'].includes(j.jenis_transaksi) ? ' bank-' + String(j.jenis_transaksi).toLowerCase() : ''}">${esc(j.jenis_transaksi || '')}</span></td>
        <td class="num neg">${fmt(j.nominal)}</td>
        <td class="actions"><button class="btn btn-sm btn-danger" data-kkdel="${esc(j.id)}" data-kktipe="${esc(j.tipe || '')}">Hapus</button></td>
      </tr>`;
  };

  cariSebelum('kkj-q');
  c.innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>LAPORAN JURNAL KAS KELUAR</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo Pengeluaran (UPJ) <strong>${fmt(saldo)}</strong> • ${d.jumlah || 0} transaksi dicatat UPJ • Keluar periode ${fmt(d.total_keluar || 0)}</p>
    </div>

    <div class="card card-pad mt no-print">
      <div class="card-head" style="border:none;padding:0 0 10px"><h3>✏️ Entry Kas Keluar</h3>
        <span class="muted">format <strong>Jurnal Kas admin — tanpa preset</strong>: sumber dana bebas (kas khusus maupun Kas/Bank dsb.); pilih sumber kas khusus → Akun Pengeluaran &amp; Dibayarkan mengikuti kas khusus</span></div>
      <div class="entry-grid entry-row">
        <div class="field"><label>Tanggal</label><input type="date" id="kkj-tgl" value="${today()}"></div>
        <div class="field"><label>No BKK</label><input id="kkj-bkk" placeholder="otomatis"></div>
        <div class="field grow" id="kkj-f-akun"><label>Akun Pengeluaran</label>
          <select id="kkj-akun"><option value="">— Pilih akun pengeluaran —</option>${akunKeluar.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}</select></div>
        <div class="field grow"><label>Kas Keluar dari Akun Pemasukan</label>
          <select id="kkj-sumber"><option value="">— Pilih sumber dana —</option>${pemasukan.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}</select></div>
        ${peranUpj() ? '' : `<div class="field"><label>Jenis Transaksi</label><select id="kkj-jenis">${['Cas', 'BRI', 'BSI', 'BPD'].map(v => `<option ${v === 'Cas' ? 'selected' : ''}>${v}</option>`).join('')}</select></div>`}
        <div class="field"><label>Nominal (Rp)</label><input type="number" id="kkj-nom" min="1" step="1000" placeholder="0"></div>
        <div class="field grow" id="kkj-f-dib"><label>Dibayarkan kepada</label><input id="kkj-dib" placeholder="diketik manual — tampil di kwitansi BKK"></div>
        <div class="field grow"><label>Keterangan</label><input id="kkj-ket" placeholder="mis. Listrik aula November"></div>
        <div class="field field-btn"><label>&nbsp;</label>
          <div class="flex">
            <button class="btn btn-primary" id="kkj-simpan">✔ Entry</button>
            <button class="btn" id="kkj-reset">Reset</button>
          </div>
        </div>
      </div>
      <div class="bukti-box" id="kkj-bukti-keluar">
        <div class="bukti-grid">
          <div class="bukti-col">
            <strong>📷 Foto Nota</strong>
            <div class="upload-row">
              <img class="up-prev" id="kkj-nt-prev" hidden alt="foto nota">
              <input type="file" id="kkj-nt-file" accept="image/*" hidden>
              <button type="button" class="btn btn-sm" id="kkj-nt-pick">📁 Pilih foto nota</button>
              <button type="button" class="btn btn-sm btn-danger" id="kkj-nt-del" hidden>✕ Hapus</button>
            </div>
            <span class="hint muted">Nota / str pembayaran — dicetak pada kwitansi BKK; klik pratinjau untuk memperbesar.</span>
          </div>
          <div class="bukti-col">
            <strong>✍️ Tanda Tangan Penerima <span class="muted">(bila tanpa nota)</span></strong>
            <div class="upload-row">
              <img class="up-prev ttd" id="kkj-ttd-prev" hidden alt="tanda tangan penerima">
              <button type="button" class="btn btn-sm" id="kkj-ttd-open">✍️ Buat Tanda Tangan</button>
              <button type="button" class="btn btn-sm btn-danger" id="kkj-ttd-del" hidden>✕ Hapus</button>
            </div>
            <span class="hint muted">Ditandatangani langsung di layar (canvas) — tampil pada kolom penerima kwitansi BKK.</span>
          </div>
        </div>
      </div>
      <p class="hint muted" style="margin-top:10px">Kas keluar dicatat ke rekening sesuai <strong>sumber dana</strong> &amp; <strong>akun pengeluaran</strong> yang dipilih — sumber kas khusus mengunci akun keluar otomatis; kas &amp; laporan ikut menyesuaikan.</p>
    </div>

    <div class="filters card card-pad mt no-print">
      <div class="field grow"><label>Cari</label><input id="kkj-q" value="${esc(f.q)}" placeholder="No BKK, akun, nama, atau keterangan…"></div>
      <div class="field"><label>Dari</label><input type="date" id="kkj-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="kkj-sampai" value="${f.sampai}"></div>
      <button class="btn" id="kkj-filter-reset">Reset</button>
      <button class="btn" id="kkj-csv">⬇ CSV</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>📤 Riwayat Kas Keluar Dicatat UPJ (${riw.length})</h3>
        <span class="muted">Keluar periode ${fmt(d.total_keluar || 0)} — hanya yang dicatat lewat halaman ini; hapus juga membatalkan transaksinya</span></div>
      <div class="table-wrap">
        ${riw.length ? `<table>
          <thead><tr><th>Tanggal</th><th>No BKK</th><th>Sumber</th><th>Akun</th><th>Dibayarkan / Keterangan</th><th>Jenis</th><th class="num">Nominal</th><th class="actions"></th></tr></thead>
          <tbody>${riw.map(barisRiw).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)">
            <td colspan="6"><strong>Total ${riw.length} transaksi</strong></td>
            <td class="num neg"><strong>${fmt(d.total_keluar || 0)}</strong></td><td class="actions"></td>
          </tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">📤</div><p>Belum ada kas keluar pada filter ini.</p></div>`}
      </div>
    </div>`;

  /* --- entry kas keluar: format Jurnal Kas admin — tanpa preset (sumber dana bebas, nama tak dirender) --- */
  buktiReset();
  buktiPasangFile('kkj-nt-pick', 'kkj-nt-file', 'kkj-nt-prev', 'kkj-nt-del', 'nota');
  const bTTD = $('#kkj-ttd-open');
  if (bTTD) bTTD.onclick = () => modalTandaTangan((url) => { JB64.ttd = url; JHAPUS.ttd = false; buktiPreview('kkj-ttd-prev', 'kkj-ttd-del', url); });
  const bTTDdel = $('#kkj-ttd-del');
  if (bTTDdel) bTTDdel.onclick = () => { JB64.ttd = ''; JHAPUS.ttd = true; buktiPreview('kkj-ttd-prev', 'kkj-ttd-del', ''); };

  const bkkEl = $('#kkj-bkk');
  const autoBkk = { on: true };
  /* user mengetik sendiri → nomor tak lagi ditimpa; user mengosongkan lagi → otomatis aktif */
  bkkEl.addEventListener('input', () => { autoBkk.on = bkkEl.value.trim() === ''; });
  const sumberEl = $('#kkj-sumber');
  const akunEl   = $('#kkj-akun');
  const fAkun    = $('#kkj-f-akun');
  const fDib     = $('#kkj-f-dib');
  /* akun keluar kanonik utk sumber kas khusus — resolusi rename, dicek ke daftar akun pengeluaran */
  const akunKeluarDari = (cfg) => {
    if (!cfg) return '';
    const kini = upjAkunKini(cfg.akunKeluar, peta);
    if (akunKeluar.includes(kini)) return kini;
    const lo = String(kini).toLowerCase();
    return akunKeluar.find(a => String(a).toLowerCase() === lo) || '';
  };
  /* persis jurnalToggleKKKeluar admin: sumber kas khusus → sembunyikan Akun Pengeluaran
     & Dibayarkan, akun keluar terisi otomatis; sumber lain (Kas/Bank/…) → kedua kolom tampil */
  const toggleKK = () => {
    const cfg = upjCfgDariSumber(sumberEl.value, peta);
    const isKK = !!cfg;
    if (fAkun) fAkun.hidden = isKK;
    if (fDib) fDib.hidden = isKK;
    if (isKK) {
      const harap = akunKeluarDari(cfg);
      const kini  = akunEl.value || '';
      /* isi bila kosong; ganti juga bila akun kanonik kas khusus LAIN (sisa pilihan sebelumnya) */
      const sisaKKLain = kini !== '' && kini !== harap
        && Object.values(MUTASI_CFG).some(c => kini === akunKeluarDari(c));
      if (kini === '' || sisaKKLain) akunEl.value = harap;
    }
    upjIsiNoBkk(bkkEl, sumberEl.value, autoBkk);
  };
  sumberEl.onchange = toggleKK;
  $('#kkj-reset').onclick = () => {
    $('#kkj-tgl').value = today(); $('#kkj-nom').value = ''; $('#kkj-ket').value = '';
    akunEl.value = ''; $('#kkj-dib').value = ''; sumberEl.value = '';
    const jJenisK = $('#kkj-jenis'); if (jJenisK) jJenisK.value = 'Cas';
    autoBkk.on = true; bkkEl.value = '';
    buktiReset();
    buktiPreview('kkj-nt-prev', 'kkj-nt-del', ''); buktiPreview('kkj-ttd-prev', 'kkj-ttd-del', '');
    toggleKK();
  };
  $('#kkj-simpan').onclick = async () => {
    const payload = {
      arah: 'keluar',
      tanggal: $('#kkj-tgl').value,
      no_bkk: bkkEl.value.trim(),
      akun: akunEl.value,
      sumber_dana: sumberEl.value,
      /* pengguna UPJ: field Jenis Transaksi disembunyikan — selalu Cas */
      jenis_transaksi: (peranUpj() || !$('#kkj-jenis')) ? 'Cas' : $('#kkj-jenis').value,
      nominal: Number($('#kkj-nom').value),
      keterangan: $('#kkj-ket').value.trim(),
      dibayarkan: $('#kkj-dib').value.trim()
    };
    buktiKePayload(payload, 'nota', 'bukti_nota_b64', 'hapus_bukti_nota');
    buktiKePayload(payload, 'ttd', 'ttd_b64', 'hapus_ttd_penerima');
    if (!payload.tanggal || !payload.akun || !payload.sumber_dana || !(payload.nominal > 0)) {
      return toast('Tanggal, akun pengeluaran, sumber dana & nominal wajib diisi', 'error');
    }
    const btn = $('#kkj-simpan');
    btn.disabled = true; btn.textContent = '⏳ Menyimpan…';
    try {
      const r = await API.post('/api/jurnal', payload);
      toast('Entry kas keluar tersimpan — ' + (r.no_bkk || '')
        + (r && r.wa_antre ? ' • Info transaksi ke wali diantre' : ''));
      STATE.kaskusKeluar = {};
      pageKaskusKeluar();
    } catch (e) {
      btn.disabled = false; btn.textContent = '✔ Entry';
      toast(e.message, 'error');
    }
  };

  /* --- filter --- */
  pasangCari('kkj-q', () => STATE.kaskusKeluar, () => pageKaskusKeluar());
  const applyFilter = () => {
    STATE.kaskusKeluar = { dari: $('#kkj-dari').value, sampai: $('#kkj-sampai').value, q: $('#kkj-q').value.trim() };
    pageKaskusKeluar();
  };
  ['kkj-dari', 'kkj-sampai'].forEach(id => $('#' + id).onchange = applyFilter);
  $('#kkj-filter-reset').onclick = () => { STATE.kaskusKeluar = {}; pageKaskusKeluar(); };
  $('#kkj-csv').onclick = () => {
    downloadCsv(`kas-khusus-keluar-${today()}.csv`, [
      ['KAS KHUSUS KELUAR', periodeTxt],
      ['Saldo Pengeluaran', saldo, 'Total Keluar Periode', d.total_keluar || 0],
      [], ['SALDO PER AKUN KAS KHUSUS'],
      ['Akun', 'Masuk', 'Keluar', 'Saldo'], ...pot.map(p => [p.akun, p.masuk, p.keluar, p.saldo]),
      [], ['TOTAL', '', '', saldo],
      [], ['NO BKK', 'Tanggal', 'Sumber Dana', 'Akun', 'Dibayarkan', 'Jenis', 'Nominal', 'Keterangan'],
      ...riw.map((j, i) => [i + 1, j.no_bkk || '', (j.tipe === 'setor-admin' ? 'Kas Admin' : (j.sumber_dana || '')), j.akun || '', j.dibayarkan || j.nama || '',
        j.jenis_transaksi || '', j.nominal, j.keterangan || ''])
    ]);
  };

  /* --- hapus transaksi --- */
  $$('[data-kkdel]').forEach(b => b.onclick = async () => {
    const isSetor = b.dataset.kktipe === 'setor-admin';
    const msg = isSetor
      ? 'Hapus transaksi ini? Saldo pengeluaran akan kembali berkurang (kas admin ikut pulih).'
      : 'Hapus transaksi kas keluar ini? Saldo pengeluaran akan bertambah kembali.';
    if (!confirm(msg)) return;
    try { await API.del('/api/jurnal/' + b.dataset.kkdel); toast('Transaksi dihapus'); pageKaskusKeluar(); }
    catch (e) { toast(e.message, 'error'); }
  });
}

/* =========================================================
   REKAP SALDO (khusus UPJ) — saldo ketiga akun kas khusus
   SINKRON dengan jurnal pengurus (akun admin): masuk, keluar,
   saldo riil + rekap saldo per santri per akun (tab)
   ========================================================= */
async function pageRekapSaldoUpj() {
  const c = $('#content');
  c.innerHTML = `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat data…</p></div>`;

  const f = Object.assign({ akun: 'us', dari: '', sampai: '' }, STATE.rekapSaldo);
  if (!MUTASI_CFG[f.akun]) f.akun = 'us';
  STATE.rekapSaldo = f;
  const cfg = MUTASI_CFG[f.akun];

  const qsM = new URLSearchParams({ sub: cfg.sub });
  if (f.dari) qsM.set('dari', f.dari);
  if (f.sampai) qsM.set('sampai', f.sampai);

  let d, mut, set;
  try {
    [d, mut, set] = await Promise.all([
      API.get('/api/kaskus-keluar'),
      API.get('/api/mutasi?' + qsM),
      API.get('/api/pengaturan')
    ]);
  } catch (e) {
    c.innerHTML = `<div class="empty"><div class="empty-ico">⚠️</div><p>${esc(e.message || e)}</p>
      <button class="btn" id="rs-ulang">Coba Lagi</button></div>`;
    const u = $('#rs-ulang'); if (u) u.onclick = () => pageRekapSaldoUpj();
    return;
  }
  /* user sudah pindah halaman saat data dimuat → jangan timpa konten halaman baru */
  if (STATE.page !== 'rekap-saldo') return;

  const pot   = Array.isArray(d.pot) ? d.pot : [];
  const rekap = Array.isArray(mut.per_santri) ? mut.per_santri : [];
  const totMasuk  = pot.reduce((a, p) => a + (Number(p.masuk) || 0), 0);
  const totKeluar = pot.reduce((a, p) => a + (Number(p.keluar) || 0), 0);
  const riil = Number(d.saldo_kas_khusus) || 0;
  const periodeTxt = (f.dari || f.sampai)
    ? `${f.dari ? tglLabel(f.dari) : 'Awal'} s/d ${f.sampai ? tglLabel(f.sampai) : 'Sekarang'}`
    : 'Seluruh periode';
  $('#sidebarSaldo').textContent = fmt(Number(d.saldo_pengeluaran) || 0);

  const barisAkun = (p, i) => `
    <tr>
      <td class="num muted">${i + 1}</td>
      <td><strong>${esc(p.akun)}</strong></td>
      <td class="num pos">${p.masuk ? fmt(p.masuk) : ''}</td>
      <td class="num neg">${p.keluar ? fmt(p.keluar) : ''}</td>
      <td class="num"><strong class="${p.saldo < 0 ? 'neg' : ''}">${fmt(p.saldo)}</strong></td>
    </tr>`;
  const barisRekap = (r, i) => `
    <tr>
      <td class="num muted">${i + 1}</td>
      <td>${esc(r.nama)}${r.santri_id ? '' : ' <span class="muted">(manual)</span>'}</td>
      <td class="nowrap">${esc(r.kelas || '-')}</td>
      <td class="num">${r.saldo_awal ? fmt(r.saldo_awal) : '<span class="muted">—</span>'}</td>
      <td class="num pos">${r.masuk ? fmt(r.masuk) : ''}</td>
      <td class="num neg">${r.keluar ? fmt(r.keluar) : ''}</td>
      <td class="num"><strong class="${r.saldo < 0 ? 'neg' : ''}">${fmt(r.saldo)}</strong></td>
    </tr>`;

  c.innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>REKAP SALDO KAS KHUSUS</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo riil 3 akun <strong>${fmt(riil)}</strong> • Masuk total ${fmt(totMasuk)} • Keluar total ${fmt(totKeluar)} • Akun terpilih: ${esc(cfg.akun)} (saldo akhir ${fmt(mut.saldo_akhir)})</p>
    </div>

    <div class="grid grid-4">
      <div class="stat saldo"><div class="stat-ico">🏦</div><div class="stat-label">Saldo Riil 3 Akun</div><div class="stat-value ${riil < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(riil)}</div><div class="stat-sub">sinkron dengan jurnal pengurus (akun admin)</div></div>
      <div class="stat masuk"><div class="stat-ico">⬆️</div><div class="stat-label">Total Masuk</div><div class="stat-value" style="font-size:19px">${fmt(totMasuk)}</div><div class="stat-sub">${pot.length} akun kas khusus</div></div>
      <div class="stat keluar"><div class="stat-ico">⬇️</div><div class="stat-label">Total Keluar</div><div class="stat-value" style="font-size:19px">${fmt(totKeluar)}</div><div class="stat-sub">${pot.length} akun kas khusus</div></div>
      <div class="stat iuran"><div class="stat-ico">📒</div><div class="stat-label">Jumlah Santri</div><div class="stat-value">${rekap.length}</div><div class="stat-sub">rekap ${esc(cfg.akun)} pada filter ini</div></div>
    </div>

    <div class="card no-print mt">
      <div class="card-head"><h3>🏦 Saldo per Akun Kas Khusus</h3>
        <span class="muted">sumber: halaman Kas Khusus Keluar = jurnal kas khusus yang sama dengan akun admin</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Akun</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo</th></tr></thead>
        <tbody>${pot.map(barisAkun).join('') || `<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">Belum ada akun kas khusus.</td></tr>`}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="2"><strong>TOTAL — ${pot.length} akun</strong></td>
          <td class="num pos"><strong>${fmt(totMasuk)}</strong></td>
          <td class="num neg"><strong>${fmt(totKeluar)}</strong></td>
          <td class="num"><strong class="${riil < 0 ? 'neg' : ''}">${fmt(riil)}</strong></td>
        </tr></tfoot>
      </table></div>
    </div>

    <div class="card no-print mt">
      <div class="card-head"><h3>🧾 Rekap Saldo per Santri — ${esc(cfg.akun)}</h3>
        <span class="muted">saldo berjalan tiap santri pada periode ${periodeTxt}</span></div>
      <div class="card-pad" style="padding-bottom:0">
        <div class="tabs" style="border:none;background:none;padding:0">
          ${Object.values(MUTASI_CFG).map(k => `<button type="button" class="tab ${k.kode === f.akun ? 'on' : ''}" data-rtab="${k.kode}">${k.ico} ${esc(k.akun)}</button>`).join('')}
          <span class="muted" style="font-size:12px;margin-left:auto">Tab &amp; filter berlaku untuk rekap santri di bawah</span>
        </div>
        <div class="flex mt" style="flex-wrap:wrap;gap:10px;align-items:flex-end">
          <div class="field"><label>Dari</label><input type="date" id="rs-dari" value="${f.dari}"></div>
          <div class="field"><label>Sampai</label><input type="date" id="rs-sampai" value="${f.sampai}"></div>
          <button class="btn" id="rs-csv">⬇ CSV</button>
          <button class="btn" id="rs-cetak" title="Cetak rekap saldo + saldo per akun (PDF lewat print dialog)">🖨️ Cetak</button>
        </div>
      </div>
      <div class="table-wrap"><table>
        ${rekap.length ? `
        <thead><tr><th class="num">#</th><th>Nama Santri</th><th>Kelas</th><th class="num">Saldo Awal</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo Akhir</th></tr></thead>
        <tbody>${rekap.map(barisRekap).join('')}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="3"><strong>Total ${rekap.length} santri</strong></td>
          <td class="num"><strong>${fmt(mut.saldo_awal)}</strong></td>
          <td class="num pos"><strong>${fmt(rekap.reduce((a, r) => a + (Number(r.masuk) || 0), 0))}</strong></td>
          <td class="num neg"><strong>${fmt(rekap.reduce((a, r) => a + (Number(r.keluar) || 0), 0))}</strong></td>
          <td class="num"><strong class="${mut.saldo_akhir < 0 ? 'neg' : ''}">${fmt(mut.saldo_akhir)}</strong></td>
        </tr></tfoot>` : `
        <thead><tr><th>#</th><th>Nama Santri</th><th>Kelas</th><th class="num">Saldo Awal</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Saldo Akhir</th></tr></thead>
        <tbody><tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Belum ada mutasi ${esc(cfg.akun)} pada filter ini.</td></tr></tbody>`}
      </table></div>
    </div>`;

  /* --- tab akun (mutasi per_santri ikut berganti) --- */
  $$('[data-rtab]').forEach(b => b.onclick = () => {
    if (STATE.rekapSaldo.akun === b.dataset.rtab) return;
    STATE.rekapSaldo.akun = b.dataset.rtab;
    pageRekapSaldoUpj();
  });

  /* --- filter tanggal --- */
  const applyFilter = () => {
    STATE.rekapSaldo = Object.assign({}, STATE.rekapSaldo, { dari: $('#rs-dari').value, sampai: $('#rs-sampai').value });
    pageRekapSaldoUpj();
  };
  ['rs-dari', 'rs-sampai'].forEach(id => $('#' + id).onchange = applyFilter);

  /* --- cetak --- */
  $('#rs-cetak').onclick = () => window.print();

  /* --- CSV --- */
  $('#rs-csv').onclick = () => {
    downloadCsv(`rekap-saldo-kas-khusus-${today()}.csv`, [
      ['REKAP SALDO KAS KHUSUS', periodeTxt],
      ['Saldo Riil 3 Akun', riil, 'Total Masuk', totMasuk, 'Total Keluar', totKeluar],
      [], ['SALDO PER AKUN'], ['Akun', 'Masuk', 'Keluar', 'Saldo'],
      ...pot.map(p => [p.akun, p.masuk, p.keluar, p.saldo]),
      [], ['TOTAL', totMasuk, totKeluar, riil],
      [], [`REKAP SALDO PER SANTRI — ${cfg.akun.toUpperCase()}`],
      ['Saldo Awal', mut.saldo_awal, 'Total Masuk', mut.total_masuk, 'Total Keluar', mut.total_keluar, 'Saldo Akhir', mut.saldo_akhir],
      [], ['No', 'Nama Santri', 'Kelas', 'Saldo Awal', 'Masuk', 'Keluar', 'Saldo Akhir'],
      ...rekap.map((r, i) => [i + 1, r.nama, r.kelas || '-', r.saldo_awal, r.masuk, r.keluar, r.saldo])
    ]);
  };
}

/* Tarik tunai DARI Saldo Kas admin → saldo pengeluaran UPJ naik (minus menyusut) */
function modalTarikTunaiAdmin(saldo) {
  const def = saldo < 0 ? Math.abs(Math.round(saldo)) : '';
  openModal('Tarik Tunai dari Kas Admin', `
    <div class="field"><label>Tanggal</label><input type="date" id="uta-tgl" value="${today()}"></div>
    <div class="field"><label>Nominal (Rp)</label>
      <input type="number" id="uta-nom" min="1" step="1000" value="${def}" placeholder="0"></div>
    <div class="field"><label>Keterangan</label><input id="uta-ket" placeholder="mis. tutup saldo UPJ dari kas admin"></div>
    <p class="hint muted">Mengambil dari <strong>Saldo Kas admin</strong> — saldo kas admin berkurang dan <strong>Saldo Pengeluaran UPJ naik</strong>, sehingga minus menyusut (default = seluruh saldo minus). Dicatat sebagai <strong>jurnal kas keluar</strong> akun <strong>Tarik Tunai Kas Admin</strong> &amp; jenis <strong>Cas</strong> (bukan bank).</p>
  `, `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="uta-simpan">✔ Simpan Tarik Tunai</button>`);

  $('#uta-simpan').onclick = async () => {
    const nominal = Number($('#uta-nom').value);
    if (!nominal || nominal <= 0) return toast('Nominal harus lebih dari 0', 'error');
    const btn = $('#uta-simpan');
    btn.disabled = true; btn.textContent = '⏳ Menyimpan…';
    try {
      const r = await API.post('/api/kaskus-keluar?act=tarik-admin', {
        tanggal: $('#uta-tgl').value, nominal, keterangan: $('#uta-ket').value.trim()
      });
      closeModal();
      toast(`Tarik tunai ${fmt(nominal)} dari kas admin tersimpan — saldo pengeluaran tinggal ${fmt(r.saldo_pengeluaran)}`);
      pageUpjDashboard();
    } catch (e) {
      btn.disabled = false; btn.textContent = '✔ Simpan Tarik Tunai';
      toast(e.message, 'error');
    }
  };
}

/* =========================================================
   KREDITUR — total masuk akun "Hutang" + keluar "Biaya Angsuran Hutang"
   + input nama kreditur
   ========================================================= */
async function pageKreditur() {
  const f = Object.assign({ dari: '', sampai: '', detail: '' }, STATE.kreditur);
  STATE.kreditur = f;
  const qs = new URLSearchParams();
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);
  if (f.detail) qs.set('id', f.detail);
  const [set, ambil] = await Promise.all([
    API.get('/api/pengaturan'),
    API.get('/api/kreditur' + (qs.toString() ? '?' + qs : ''))
      .then(d => ({ ok: true, d })).catch(e => ({ ok: false, e }))
  ]);
  if (!ambil.ok) {
    if (f.detail) {   /* kreditur sudah dihapus di tab lain → kembali ke daftar */
      toast(ambil.e.message, 'error');
      STATE.kreditur = { dari: f.dari, sampai: f.sampai };
      return pageKreditur();
    }
    throw ambil.e;
  }
  const data = ambil.d;
  const list  = Array.isArray(data.list) ? data.list : [];
  const rows  = Array.isArray(data.riwayat) ? data.riwayat : [];
  const tanpa = Array.isArray(data.tanpa) ? data.tanpa : [];
  const kr    = f.detail ? (list[0] || null) : null;
  const periodeTxt = (f.dari || f.sampai)
    ? `${f.dari ? tglLabel(f.dari) : 'Awal'} s/d ${f.sampai ? tglLabel(f.sampai) : 'Sekarang'}`
    : 'Seluruh periode';
  const sisa = Number(data.sisa) || 0;
  /* total saldo awal hutang seluruh kreditur terdaftar pada filter ini */
  const totAwal = list.reduce((a, k) => a + (Number(k.saldo_awal) || 0), 0);
  const ringkasSisa = `saldo awal ${fmt(totAwal)} + masuk − keluar`;

  const theadRiwayat = (adaKred) => `<thead><tr><th class="num">NO</th><th>Tanggal</th><th>No BKM/BKK</th><th>Arah</th><th>Akun</th>${adaKred ? '<th>Kreditur</th>' : ''}<th>Keterangan</th><th class="num">Nominal</th></tr></thead>`;
  const barisRiwayat = (adaKred) => rows.map((r, i) => `
            <tr>
              <td class="num muted">${i + 1}</td>
              <td class="nowrap">${tglLabel(r.tanggal)}</td>
              <td class="nowrap">${esc(r.nomor || '-')}</td>
              <td><span class="badge ${r.arah === 'masuk' ? 'masuk' : 'keluar'}">${r.arah === 'masuk' ? '⬆ Masuk' : '⬇ Keluar'}</span></td>
              <td>${esc(r.akun)}</td>
              ${adaKred ? `<td>${r.kreditur ? esc(r.kreditur) : '<span class="muted">—</span>'}</td>` : ''}
              <td>${esc(r.keterangan || '-')}</td>
              <td class="num ${r.arah === 'masuk' ? 'pos' : 'neg'}">${fmt(r.nominal)}</td>
            </tr>`).join('');
  const footRiwayat = (adaKred) => `
          <tfoot><tr style="background:var(--surface-2)">
            <td colspan="${adaKred ? 6 : 5}"><strong>Total ${rows.length} transaksi</strong></td>
            <td class="num"><strong>↑ ${fmt(data.total_masuk)} · ↓ ${fmt(data.total_keluar)}</strong></td>
            <td class="num"><strong class="${sisa < 0 ? 'neg' : 'pos'}">${fmt(sisa)}</strong></td>
          </tr></tfoot>`;
  const tabelRiwayat = (adaKred) => rows.length
    ? `<table>${theadRiwayat(adaKred)}<tbody>${barisRiwayat(adaKred)}</tbody>${footRiwayat(adaKred)}</table>`
    : `<div class="empty"><div class="empty-ico">🤝</div><p>Belum ada transaksi hutang pada filter ini.</p></div>`;

  const filters = `
    <div class="filters card card-pad mt no-print">
      <div class="field"><label>Dari</label><input type="date" id="kr-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="kr-sampai" value="${f.sampai}"></div>
      <button class="btn" id="kr-reset">Reset</button>
      <button class="btn" id="kr-csv">⬇ CSV</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak</button>
    </div>`;

  if (kr) {
    /* ===== laporan mutasi & rekap satu kreditur ===== */
    const dSisa = Number(kr.sisa) || 0;
    const dAwal = Number(kr.saldo_awal) || 0;
    $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>LAPORAN MUTASI KREDITUR — ${esc(kr.nama)}</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo Awal ${fmt(dAwal)} • Pinjaman Masuk (${esc(data.akun_masuk)}) ${fmt(data.total_masuk)} • Angsuran Dibayar (${esc(data.akun_keluar)}) ${fmt(data.total_keluar)} • <strong>Sisa ${fmt(sisa)}</strong></p>
    </div>

    <div class="card no-print">
      <div class="card-pad flex" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <button class="btn" id="kr-back">← Daftar Kreditur</button>
        <span class="muted">${kr.catatan ? esc(kr.catatan) : 'Kreditur terdaftar'}${kr.dibuat ? ' • terdaftar ' + tglLabel(String(kr.dibuat).slice(0, 10)) : ''}</span>
      </div>
    </div>

    <div class="grid grid-4">
      <div class="stat masuk"><div class="stat-ico">⬆️</div><div class="stat-label">Pinjaman Masuk — ${esc(data.akun_masuk)}</div><div class="stat-value" style="font-size:19px">${fmt(data.total_masuk)}</div><div class="stat-sub">${rows.filter(r => r.arah === 'masuk').length} transaksi</div></div>
      <div class="stat keluar"><div class="stat-ico">⬇️</div><div class="stat-label">Angsuran Dibayar — ${esc(data.akun_keluar)}</div><div class="stat-value" style="font-size:19px">${fmt(data.total_keluar)}</div><div class="stat-sub">${rows.filter(r => r.arah === 'keluar').length} transaksi</div></div>
      <div class="stat saldo"><div class="stat-ico">💰</div><div class="stat-label">Saldo Hutang (Sisa)</div><div class="stat-value ${dSisa < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(dSisa)}</div><div class="stat-sub">saldo awal + masuk − keluar</div></div>
      <div class="stat iuran"><div class="stat-ico">🧾</div><div class="stat-label">Saldo Awal Hutang</div>
        <div class="stat-value" style="font-size:19px"><input type="number" class="kr-saldo" data-id="${esc(kr.id)}" value="${dAwal}" step="any"
          style="width:100%;padding:4px 6px;font-size:16px;font-weight:700;text-align:right" title="Pinjaman yang sudah berjalan sebelum aplikasi dipakai — boleh 0 atau minus, ikut menambah saldo hutang"></div>
        <div class="stat-sub">bisa diubah — ${rows.length} transaksi pada periode</div></div>
    </div>

    ${filters}

    <div class="card">
      <div class="card-head"><h3>Mutasi ${esc(kr.nama)} (${rows.length})</h3><span class="muted">pinjaman dari akun <strong>${esc(data.akun_masuk)}</strong> &amp; angsuran ke akun <strong>${esc(data.akun_keluar)}</strong></span></div>
      <div class="table-wrap">${tabelRiwayat(false)}</div>
    </div>`;
  } else {
    /* ===== rekap seluruh kreditur ===== */
    $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>LAPORAN KREDITUR</strong> — ${periodeTxt} (TA ${esc(set.tahun_ajaran)})</p>
      <p>Saldo Awal ${fmt(totAwal)} • Total Masuk (${esc(data.akun_masuk)}) ${fmt(data.total_masuk)} • Total Keluar (${esc(data.akun_keluar)}) ${fmt(data.total_keluar)} • <strong>Sisa ${fmt(sisa)}</strong></p>
    </div>

    <div class="grid grid-4">
      <div class="stat masuk"><div class="stat-ico">⬆️</div><div class="stat-label">Total Masuk — ${esc(data.akun_masuk)}</div><div class="stat-value" style="font-size:19px">${fmt(data.total_masuk)}</div><div class="stat-sub">kas masuk dari akun hutang</div></div>
      <div class="stat keluar"><div class="stat-ico">⬇️</div><div class="stat-label">Total Keluar — ${esc(data.akun_keluar)}</div><div class="stat-value" style="font-size:19px">${fmt(data.total_keluar)}</div><div class="stat-sub">angsuran hutang yang dibayar</div></div>
      <div class="stat iuran"><div class="stat-ico">🧾</div><div class="stat-label">Saldo Awal Hutang</div><div class="stat-value" style="font-size:19px">${fmt(totAwal)}</div><div class="stat-sub">${list.length} kreditur · pinjaman sebelum aplikasi</div></div>
      <div class="stat saldo"><div class="stat-ico">💰</div><div class="stat-label">Saldo Hutang (Sisa)</div><div class="stat-value ${sisa < 0 ? 'neg' : ''}" style="font-size:19px">${fmt(sisa)}</div><div class="stat-sub">${ringkasSisa}</div></div>
    </div>

    <div class="card mt no-print">
      <div class="card-head"><h3>✏️ Input Nama Kreditur</h3><span class="muted">pihak yang dipinjami / kreditur pesantren — namanya juga bisa dipilih langsung saat entry akun <strong>${esc(data.akun_masuk)}</strong> / <strong>${esc(data.akun_keluar)}</strong></span></div>
      <div class="card-pad">
        <div class="entry-grid">
          <div class="field grow"><label>Nama Kreditur</label><input id="kr-nama" placeholder="mis. H. Abdullah / Bank BRI / Toko Bangunan Jaya" autocomplete="off"></div>
          <div class="field grow"><label>Saldo Awal Hutang (Rp)</label><input type="number" id="kr-saldo-awal" step="any" placeholder="0" autocomplete="off"><span class="hint">pinjaman s/d sebelum aplikasi dipakai — boleh minus, 0 jika tidak ada</span></div>
          <div class="field grow"><label>Catatan (opsional)</label><input id="kr-catatan" placeholder="mis. no. HP, alamat, atau keterangan lain" autocomplete="off"></div>
          <div class="field field-btn"><label>&nbsp;</label>
            <div class="flex"><button class="btn btn-primary" id="kr-tambah">✔ Simpan Kreditur</button></div>
          </div>
        </div>
      </div>
      ${list.length ? `
      <div class="card-head" style="border-top:1px solid var(--border)"><h3>Rekap Kreditur (${list.length})</h3><span class="muted">klik <strong>Mutasi</strong> untuk laporan transaksi per kreditur</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Nama Kreditur</th><th>Catatan</th><th class="num">Saldo Awal</th><th class="num">Pinjaman Masuk</th><th class="num">Angsuran Keluar</th><th class="num">Sisa</th><th class="num">Trx</th><th class="num">Ditambahkan</th><th></th></tr></thead>
        <tbody>${list.map((kk, i) => `
          <tr>
            <td class="num muted">${i + 1}</td>
            <td><strong>${esc(kk.nama)}</strong></td>
            <td>${kk.catatan ? esc(kk.catatan) : '<span class="muted">—</span>'}</td>
            <td class="num">${fmt(kk.saldo_awal || 0)}</td>
            <td class="num pos">${fmt(kk.total_masuk || 0)}</td>
            <td class="num neg">${fmt(kk.total_keluar || 0)}</td>
            <td class="num ${Number(kk.sisa) < 0 ? 'neg' : 'pos'}"><strong>${fmt(kk.sisa || 0)}</strong></td>
            <td class="num muted">${Number(kk.jumlah) || 0}</td>
            <td class="num muted nowrap">${kk.dibuat ? tglLabel(String(kk.dibuat).slice(0, 10)) : '—'}</td>
            <td class="actions"><button class="btn btn-sm" data-krlihat="${esc(kk.id)}">Mutasi</button><button class="btn btn-sm btn-danger" data-krhapus="${esc(kk.id)}">Hapus</button></td>
          </tr>`).join('')}</tbody>
      </table></div>` : ''}
      ${tanpa.length ? `
      <div class="card-head" style="border-top:1px solid var(--border)"><h3>Belum terdaftar sebagai kreditur (${tanpa.length})</h3><span class="muted">nama pada transaksi akun hutang yang belum ada di daftar</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Nama pada Transaksi</th><th class="num">Masuk</th><th class="num">Keluar</th><th class="num">Sisa</th><th class="num">Trx</th><th></th></tr></thead>
        <tbody>${tanpa.map((t, i) => `
          <tr>
            <td class="num muted">${i + 1}</td>
            <td><strong>${esc(t.nama)}</strong></td>
            <td class="num pos">${fmt(t.masuk || 0)}</td>
            <td class="num neg">${fmt(t.keluar || 0)}</td>
            <td class="num ${Number(t.masuk - t.keluar) < 0 ? 'neg' : 'pos'}">${fmt((Number(t.masuk) || 0) - (Number(t.keluar) || 0))}</td>
            <td class="num muted">${Number(t.jumlah) || 0}</td>
            <td class="actions"><button class="btn btn-sm btn-gold" data-krdaftar="${esc(t.nama)}">Daftarkan</button></td>
          </tr>`).join('')}</tbody>
      </table></div>` : ''}
    </div>

    ${filters}

    <div class="card">
      <div class="card-head"><h3>Riwayat Hutang (${rows.length})</h3><span class="muted">masuk dari akun <strong>${esc(data.akun_masuk)}</strong> &amp; keluar dari akun <strong>${esc(data.akun_keluar)}</strong></span></div>
      <div class="table-wrap">${tabelRiwayat(true)}</div>
    </div>`;
  }

  const applyFilter = () => {
    STATE.kreditur = { dari: $('#kr-dari').value, sampai: $('#kr-sampai').value, detail: f.detail };
    pageKreditur();
  };
  ['kr-dari', 'kr-sampai'].forEach(id => $('#' + id).onchange = applyFilter);
  $('#kr-reset').onclick = () => { STATE.kreditur = { detail: f.detail }; pageKreditur(); };

  const kembali = $('#kr-back');
  if (kembali) kembali.onclick = () => { STATE.kreditur = { dari: f.dari, sampai: f.sampai }; pageKreditur(); };

  /* saldo awal hutang per kreditur — simpan saat input diubah (blur / Enter) */
  $$('.kr-saldo').forEach(inp => {
    const simpan = async () => {
      const v = Number(inp.value);
      if (!isFinite(v)) return toast('Saldo awal harus angka', 'error');
      inp.disabled = true;
      try {
        await API.put('/api/kreditur', { id: inp.dataset.id, saldo_awal: v });
        toast('Saldo awal hutang disimpan');
        pageKreditur();
      } catch (e) { toast(e.message, 'error'); inp.disabled = false; }
    };
    inp.onchange = simpan;
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); simpan(); } };
  });

  $$('[data-krlihat]').forEach(b => b.onclick = () => {
    STATE.kreditur = Object.assign({}, STATE.kreditur, { detail: b.dataset.krlihat });
    pageKreditur();
  });
  $$('[data-krdaftar]').forEach(b => b.onclick = async () => {
    const nama = b.dataset.krdaftar;
    if (!nama) return;
    try {
      await API.post('/api/kreditur', { nama });
      toast('Kreditur "' + nama + '" terdaftar');
      pageKreditur();
    } catch (e) { toast(e.message, 'error'); }
  });

  const simpanKreditur = async () => {
    const nama = $('#kr-nama').value.trim();
    if (!nama) return toast('Nama kreditur wajib diisi', 'error');
    const saRaw = $('#kr-saldo-awal').value.trim();
    const saldoAwal = saRaw === '' ? 0 : Number(saRaw);
    if (!isFinite(saldoAwal)) return toast('Saldo awal harus angka', 'error');
    const btn = $('#kr-tambah');
    btn.disabled = true;
    try {
      await API.post('/api/kreditur', { nama, catatan: $('#kr-catatan').value.trim(), saldo_awal: saldoAwal });
      toast('Kreditur "' + nama + '" tersimpan');
      pageKreditur();
    } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  };
  const bTambah = $('#kr-tambah');
  if (bTambah) bTambah.onclick = simpanKreditur;
  const iNama = $('#kr-nama');
  if (iNama) iNama.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); simpanKreditur(); } };

  $$('[data-krhapus]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus nama kreditur ini? Transaksi jurnalnya tetap tersimpan.')) return;
    try { await API.del('/api/kreditur/' + b.dataset.krhapus); toast('Kreditur dihapus'); pageKreditur(); }
    catch (e) { toast(e.message, 'error'); }
  });

  $('#kr-csv').onclick = () => {
    if (kr) {
      return downloadCsv(`mutasi-kreditur-${today()}.csv`, [
        ['LAPORAN MUTASI KREDITUR', kr.nama],
        ['Periode', periodeTxt],
        ['Akun Pinjaman', data.akun_masuk, 'Total', data.total_masuk],
        ['Akun Angsuran', data.akun_keluar, 'Total', data.total_keluar],
        ['Saldo Awal', Number(kr.saldo_awal) || 0],
        ['Sisa', sisa],
        [],
        ['NO', 'TANGGAL', 'NO BKM/BKK', 'ARAH', 'AKUN', 'KETERANGAN', 'NOMINAL'],
        ...rows.map((r, i) => [i + 1, r.tanggal, r.nomor, r.arah, r.akun, r.keterangan, r.nominal])
      ]);
    }
    downloadCsv(`kreditur-${today()}.csv`, [
      ['LAPORAN KREDITUR', periodeTxt],
      ['Akun Masuk', data.akun_masuk, 'Total Masuk', data.total_masuk],
      ['Akun Keluar', data.akun_keluar, 'Total Keluar', data.total_keluar],
      ['Saldo Awal', totAwal],
      ['Sisa', sisa],
      [],
      ['NO', 'NAMA KREDITUR', 'CATATAN', 'SALDO AWAL', 'PINJAMAN MASUK', 'ANGSURAN KELUAR', 'SISA', 'TRX', 'DITAMBAHKAN'],
      ...list.map((kk, i) => [i + 1, kk.nama, kk.catatan, kk.saldo_awal || 0, kk.total_masuk, kk.total_keluar, kk.sisa, kk.jumlah, kk.dibuat]),
      ...(tanpa.length ? [[], ['NAMA BELUM TERDAFTAR', 'MASUK', 'ANGSURAN', 'TRX'],
        ...tanpa.map(t => [t.nama, t.masuk, t.keluar, t.jumlah])] : []),
      [],
      ['NO', 'TANGGAL', 'NO BKM/BKK', 'ARAH', 'AKUN', 'KREDITUR', 'KETERANGAN', 'NOMINAL'],
      ...rows.map((r, i) => [i + 1, r.tanggal, r.nomor, r.arah, r.akun, r.kreditur, r.keterangan, r.nominal])
    ]);
  };
}

/* =========================================================
   GAJI GURU & KARYAWAN — data guru, bayar per periode (1 BKK),
   slip per orang (JPG + WhatsApp) & tanda tangan penerimaan
   ========================================================= */
let GJ = { list: [], setelan: null, guru: [], jenis: [], akun: null, profil: null, batch: null, insList: [] };
/* kanvas Rekap/Data Guru belum disimpan — pindah tab/filter membuang perubahan */
var GJ_KOTOR = false;   /* var — navigate() bisa dipanggil sebelum deklarasi ini dieksekusi */
function gajiBolehPindah() {
  if (!GJ_KOTOR) { return true; }
  return confirm('Perubahan kanvas belum disimpan — pindah dan buang perubahan?');
}
/* perubahan belum disimpan → tahan sebelum halaman ditutup/dimuat ulang */
window.addEventListener('beforeunload', (e) => {
  if (!GJ_KOTOR) { return; }
  e.preventDefault();
  e.returnValue = '';
});

/** Opsi select akun pemasukan utk field Akun Pemasukan jenis insentif */
function selAkunPemasukan(sel) {
  const list = ((GJ.akun && GJ.akun.pemasukan) || []);
  const v = String(sel || '');
  return `<option value="">— ikut sumber dana —</option>`
    + list.map(a => `<option value="${esc(a)}" ${a === v ? 'selected' : ''}>${esc(a)}</option>`).join('');
}

/** Kelompok guru — dipakai utk pemisah baris pada PDF rincian gaji */
const KELOMPOK = ['SMP dan SMA', 'Kepondokan', 'Karyawan', 'Pengabdian'];
function selKelompok(sel) {
  const v = String(sel || '');
  const extra = (v && !KELOMPOK.includes(v)) ? [`<option value="${esc(v)}" selected>${esc(v)}</option>`] : [];
  return `<option value="">— tanpa kelompok —</option>`
    + KELOMPOK.map(k => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${esc(k)}</option>`).join('')
    + extra.join('');
}

/** Link halaman pengesahan tanda tangan gaji (slip.html — kop + blok ttd saja, tanpa login) */
function slipTautan(id, gid) {
  const base = String(location.href).split('#')[0].split('?')[0].replace(/[^/]*$/, '');
  /* v = sidik jari kode (GET p=versi) supaya penerima selalu membuka slip.html terbaru,
     bukan halaman lama yang tersimpan di cache peramban (slip.html statis, tanpa Cache-Control) */
  const v = VERSI_KODE ? '&v=' + encodeURIComponent(VERSI_KODE) : '';
  return base + 'slip.html?id=' + encodeURIComponent(id) + '&g=' + encodeURIComponent(gid) + v;
}

/** Pesan WA default: slip + tautan tanda tangan penerimaan */
function pesanSlip(b, it, link) {
  const namaP = (GJ.profil && GJ.profil.nama_pesantren) || 'Pesantren';
  return 'Assalamualaikum Wr. Wb. ' + it.nama + '\n'
    + 'Terlampir slip gaji ' + periodeLabel(b.periode) + ' sebesar ' + fmt(it.total) + '.\n'
    + 'Mohon ditandatangani penerimaannya melalui tautan berikut:\n' + link + '\n'
    + 'Jazakumullahukhoiron.\n- ' + namaP;
}

/* badge status tanda tangan & WA — dipakai render awal & pembaruan polling halaman Gaji */
function gajiStatusBaris(b) {
  return (b.status === 'draf' ? '<span class="badge bank">📝 DRAF</span> ' : '<span class="badge cash">✔ lunas</span> ')
    + `<span class="badge ${b.ttd === b.jumlah && b.jumlah > 0 ? 'cash' : 'bank'}">✍️ ${b.ttd}/${b.jumlah}</span>`
    + (b.wa ? ` <span class="badge cash">📱 ${b.wa}</span>` : '');
}
function gajiStatusItem(it) {
  return (it.ttd ? '<span class="badge cash">✍️ ditandatangani</span>' : '<span class="badge bank">⏳ belum ttd</span>')
    + (it.wa ? ' <span class="badge cash">📱 WA</span>' : '');
}
function gajiStatusDetail(b) {
  return `${esc(b.keterangan || '')} · ✍️ ${b.ttd}/${b.jumlah} sudah tanda tangan · 📱 ${b.wa}/${b.jumlah} dikirim via WA`;
}

/* ---------- modal tambah / ubah data guru ---------- */
function modalGuru(g) {
  const baru = !g;
  const opsiJenis = (sel) => `<option value="">— Insentif umum —</option>`
    + (GJ.jenis || []).map(j => `<option value="${esc(j.id)}" ${String(sel || '') === String(j.id) ? 'selected' : ''}>${esc(j.nama)}${j.aktif ? '' : ' (nonaktif)'}</option>`).join('');
  const barisRinci = (e) => `
    <div class="flex gg-rinci-row" style="gap:6px;margin-bottom:6px;align-items:center">
      <select class="gg-jenis" style="flex:1;min-width:0">${opsiJenis(e.jenis_id)}</select>
      <input type="number" class="gg-rvol num" min="0" step="0.5" value="${Number(e.volume) > 0 ? Number(e.volume) : ''}" placeholder="Vol" style="width:70px" title="Volume (kosongkan bila satuan sudah jumlah total)">
      <input type="number" class="gg-rins num" min="0" step="1000" value="${Number(e.nominal) || 0}" style="width:118px" title="Satuan = harga per satuan (Rp)">
      <input class="gg-rjml num" readonly tabindex="-1" value="${fmt(jmlKomp(e.nominal, e.volume))}" style="width:126px;background:var(--surface-3);cursor:default" title="Jumlah otomatis = Volume × Satuan">
      <button type="button" class="btn btn-sm gg-rdel" title="Hapus baris">✕</button>
    </div>`;
  const rAwal = (g && Array.isArray(g.insentif_rinci) && g.insentif_rinci.length) ? g.insentif_rinci
    : (g && Number(g.insentif) > 0 ? [{ jenis_id: '', nama: 'Insentif', nominal: Number(g.insentif), volume: 0, satuan: '' }] : [{ jenis_id: '', nama: '', nominal: 0, volume: 0, satuan: '' }]);
  /* Sel Vol | Satuan (Rp) | Jumlah otomatis utk 1 komponen tetap — komponen
     Potongan diberi input teks Jenis (sama persis kolom Jenis di Rekap Insentif) */
  const barisKomp = (label, id, vol, nom, jenis) => `
    <tr>
      <td><strong>${label}</strong>${jenis !== undefined ? `<input id="${id}-jenis" value="${esc(jenis || '')}" placeholder="Jenis (mis. Infaq Sosial)" autocomplete="off" style="width:100%;margin-top:2px;font-weight:400;font-size:12.5px">` : ''}</td>
      <td class="num"><input type="number" id="${id}-vol" min="0" step="0.5" value="${Number(vol) > 0 ? Number(vol) : ''}" placeholder="Vol" title="Volume — kosongkan bila satuan sudah jumlah total"></td>
      <td class="num"><input type="number" id="${id}" min="0" step="1000" value="${Number(nom) || 0}" placeholder="Rp" title="Satuan = harga per satuan (Rp)"></td>
      <td class="num"><input id="${id}-jml" readonly tabindex="-1" value="${fmt(jmlKomp(nom, vol))}" title="Jumlah otomatis = Volume × Satuan"></td>
    </tr>`;

  openModal(baru ? '➕ Tambah Guru & Karyawan' : '✏️ Ubah Data Guru — ' + g.nama, `
    <div class="form-grid">
      <div class="field full"><label>Nama Lengkap *</label><input id="gg-nama" value="${esc(g ? g.nama : '')}" placeholder="mis. Ust. Ahmad Fauzi" autocomplete="off"></div>
      <div class="field"><label>Jabatan</label><input id="gg-jabatan" value="${esc(g ? g.jabatan : '')}" placeholder="mis. Pengajar Tahfidz" autocomplete="off"></div>
      <div class="field"><label>Kelompok</label><select id="gg-kelompok">${selKelompok(g ? g.kelompok : '')}</select></div>
      <div class="field"><label>No. WhatsApp</label><input id="gg-wa" value="${esc(g ? g.no_wa : '')}" placeholder="0856… / 628…" autocomplete="off"></div>
      <div class="field full"><label>Komponen Gaji — <strong>Jumlah = Volume × Satuan</strong> (otomatis)</label>
        <div class="table-wrap"><table class="gj-komp" id="gg-komp">
          <thead><tr><th>Komponen</th><th class="num">Volume</th><th class="num">Satuan (Rp)</th><th class="num">Jumlah</th></tr></thead>
          <tbody>
            ${barisKomp('Gaji Pokok SMP', 'gg-pokok', g ? g.gaji_pokok_vol : 0, g ? g.gaji_pokok : 0)}
            ${barisKomp('Gaji Pokok SMA', 'gg-pokok-sma', g ? g.gaji_pokok_sma_vol : 0, g ? g.gaji_pokok_sma : 0)}
            ${barisKomp('Tunjangan', 'gg-tunj', g ? g.tunjangan_vol : 0, g ? g.tunjangan : 0)}
            ${barisKomp('Potongan', 'gg-pot', g ? g.potongan_vol : 0, g ? g.potongan : 0, g ? g.potongan_jenis : '')}
          </tbody>
        </table></div>
      </div>
      <div class="field full"><label>Rincian Insentif — <strong>Jenis | Volume | Satuan (Rp) | Jumlah</strong></label>
        <div class="flex gg-rinci-head" style="gap:6px;margin-bottom:4px;font-size:11.5px;color:var(--muted)">
          <span style="flex:1;min-width:0">Jenis Insentif</span><span style="width:70px;text-align:center">Vol</span>
          <span style="width:118px;text-align:right">Satuan (Rp)</span><span style="width:126px;text-align:right">Jumlah</span><span style="width:26px"></span>
        </div>
        <div id="gg-rinci">${rAwal.map(barisRinci).join('')}</div>
        <div class="flex" style="gap:8px;align-items:center;margin-top:4px">
          <button type="button" class="btn btn-sm" id="gg-rinci-add">＋ Tambah Baris</button>
          <span class="hint">Belum ada jenis? Buat dulu di kartu <strong>🎯 Jenis Insentif</strong> (mis. Insentif Tahfidz).</span>
        </div>
      </div>
      <div class="field full"><label class="hint" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="gg-aktif" ${(!g || g.aktif) ? 'checked' : ''}> Aktif — muncul di form bayar gaji periode</label></div>
    </div>`,
    `<button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn btn-primary" id="gg-ok">${baru ? '✔ Tambah Data' : '✔ Simpan Perubahan'}</button>`, 640);

  /* Jumlah otomatis = Volume × Satuan (harga per satuan) */
  const hitungJumlah = () => {
    ['gg-pokok', 'gg-pokok-sma', 'gg-tunj', 'gg-pot'].forEach(id => {
      const el = $('#' + id + '-jml');
      if (el) { el.value = fmt(jmlKomp(Number($('#' + id).value) || 0, Number($('#' + id + '-vol').value) || 0)); }
    });
    $$('#gg-rinci .gg-rinci-row').forEach(r => {
      $('.gg-rjml', r).value = fmt(jmlKomp(Number($('.gg-rins', r).value) || 0, Number($('.gg-rvol', r).value) || 0));
    });
  };
  $('#gg-komp') && $$('#gg-komp input').forEach(i => { i.addEventListener('input', hitungJumlah); });
  $('#gg-rinci').addEventListener('input', hitungJumlah);
  hitungJumlah();

  $('#gg-rinci').addEventListener('click', (e) => {
    const del = e.target.closest('.gg-rdel');
    if (!del) { return; }
    const rows = $$('#gg-rinci .gg-rinci-row');
    if (rows.length > 1) { del.closest('.gg-rinci-row').remove(); }
    else {
      $('.gg-jenis', rows[0]).value = ''; $('.gg-rins', rows[0]).value = 0;
      $('.gg-rvol', rows[0]).value = ''; hitungJumlah();
    }
  });
  $('#gg-rinci-add').onclick = () => {
    $('#gg-rinci').insertAdjacentHTML('beforeend', barisRinci({ jenis_id: '', nama: '', nominal: 0, volume: 0, satuan: '' }));
    hitungJumlah();
  };

  $('#gg-ok').onclick = async () => {
    const nama = $('#gg-nama').value.trim();
    if (!nama) { return toast('Nama guru/karyawan wajib diisi', 'error'); }
    const rinci = [];
    $$('#gg-rinci .gg-rinci-row').forEach(r => {
      const n = Number($('.gg-rins', r).value) || 0;
      if (n <= 0) { return; }
      const jid = $('.gg-jenis', r).value;
      const jm = (GJ.jenis || []).find(x => String(x.id) === String(jid));
      rinci.push({
        jenis_id: jid, nama: jm ? jm.nama : 'Insentif', nominal: n,
        volume: Number($('.gg-rvol', r).value) || 0
      });
    });
    const body = {
      nama,
      jabatan: $('#gg-jabatan').value.trim(),
      kelompok: $('#gg-kelompok') ? $('#gg-kelompok').value : '',
      no_wa: $('#gg-wa').value.trim(),
      gaji_pokok: Number($('#gg-pokok').value) || 0,
      gaji_pokok_vol: Number($('#gg-pokok-vol').value) || 0,
      gaji_pokok_sat: '',
      gaji_pokok_sma: Number($('#gg-pokok-sma').value) || 0,
      gaji_pokok_sma_vol: Number($('#gg-pokok-sma-vol').value) || 0,
      tunjangan: Number($('#gg-tunj').value) || 0,
      tunjangan_vol: Number($('#gg-tunj-vol').value) || 0,
      tunjangan_sat: '',
      insentif_rinci: rinci,
      insentif: rinci.reduce((a, e) => a + jmlKomp(e.nominal, e.volume), 0),
      potongan: Number($('#gg-pot').value) || 0,
      potongan_vol: Number($('#gg-pot-vol').value) || 0,
      potongan_sat: '',
      potongan_jenis: ($('#gg-pot-jenis') ? $('#gg-pot-jenis').value.trim() : ''),
      aktif: $('#gg-aktif').checked
    };
    try {
      const guruKosong = !(GJ.guru || []).length;
      if (baru) { await API.post('/api/guru', body); }
      else { await API.put('/api/guru?id=' + encodeURIComponent(g.id), body); }
      closeModal();
      toast(baru ? 'Data guru/karyawan ditambahkan' : 'Data guru/karyawan diperbarui');
      await pageGaji();
      if (baru) { tawarLangkahBerikut('guru', guruKosong); }
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* ---------- modal bayar gaji 1 periode -> 1 BKK ---------- */
/** Nilai insentif per guru → {n:{[jenis_id|'__lain__']: satuan/harga}, v:{…: volume}}.
 *  Bila >1 entri menyatu di kolom yang sama, satuan diubah jadi jumlah efektif tanpa volume */
function prefillIns(g, kolomIds, namaToId) {
  const n = {}, v = {};
  const r = (Array.isArray(g.insentif_rinci) && g.insentif_rinci.length) ? g.insentif_rinci
    : (Number(g.insentif) > 0 ? [{ jenis_id: '', nama: 'Insentif', nominal: Number(g.insentif), volume: 0, satuan: '' }] : []);
  r.forEach(e => {
    const idRaw = String(e.jenis_id || '');
    /* data lama: jenis_id kosong → cocokkan dulu berdasarkan nama jenis */
    const byNama = namaToId ? namaToId.get(String(e.nama || '').trim().toLowerCase()) : undefined;
    const k = kolomIds.has(idRaw) ? idRaw : (byNama && kolomIds.has(byNama) ? byNama : '__lain__');
    const nom = Number(e.nominal) || 0, vol = Number(e.volume) || 0;
    if (n[k] === undefined) { n[k] = nom; v[k] = vol; }
    else {   /* entri kedua di kolom sama → satukan jadi total efektif tanpa volume */
      n[k] = jmlKomp(n[k], v[k]) + jmlKomp(nom, vol);
      v[k] = 0;
    }
  });
  return { n, v };
}
function modalBayar(opt) {
  const aktif = GJ.guru.filter(g => g.aktif);
  if (!aktif.length) {
    return toast('Belum ada data guru aktif — tambahkan dulu di Data Guru & Karyawan', 'error');
  }
  const jenisAktif = (GJ.jenis || []).filter(j => j.aktif !== false);
  const kolomIds = new Set(jenisAktif.map(j => String(j.id)));
  const namaToId = new Map(jenisAktif.map(j => [String(j.nama || '').trim().toLowerCase(), String(j.id)]));
  /* nilai rincian yang tidak cocok kolom (jenis nonaktif / insentif umum) → 1 kolom gabungan */
  const namaTakCocok = [...new Set(aktif.flatMap(g => {
    const r = (Array.isArray(g.insentif_rinci) && g.insentif_rinci.length) ? g.insentif_rinci
      : (Number(g.insentif) > 0 ? [{ jenis_id: '', nama: 'Insentif', nominal: 0 }] : []);
    return r.filter(e => !kolomIds.has(String(e.jenis_id || '')) && !namaToId.has(String(e.nama || '').trim().toLowerCase()))
      .map(e => String(e.nama || '').trim()).filter(Boolean);
  }))];
  const butuhLain = aktif.some(g => (prefillIns(g, kolomIds, namaToId).n.__lain__ || 0) > 0);
  const namaLain = namaTakCocok.length === 1 ? namaTakCocok[0] : 'Lainnya';
  const kolomIns = [
    ...jenisAktif.map(j => ({ k: String(j.id), nama: String(j.nama) })),
    ...(butuhLain ? [{ k: '__lain__', nama: namaLain }] : [])
  ];
  const lebar = Math.min(1560, 1040 + kolomIns.length * 196);
  const gayaSel = 'width:100%;min-width:0;font-size:11px;padding:4px 5px';
  const gayaJml = gayaSel + ';background:var(--surface-3);cursor:default;font-weight:600';
  /* 1 komponen = 3 sel SEJAJAR: Vol | Satuan (Rp) | Jumlah — jumlah = Vol × Satuan (otomatis) */
  const selKomp = (cls, fk, nominal, vol) => `
    <td class="num"><input type="number" class="${cls}-vol num" data-f="${fk}_vol" min="0" step="0.5" value="${Number(vol) > 0 ? Number(vol) : ''}" placeholder="vol" title="Volume — kosongkan bila satuan sudah jumlah total" style="${gayaSel}"></td>
    <td class="num"><input type="number" class="${cls} num" data-f="${fk}" min="0" step="1000" value="${Number(nominal) || 0}" placeholder="Rp" title="Satuan = harga per satuan (Rp)" style="${gayaSel}"></td>
    <td class="num"><input class="${cls}-jml num" data-j="${fk}" readonly tabindex="-1" value="${fmt(jmlKomp(nominal, vol))}" title="Jumlah otomatis = Volume × Satuan" style="${gayaJml}"></td>`;
  const selIns = (k, nominal, vol) => `
    <td class="num"><input type="number" class="gj-insvol num" data-k="${esc(k)}" min="0" step="0.5" value="${Number(vol) > 0 ? Number(vol) : ''}" placeholder="vol" title="Volume" style="${gayaSel}"></td>
    <td class="num"><input type="number" class="gj-ins num" data-k="${esc(k)}" min="0" step="1000" value="${Number(nominal) || 0}" placeholder="Rp" title="Satuan = harga per satuan (Rp)" style="${gayaSel}"></td>
    <td class="num"><input class="gj-insjml num" data-jk="${esc(k)}" readonly tabindex="-1" value="${fmt(jmlKomp(nominal, vol))}" title="Jumlah otomatis = Volume × Satuan" style="${gayaJml}"></td>`;
  const thGrp = (label) => `<th colspan="3" class="num" title="Vol × Satuan = Jumlah">${esc(label)}</th>`;
  const thSub = `<th class="num">Vol</th><th class="num">Satuan</th><th class="num">Jumlah</th>`;

  const s = GJ.setelan || {};
  const akunP = ((GJ.akun && GJ.akun.pengeluaran) || []);
  const sumP = ((GJ.akun && GJ.akun.pemasukan) || []);
  const defAkun = (s.akun && akunP.includes(s.akun)) ? s.akun
    : (akunP.includes('Biaya Insentif Guru dan Karyawan') ? 'Biaya Insentif Guru dan Karyawan' : (akunP[0] || ''));
  const defSum = (s.sumber_dana && sumP.includes(s.sumber_dana)) ? s.sumber_dana : (sumP[0] || '');
  const defJenis = ['Cas', 'BRI', 'BSI', 'BPD'].includes(s.jenis_transaksi) ? s.jenis_transaksi : 'Cas';

  const drafDibuka = !!(opt && opt.editDraf);
  const srcDraf = drafDibuka ? ((GJ.list || []).find(x => String(x.id) === String(opt.editDraf)) || null) : null;
  openModal(drafDibuka ? `📝 Draf Gaji ${esc(periodeLabel(srcDraf ? srcDraf.periode : ''))}` : '💵 Bayar Gaji Periode', `
    <div class="form-grid">
      <div class="field"><label>Periode (bulan)</label><input type="month" id="gj-periode" value="${thisMonth()}"></div>
      <div class="field"><label>Tanggal Bayar</label><input type="date" id="gj-tgl" value="${today()}"></div>
      <div class="field"><label>Jenis Transaksi</label>
        <select id="gj-jenis">${['Cas', 'BRI', 'BSI', 'BPD'].map(j => `<option value="${j}" ${j === defJenis ? 'selected' : ''}>${j}</option>`).join('')}</select></div>
      <div class="field"><label>Akun Pengeluaran</label>
        <select id="gj-akun">${akunP.map(a => `<option value="${esc(a)}" ${a === defAkun ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>
      <div class="field"><label>Sumber Dana (akun pemasukan)</label>
        <select id="gj-sumber"><option value="">— pilih —</option>${sumP.map(a => `<option value="${esc(a)}" ${a === defSum ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></div>
      <div class="field"><label>Keterangan</label><input id="gj-ket" value="${esc(s.keterangan || '')}" placeholder="kosong → Gaji &lt;Bulan&gt; &lt;Tahun&gt;"></div>
      <div class="field full"><label>Salin dari periode (opsional)</label>
        <select id="gj-salin">
          <option value="">— tidak disalin, pakai nilai awal dari data guru —</option>
          ${(GJ.list || []).map(x => `<option value="${esc(x.id)}">${esc(periodeLabel(x.periode))} — No. ${esc(x.no_bkk || '-')} (${x.jumlah} orang)${x.status === 'draf' ? ' · DRAF' : ''}</option>`).join('')}
        </select>
        <span class="hint">Pilih periode lama → seluruh Vol, Satuan (Rp) & rincian insentif tiap guru disalin dari periode itu (hanya guru yang masih aktif).</span></div>
    </div>
    <p class="hint" style="margin:4px 0 10px">Satu kali bayar per periode = <strong>SATU nomor BKK</strong> — tiap guru jadi jurnal kas keluar, dan tiap <strong>Jenis Insentif</strong> menarik dari <strong>akun pemasukan</strong>-nya sendiri (bila kosong → sumber dana). Tiap komponen terisi <strong>Vol</strong> × <strong>Satuan (Rp)</strong> → <strong>Jumlah</strong> otomatis (mis. 30 × Rp 5.000 = Rp 150.000); biarkan Vol kosong bila Satuan sudah jumlah total. <strong>📝 Simpan Draf</strong> menyimpan slip tanpa No. BKK & jurnal — bisa dicetak kapan pun, tinggal klik <strong>✔ Bayar</strong> saat siap.</p>
    <div class="table-wrap">
      <table id="gj-pilih">
        <thead>
          <tr>
            <th rowspan="2" style="width:34px"><input type="checkbox" id="gj-cekall" checked></th>
            <th rowspan="2" class="num">NO</th><th rowspan="2">Nama</th><th rowspan="2">Jabatan</th>
            ${thGrp('Pokok SMP')}${thGrp('Pokok SMA')}${thGrp('Tunjangan')}
            ${kolomIns.map(c => thGrp(c.nama)).join('')}
            ${thGrp('Potongan')}
            <th rowspan="2" class="num">Total</th>
          </tr>
          <tr>${thSub}${thSub}${thSub}${kolomIns.map(() => thSub).join('')}${thSub}</tr>
        </thead>
        <tbody>${aktif.map((g, i) => {
          const pf = prefillIns(g, kolomIds, namaToId);
          const sumIns = kolomIns.reduce((a, c) => a + jmlKomp(pf.n[c.k] || 0, pf.v[c.k] || 0), 0);
          const total0 = jmlKomp(g.gaji_pokok, g.gaji_pokok_vol) + jmlKomp(g.gaji_pokok_sma, g.gaji_pokok_sma_vol)
            + jmlKomp(g.tunjangan, g.tunjangan_vol) + sumIns - jmlKomp(g.potongan, g.potongan_vol);
          return `
          <tr data-gid="${esc(g.id)}">
            <td><input type="checkbox" class="gj-cek" checked></td>
            <td class="num muted">${i + 1}</td>
            <td><strong>${esc(g.nama)}</strong></td>
            <td class="muted">${esc(g.jabatan || '-')}</td>
            ${selKomp('gj-in', 'gaji_pokok', g.gaji_pokok, g.gaji_pokok_vol)}
            ${selKomp('gj-in', 'gaji_pokok_sma', g.gaji_pokok_sma, g.gaji_pokok_sma_vol)}
            ${selKomp('gj-in', 'tunjangan', g.tunjangan, g.tunjangan_vol)}
            ${kolomIns.map(c => selIns(c.k, pf.n[c.k] || 0, pf.v[c.k] || 0)).join('')}
            ${selKomp('gj-in', 'potongan', g.potongan, g.potongan_vol)}
            <td class="num neg gj-rt">${fmt(total0)}</td>
          </tr>`; }).join('')}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="${16 + kolomIns.length * 3}"><strong>Total terpilih — <span id="gj-terpilih">${aktif.length} orang</span></strong></td>
          <td class="num"><strong id="gj-total">Rp 0</strong></td>
        </tr></tfoot>
      </table>
    </div>`,
    `<button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn" id="gj-draf-ok" title="Simpan draf — slip bisa dicetak, jurnal & No. BKK menyusul">📝 Simpan Draf</button>
     <button class="btn btn-primary" id="gj-bayar-ok">✔ Bayar Sekarang</button>`, lebar);

  const recalc = () => {
    let tot = 0, n = 0;
    $$('#gj-pilih tbody tr').forEach(tr => {
      const on = $('.gj-cek', tr).checked;
      const v = {}, vol = {};
      $$('.gj-in', tr).forEach(inp => { v[inp.dataset.f] = Number(inp.value) || 0; });
      $$('.gj-in-vol', tr).forEach(inp => { vol[inp.dataset.f] = Number(inp.value) || 0; });
      $$('.gj-in-jml', tr).forEach(inp => { inp.value = fmt(jmlKomp(v[inp.dataset.j] || 0, vol[inp.dataset.j + '_vol'] || 0)); });
      const iv = {}, ivol = {};
      $$('.gj-ins', tr).forEach(inp => { iv[inp.dataset.k] = Number(inp.value) || 0; });
      $$('.gj-insvol', tr).forEach(inp => { ivol[inp.dataset.k] = Number(inp.value) || 0; });
      $$('.gj-insjml', tr).forEach(inp => { inp.value = fmt(jmlKomp(iv[inp.dataset.jk] || 0, ivol[inp.dataset.jk] || 0)); });
      let ins = 0;
      Object.keys(iv).forEach(k => { ins += jmlKomp(iv[k] || 0, ivol[k] || 0); });
      let rt = 0;
      if (on) {
        rt = jmlKomp(v.gaji_pokok, vol.gaji_pokok_vol) + jmlKomp(v.gaji_pokok_sma, vol.gaji_pokok_sma_vol)
           + jmlKomp(v.tunjangan, vol.tunjangan_vol) + ins - jmlKomp(v.potongan, vol.potongan_vol);
        n++;
      }
      $('.gj-rt', tr).textContent = fmt(rt);
      tr.style.opacity = on ? '' : '.5';
      tot += rt;
    });
    $('#gj-terpilih').textContent = n + ' orang';
    $('#gj-total').textContent = fmt(tot);
  };
  const tbl = $('#gj-pilih');
  tbl.addEventListener('input', recalc);
  tbl.addEventListener('change', (e) => {
    if (e.target.id === 'gj-cekall') {
      $$('#gj-pilih .gj-cek').forEach(c => { c.checked = e.target.checked; });
    }
    recalc();
  });
  recalc();

  /* ---------- salin isi satu periode ke seluruh baris form ---------- */
  const isiDariBatch = (batch, sumberPeriode) => {
    const items = (batch && Array.isArray(batch.items)) ? batch.items : [];
    const byId = new Map(items.map(it => [String(it.guru_id || ''), it]));
    let n = 0;
    $$('#gj-pilih tbody tr').forEach(tr => {
      const it = byId.get(String(tr.dataset.gid || ''));
      if (!it) { return; }
      const fMap = {};
      $$('.gj-in, .gj-in-vol', tr).forEach(i => { fMap[i.dataset.f] = i; });
      const put = (k, v) => { if (fMap[k]) { fMap[k].value = Number(v) || 0; } };
      put('gaji_pokok', it.gaji_pokok);      put('gaji_pokok_vol', it.gaji_pokok_vol);
      /* batch lama tanpa pokok SMA → biarkan nilai awal dari data guru */
      if (it.gaji_pokok_sma !== undefined) {
        put('gaji_pokok_sma', it.gaji_pokok_sma); put('gaji_pokok_sma_vol', it.gaji_pokok_sma_vol);
      }
      put('tunjangan', it.tunjangan);        put('tunjangan_vol', it.tunjangan_vol);
      put('potongan', it.potongan);          put('potongan_vol', it.potongan_vol);
      /* rincian insentif per jenis → kolom yang sama (fallback nama bila jenis_id kosong) */
      const pf = prefillIns(it, kolomIds, namaToId);
      const volMap = {};
      $$('.gj-insvol', tr).forEach(vi => { volMap[vi.dataset.k] = vi; });
      $$('.gj-ins', tr).forEach(ni => {
        const k = ni.dataset.k;
        ni.value = Number(pf.n[k]) || 0;
        if (volMap[k]) { volMap[k].value = Number(pf.v[k]) > 0 ? Number(pf.v[k]) : ''; }
      });
      const ck = $('.gj-cek', tr); if (ck) { ck.checked = true; }
      n++;
    });
    recalc();
    if (!n) { toast('Tidak ada guru pada periode sumber yang cocok dengan data guru aktif', 'error'); }
    else { toast('Data disalin dari ' + periodeLabel(sumberPeriode || (batch && batch.periode) || '')); }
    return n;
  };

  /* dropdown "Salin dari periode" di dalam form */
  const salinSel = $('#gj-salin');
  if (salinSel) {
    salinSel.onchange = async () => {
      const id = salinSel.value;
      if (!id) { return; }
      salinSel.disabled = true;
      try {
        const d = await API.get('/api/gaji?id=' + encodeURIComponent(id));
        isiDariBatch(d.batch, d.batch && d.batch.periode);
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };
}



  /* pintasan dari daftar: buka form sudah terisi & periode = bulan berikutnya */
  if (opt && opt.salin) {
    const src = opt.salin;
    const target = nextPeriode(src.periode);
    const sudahLunas = (GJ.list || []).some(x => x.periode === target && x.status !== 'draf');
    if (sudahLunas) {
      toast(`Periode ${periodeLabel(target)} sudah pernah dibayar — pilih bulan lain dulu`, 'error');
    } else {
      $('#gj-periode').value = target;
    }
    $('#gj-tgl').value = today();
    if (['Cas', 'BRI', 'BSI', 'BPD'].includes(src.jenis_transaksi)) { $('#gj-jenis').value = src.jenis_transaksi; }
    if (src.akun && akunP.includes(src.akun)) { $('#gj-akun').value = src.akun; }
    if (src.sumber_dana && sumP.includes(src.sumber_dana)) { $('#gj-sumber').value = src.sumber_dana; }
    if (salinSel) { salinSel.value = src.id; }
    isiDariBatch(src, src.periode);
  }

  /* buka kembali draf dari daftar / halaman detail → isi ulang form */
  if (opt && opt.editDraf) {
    (async () => {
      const btnD = $('#gj-draf-ok');
      if (btnD) { btnD.disabled = true; }
      try {
        const d = await API.get('/api/gaji?id=' + encodeURIComponent(opt.editDraf));
        const b = d.batch;
        if (!b) { return toast('Draf tidak ditemukan', 'error'); }
        $('#gj-periode').value = b.periode || '';
        $('#gj-tgl').value = b.tanggal || today();
        if (['Cas', 'BRI', 'BSI', 'BPD'].includes(b.jenis_transaksi)) { $('#gj-jenis').value = b.jenis_transaksi; }
        if (b.akun && akunP.includes(b.akun)) { $('#gj-akun').value = b.akun; }
        if (b.sumber_dana && sumP.includes(b.sumber_dana)) { $('#gj-sumber').value = b.sumber_dana; }
        $('#gj-ket').value = b.keterangan || '';
        isiDariBatch(b, b.periode);
      } catch (e) { toast(e.message, 'error'); }
      finally { if (btnD && btnD.isConnected) { btnD.disabled = false; } }
    })();
  }

  /* kumpulkan isi form → payload */
  const isiForm = () => {
    const items = [];
    $$('#gj-pilih tbody tr').forEach(tr => {
      if (!$('.gj-cek', tr).checked) { return; }
      const o = { guru_id: tr.dataset.gid };
      $$('.gj-in', tr).forEach(inp => { o[inp.dataset.f] = Number(inp.value) || 0; });
      $$('.gj-in-vol', tr).forEach(inp => { o[inp.dataset.f] = Number(inp.value) || 0; });
      const rinci = [];
      const ivol = {};
      $$('.gj-insvol', tr).forEach(inp => { ivol[inp.dataset.k] = Number(inp.value) || 0; });
      $$('.gj-ins', tr).forEach(inp => {
        const n = Number(inp.value) || 0;
        const k = inp.dataset.k;
        const e = { jenis_id: k === '__lain__' ? '' : k, nama: k === '__lain__' ? namaLain : '', nominal: n, volume: ivol[k] || 0 };
        if (n > 0) { rinci.push(e); }
      });
      o.insentif_rinci = rinci;
      o.insentif = rinci.reduce((a, e) => a + jmlKomp(e.nominal, e.volume), 0);
      items.push(o);
    });
    return items;
  };
  const cekForm = (items) => {
    if (!items.length) { toast('Belum ada guru yang dipilih untuk dibayar', 'error'); return false; }
    if (!$('#gj-sumber').value) { toast('Pilih sumber dana (akun pemasukan) terlebih dahulu', 'error'); return false; }
    return true;
  };

  $('#gj-draf-ok').onclick = async () => {
    const items = isiForm();
    if (!cekForm(items)) { return; }
    const btn = $('#gj-draf-ok');
    btn.disabled = true;
    try {
      const r = await API.post('/api/gaji', {
        act: 'draf',
        tanggal: $('#gj-tgl').value,
        periode: $('#gj-periode').value,
        jenis_transaksi: $('#gj-jenis').value,
        akun: $('#gj-akun').value,
        sumber_dana: $('#gj-sumber').value,
        keterangan: $('#gj-ket').value.trim(),
        items
      });
      closeModal();
      STATE.gaji = Object.assign({}, STATE.gaji, { detail: r.id });
      await pageGaji();
      toast(`Draf tersimpan — ${r.dibuat} slip siap dicetak, jurnal & No. BKK belum terbit`);
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };

  $('#gj-bayar-ok').onclick = async () => {
    const items = isiForm();
    if (!cekForm(items)) { return; }
    const btn = $('#gj-bayar-ok');
    btn.disabled = true;
    try {
      const r = await API.post('/api/gaji' + (opt && opt.editDraf ? '?id=' + encodeURIComponent(opt.editDraf) : ''), {
        act: 'bayar',
        tanggal: $('#gj-tgl').value,
        periode: $('#gj-periode').value,
        jenis_transaksi: $('#gj-jenis').value,
        akun: $('#gj-akun').value,
        sumber_dana: $('#gj-sumber').value,
        keterangan: $('#gj-ket').value.trim(),
        items
      });
      closeModal();
      STATE.gaji = Object.assign({}, STATE.gaji, { detail: r.id });
      await pageGaji();
      toast(`Gaji dibayar — ${r.dibuat} slip, No. ${r.no_bkk}, total ${fmt(r.total)}`);
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };
}

/* ---------- Rekap Insentif: template & import Excel flat 45 kolom (format PDF) ---------- */
function insHeaderFlat() {
  /* label unik per kolom — sejajar urut INS_LEAVES; kolom hitung ('calc') & 'no' diabaikan saat import */
  const m = {
    no: 'No', nama: 'Nama',
    psmv: 'Pokok SMP Vol', psms: 'Pokok SMP Satuan', psmj: 'Pokok SMP Jumlah',
    psav: 'Pokok SMA Vol', psas: 'Pokok SMA Satuan', psaj: 'Pokok SMA Jumlah',
    musrif: 'Musrif/fah', gurual: "Guru Al-Qur'an",
    khv: 'Kehadiran Vol', khs: 'Kehadiran Satuan', kht: 'Kehadiran Total',
    rapot: 'Rapot', asat: 'ASAT', didik: 'Pendidikan',
    jbt1n: 'Jabatan 1 Jabatan', jbt1j: 'Jabatan 1 Jumlah',
    jbt2n: 'Jabatan 2 Jabatan', jbt2j: 'Jabatan 2 Jumlah',
    piket: 'Piket', masaker: 'Masa Kerja', tamb: 'Tambahan', kel: 'Keluarga',
    i1j: 'Insentif 1 Jenis', i1v: 'Insentif 1 Vol', i1s: 'Insentif 1 Satuan', i1n: 'Insentif 1 Jumlah',
    i2j: 'Insentif 2 Jenis', i2v: 'Insentif 2 Vol', i2s: 'Insentif 2 Satuan', i2n: 'Insentif 2 Jumlah',
    i3j: 'Insentif 3 Jenis', i3v: 'Insentif 3 Vol', i3s: 'Insentif 3 Satuan', i3n: 'Insentif 3 Jumlah',
    i4j: 'Insentif 4 Jenis', i4v: 'Insentif 4 Vol', i4s: 'Insentif 4 Satuan', i4n: 'Insentif 4 Jumlah',
    ekstrak: 'Ekstrak urikuler', potj: 'Potongan Jenis', potn: 'Potongan Jumlah',
    tseb: 'Total Sebelum Potongan', tses: 'Jumlah Setelah Potongan',
  };
  return INS_LEAVES.map(l => ({ id: l.id, label: m[l.id] || l.label, t: l.t }));
}
function insNormHeader(s) {
  return String(s || '').trim().toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ');
}
function unduhTemplateRekap() {
  const flat = insHeaderFlat();
  const contoh = {
    nama: 'Ustadz Contoh', psmv: 24, psms: 23000, psmj: 552000,
    musrif: 50000, khv: 20, khs: 1000, kht: 20000, rapot: 100000,
    jbt1n: 'Mudir', jbt1j: 2300000, piket: 100000,
    i1j: 'Insentif Tahfidz', i1v: 5, i1s: 50000, i1n: 250000,
    potj: 'Infaq Sosial', potn: 10000, tseb: 3222000, tses: 3212000,
  };
  downloadCsv('template-import-rekap-insentif.csv', [
    flat.map(h => h.label),
    flat.map(h => (h.id in contoh) ? contoh[h.id] : ''),
  ]);
}
function importRekap(grid, periode) {
  let parsed = [];
  openModal('📥 Import Rekap Insentif — ' + esc(periodeLabel(periode)), `
    <p class="hint">Header baris pertama = <strong>45 kolom datar</strong> sesuai format PDF (lihat <em>⬇ Template CSV</em>). Kolom <strong>No</strong> &amp; <strong>kolom hitung</strong> (Jumlah/Total/Total Sebelum/Setelah Potongan) boleh diisi — nilai hitung diabaikan &amp; dihitung ulang. Seluruh baris di canvas akan <strong>diganti</strong> isi file (ada konfirmasi bila canvas terisi). Angka boleh memakai format <em>23.000</em> / <em>Rp 23.000</em> / <em>1.234,56</em>.</p>
    <div class="flex wrap-actions" style="margin-top:12px">
      <button class="btn" id="im-r-tpl">⬇ Template CSV</button>
      <label class="btn btn-primary" style="cursor:pointer">📥 Pilih File (.xlsx / .csv)<input type="file" id="im-r-file" accept=".xlsx,.xls,.csv" hidden></label>
    </div>
    <div id="im-r-prev" class="mt"></div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button><button class="btn btn-gold" id="im-r-go" disabled>📥 Import Sekarang</button>`, 780);

  $('#im-r-tpl').onclick = () => unduhTemplateRekap();
  $('#im-r-file').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      let rows;
      if (/\.csv$/i.test(file.name)) {
        rows = parseCsvText(await file.text());
      } else {
        if (typeof XLSX === 'undefined') throw new Error('Library Excel belum termuat (butuh internet). Simpan file sebagai CSV lalu import ulang.');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      }
      parsed = rows.filter(r => r && Object.values(r).some(v => String(v ?? '').trim() !== ''));
      $('#im-r-go').disabled = !parsed.length;
      if (!parsed.length) { $('#im-r-prev').innerHTML = '<p class="muted">Tidak ada baris terbaca.</p>'; return; }
      const heads = Object.keys(parsed[0]);
      const flat = insHeaderFlat();
      const dikenal = new Set(flat.map(h => insNormHeader(h.label)));
      const takDikenal = heads.filter(h => !dikenal.has(insNormHeader(h)));
      $('#im-r-prev').innerHTML = `
        <div class="card card-pad" style="box-shadow:none;background:var(--green-50);border-color:var(--green-100)">
          <strong>${parsed.length} baris terbaca</strong> — ${heads.length} kolom: ${heads.slice(0, 12).map(h => `<span class="badge lunas" style="margin:2px">${esc(h)}</span>`).join('')}${heads.length > 12 ? '…' : ''}
          ${takDikenal.length ? `<div class="hint" style="margin-top:6px">⚠ kolom tak dikenal (diabaikan): ${takDikenal.map(esc).join(', ')}</div>` : ''}
        </div>
        <div class="table-wrap mt" style="margin-top:12px;max-height:220px;overflow:auto">
          <table><thead><tr>${heads.slice(0, 8).map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${parsed.slice(0, 5).map(r => `<tr>${heads.slice(0, 8).map(h => `<td>${esc(String(r[h] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>
        </div>`;
    } catch (err) { toast(err.message, 'error'); }
    e.target.value = '';
  };
  $('#im-r-go').onclick = () => {
    if (!parsed.length) return;
    /* peta header → leaf */
    const flat = insHeaderFlat();
    const peta = new Map();
    flat.forEach(h => { if (h.t !== 'no' && h.t !== 'calc') { peta.set(insNormHeader(h.label), h); peta.set(insNormHeader(h.id), h); } });
    const baris = [];
    let tanpaNama = 0;
    parsed.forEach(r => {
      const b = { nama: '', c: {} };
      Object.keys(r).forEach(k => {
        const h = peta.get(insNormHeader(k));
        if (!h) { return; }
        const teks = String(r[k] ?? '').trim();
        if (teks === '' || teks === '-') { return; }
        if (h.id === 'nama') { b.nama = teks; return; }
        const v = insParse(teks, h.t);
        if (v !== null && v !== '') { b.c[h.id] = v; }
      });
      if (!b.nama) { if (Object.keys(b.c).length) { tanpaNama++; } return; }
      baris.push(b);
    });
    if (!baris.length) { return toast('Tidak ada baris ber-nama guru — periksa kolom "Nama"', 'error'); }
    const lama = (grid.data() || []).filter(x => String(x.nama || '').trim()).length;
    if (lama && !confirm('Ganti ' + lama + ' baris di canvas dengan ' + baris.length + ' baris dari file?')) { return; }
    grid.ganti(baris);
    closeModal();
    let pesan = baris.length + ' baris diimport — tinjau lalu klik 💾 Simpan';
    if (tanpaNama) { pesan += ' (' + tanpaNama + ' baris tanpa nama diabaikan)'; }
    toast(pesan);
  };
}

/* ---------- markup slip gaji per orang (dipakai modal slip & cetak semua slip) ---------- */
function slipHTML(b, it, elId) {
  const set = GJ.profil || {};
  const kotaTgl = [set.kota, tglPanjang(b.tanggal)].filter(Boolean).join(', ');
  const kw = (n) => 'Rp ' + angkaKw(n);                       /* Rp 3.000.000,00 */
  let hari = '';
  try { hari = new Date(b.tanggal + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long' }); } catch (e) {}
  /* 1 baris rincian: Vol | Satuan (harga per satuan) | Total = Vol × Satuan */
  const anak = (ket, nom, vol) => {
    const jum = jmlKomp(nom, vol);
    if (jum <= 0) { return ''; }
    return `<tr><td class="num muted">↳</td><td>${esc(ket)}</td>
      <td class="num">${Number(vol) > 0 ? esc(String(vol)) : ''}</td>
      <td class="num">${kw(nom)}</td>
      <td class="num">${kw(jum)}</td></tr>`;
  };
  const grup = (huruf, nama, isi) => isi ? `
      <tr class="bk-grp"><td class="num"><strong>${huruf}</strong></td><td colspan="4"><strong>${esc(nama)}</strong></td></tr>${isi}` : '';
  const sub = (ket, nilai) => `
      <tr class="bk-sub"><td></td><td colspan="3"><strong>${esc(ket)}</strong></td><td class="num"><strong>${kw(nilai)}</strong></td></tr>`;

  /* pemetaan nama rincian → kelompok slip (meniru header Rekap Insentif):
     A Gaji Pokok — Guru Al-Qur'an, Musyrif, Gaji Pokok Laundry, Pengabdian
     B Tunjangan   — Kehadiran, Pendidikan, Keluarga, Masa Kerja, Wali Kelas, Murabi, Jabatan 2
                     (Jabatan 2 memakai nama kolom "Jabatan 2" Rekap Insentif bila custom)
     sisanya       — C Insentif Lainnya */
  const normNama = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const GRUP_RINCI = (() => {
    const m = {};
    const set = (g, ...n) => n.forEach(x => { m[normNama(x)] = g; });
    set('A', "Guru Al-Qur'an", 'Guru Qur\'an', 'Guru Al Quran', 'Guru Quran');
    set('A', 'Musyrif', 'Musrif', 'Musrif/fah');
    set('A', 'Gaji Pokok Laundry', 'Laundry');
    set('A', 'Pengabdian');
    set('B', 'Kehadiran');
    set('B', 'Pendidikan', 'Tunjangan Pendidikan');
    set('B', 'Keluarga', 'Tunjangan Keluarga');
    set('B', 'Masa Kerja', 'Tunjangan Masa Kerja');
    set('B', 'Wali Kelas', 'Murabi', 'Jabatan 2');
    return m;
  })();

  /* data guru (tersinkron dari Rekap Insentif) — sumber nama jenis potongan & nama Jabatan 2 */
  const guruIt = (() => {
    try { return (GJ && Array.isArray(GJ.guru) ? GJ.guru : []).find(x => String(x.id) === String(it.guru_id)) || null; }
    catch (e) { return null; }
  })();

  /* Jabatan 2: rincian bernama kolom "Jabatan 2" Rekap Insentif → dipaksa ke kelompok B Tunjangan
     (nama rincian custom seperti "Ketua Kegiatan" tadinya jatuh ke C Insentif Lainnya) */
  const jab2 = String(it.jabatan_2 || '').trim() || (guruIt ? String(guruIt.jabatan_2 || '').trim() : '');
  if (jab2) { GRUP_RINCI[normNama(jab2)] = 'B'; }

  const rinci = (Array.isArray(it.insentif_rinci) ? it.insentif_rinci : [])
    .filter(e => e && jmlKomp(e.nominal, e.volume) > 0);
  const sudah = new Set();
  const ambil = (...alias) => {
    for (let i = 0; i < rinci.length; i++) {
      if (sudah.has(i)) { continue; }
      const n = normNama(rinci[i].nama);
      if (alias.some(a => normNama(a) === n)) { sudah.add(i); return rinci[i]; }
    }
    return null;
  };
  const baris = (e, label) => (e ? anak(label != null ? label : (e.nama || 'Insentif'), e.nominal, e.volume) : '');
  const sisaGrup = (g) => rinci.reduce((acc, e, i) => {
    if (sudah.has(i) || GRUP_RINCI[normNama(e.nama)] !== g) { return acc; }
    sudah.add(i);
    return acc + anak(e.nama || 'Insentif', e.nominal, e.volume);
  }, '');

  /* A — Gaji Pokok: pokok SMP & SMA + rincian yang menaungi pokok */
  const adaSma = it.gaji_pokok_sma !== undefined && it.gaji_pokok_sma !== null;
  let rPokok = anak(adaSma ? 'Gaji Pokok SMP' : 'Gaji Pokok', it.gaji_pokok, it.gaji_pokok_vol)
    + anak('Gaji Pokok SMA', Number(it.gaji_pokok_sma) || 0, Number(it.gaji_pokok_sma_vol) || 0);
  rPokok += baris(ambil('Guru Al-Qur\'an', 'Guru Qur\'an', 'Guru Al Quran', 'Guru Quran'), 'Guru Al-Qur\'an');
  rPokok += baris(ambil('Musyrif', 'Musrif', 'Musrif/fah'), 'Musyrif');
  rPokok += baris(ambil('Gaji Pokok Laundry', 'Laundry'), 'Gaji Pokok Laundry');
  rPokok += baris(ambil('Pengabdian'), 'Pengabdian');
  rPokok += sisaGrup('A');

  /* B — Tunjangan: rincian 1–5 + Wali Kelas/Murabi; nama jabatan ikut judul grup */
  const jab = String(it.jabatan || '').trim();
  let rTunj = baris(ambil('Kehadiran'), 'Kehadiran')
    + baris(ambil('Pendidikan', 'Tunjangan Pendidikan'), 'Tunjangan Pendidikan')
    + anak('Tunjangan Jabatan' + (jab ? ' — ' + jab : ''), it.tunjangan, it.tunjangan_vol)
    + baris(ambil('Keluarga', 'Tunjangan Keluarga'), 'Tunjangan Keluarga')
    + baris(ambil('Masa Kerja', 'Tunjangan Masa Kerja'), 'Tunjangan Masa Kerja')
    + baris(ambil('Wali Kelas'), 'Tunjangan Wali Kelas')
    + baris(ambil('Murabi'), 'Tunjangan Murabi');
  rTunj += sisaGrup('B');

  /* C — Insentif Lainnya: sisa rincian yang tak masuk A/B (data lama tanpa rinci → 1 baris) */
  let rIns = '';
  rinci.forEach((e, i) => {
    if (sudah.has(i)) { return; }
    sudah.add(i);
    rIns += anak(e.nama || 'Insentif', e.nominal, e.volume);
  });
  if (!rinci.length) { rIns = anak('Insentif', it.insentif, 0); }
  /* seluruh rincian A+B+C — dasar Total Insentif sebelum potongan */
  const totalRinci = rinci.length
    ? rinci.reduce((a, e) => a + jmlKomp(e.nominal, e.volume), 0)
    : (Number(it.insentif) || 0);

  /* D — Potongan: nama jenis = kolom "Jenis" yang di-entry pada Rekap Insentif
     (sudah dua arah Rekap ↔ Data Guru — ambil dari data guru dulu, batch jadi cadangan) */
  const potJenisRekap = guruIt ? String(guruIt.potongan_jenis || '').trim() : '';
  const potNama = potJenisRekap || String(it.potongan_jenis || '').trim() || 'Potongan';
  const potJml  = jmlKomp(it.potongan, it.potongan_vol);
  const rPot    = anak(potNama, it.potongan, it.potongan_vol);

  /* Total Insentif sebelum potongan = A (pokok SMP/SMA) + B (seluruh tunjangan) + C (seluruh rincian) */
  const totalSebelum = jmlKomp(it.gaji_pokok, it.gaji_pokok_vol)
    + jmlKomp(Number(it.gaji_pokok_sma) || 0, Number(it.gaji_pokok_sma_vol) || 0)
    + jmlKomp(it.tunjangan, it.tunjangan_vol)
    + totalRinci;

  return `
    <article class="surat" id="${elId || 'slip-body'}">
      <header class="surat-kop">
        <div class="surat-kop-logo">${set.logo ? `<img src="${esc(set.logo)}" alt="Logo">` : esc((set.logo_teks || 'PP').toUpperCase().slice(0, 3))}</div>
        <div class="surat-kop-txt">
          <h2>${esc(set.nama_pesantren || '')}</h2>
          <p>${set.alamat ? esc(set.alamat) : ''}</p>
          ${set.web || set.telp ? `<p>${[set.web, set.telp].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
        </div>
        <div class="surat-kop-spasi" aria-hidden="true"></div>
      </header>

      <div class="bk-no">Nomor&nbsp;&nbsp;:&nbsp;&nbsp;<strong>${esc(b.no_bkk || '-')}</strong></div>
      <h3 class="bk-judul">BUKTI PENGELUARAN KAS<br>${esc(String(set.nama_pesantren || '').toUpperCase())}<br>GAJI GURU DAN KARYAWAN</h3>

      <table class="surat-meta bk-info">
        <tr><td class="k">Tanggal</td><td class="c">:</td><td class="v">${esc((hari ? hari + ', ' : '') + tglPanjang(b.tanggal))}</td></tr>
        <tr><td class="k">Periode</td><td class="c">:</td><td class="v">${esc(periodeLabel(b.periode))}</td></tr>
        <tr><td class="k">Jumlah</td><td class="c">:</td><td class="v"><strong>${kw(it.total)}</strong></td></tr>
        <tr><td class="k">Terbilang</td><td class="c">:</td><td class="v"><em>${esc(terbilangRapi(it.total))}</em></td></tr>
        <tr><td class="k">Dibayarkan Kepada</td><td class="c">:</td><td class="v"><strong>${esc(it.nama)}</strong></td></tr>
        <tr><td class="k">Keterangan</td><td class="c">:</td><td class="v">${esc([b.akun, b.sumber_dana].filter(Boolean).join(' ← '))}${b.keterangan ? ' · ' + esc(b.keterangan) : ''}</td></tr>
      </table>

      <table class="surat-tbl bk-tbl">
        <thead><tr>
          <th class="num" style="width:44px">No</th><th>Keterangan</th>
          <th class="num" style="width:70px">Vol</th>
          <th class="num" style="width:150px">Satuan</th>
          <th class="num" style="width:170px">Total</th>
        </tr></thead>
        <tbody>
          ${grup('A', 'Gaji Pokok', rPokok)}
          ${grup('B', jab ? 'Tunjangan — ' + jab : 'Tunjangan', rTunj)}
          ${rIns ? `
          <tr class="bk-grp"><td class="num"><strong>C</strong></td><td colspan="4"><strong>Insentif Lainnya</strong></td></tr>
          ${rIns}` : ''}
          ${totalSebelum ? sub('Total Insentif sebelum potongan', totalSebelum) : ''}
          ${grup('D', 'Potongan', rPot)}
          ${totalSebelum ? sub('Total Insentif setelah potongan', totalSebelum - potJml) : ''}
          <tr class="bk-total"><td></td><td colspan="3"><strong>Jumlah terima</strong></td><td class="num"><strong>${kw(it.total)}</strong></td></tr>
        </tbody>
      </table>

      <footer class="surat-ttd">
        <div class="bk-ttd-kiri">
          <div class="bk-h">Mengetahui</div>
          <div class="bk-dua">
            <div class="bk-satu">
              <div class="bk-jab">Mudir</div>
              <div class="st-ttd-ruang">${set.ttd_mudir ? `<img src="${esc(set.ttd_mudir)}" alt="TTD Mudir">` : ''}</div>
              <div class="st-nama">${esc(set.nama_mudir || '-')}</div>
            </div>
            <div class="bk-satu">
              <div class="bk-jab">Bendahara</div>
              <div class="st-ttd-ruang">${set.ttd_bendahara ? `<img src="${esc(set.ttd_bendahara)}" alt="TTD Bendahara">` : ''}</div>
              <div class="st-nama">${esc(set.nama_bendahara || '-')}</div>
            </div>
          </div>
        </div>
        <div class="bk-ttd-kanan">
          <div class="st-tgl">${esc(kotaTgl)}</div>
          <div class="bk-jab">Diterima</div>
          <div class="st-ttd-ruang">${it.ttd ? `<img src="${esc(it.ttd)}" alt="Tanda Tangan Penerima">` : ''}</div>
          <div class="st-nama">${esc(it.nama)}</div>
        </div>
      </footer>
    </article>`;
}

/* ---------- modal slip gaji per orang: cetak JPG + kirim WA + link ttd ---------- */
function bukaSlip(b, it) {
  const link = slipTautan(b.id, it.guru_id);
  openModal('🖨️ Slip Gaji — ' + it.nama, `
    ${slipHTML(b, it, 'slip-body')}
    <div class="form-grid" style="margin-top:12px">
      <div class="field"><label>No. WhatsApp Guru</label><input id="sl-hp" value="${esc(it.no_wa || '')}" placeholder="0856… / 628…"></div>
      <div class="field full"><label>Pesan WhatsApp</label>
        <textarea id="sl-pesan" rows="7">${esc(pesanSlip(b, it, link))}</textarea>
        <span class="hint">Slip gaji (JPG) + tautan tanda tangan penerimaan dikirim bersama pesan ini ke antrean bot WhatsApp.</span></div>
    </div>`,
    `<button class="btn" id="sl-cetak">🖨️ Cetak</button>
     <button class="btn" id="sl-jpg">⬇ JPG</button>
     <button class="btn btn-primary" id="sl-wa">📱 Kirim WhatsApp</button>
     <button class="btn" id="sl-tautan">🔗 Salin Link TTD</button>
     <button class="btn" onclick="closeModal()">Tutup</button>`, 780);

  const salin = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(link); }
      else {
        const ta = document.createElement('textarea'); ta.value = link; document.body.appendChild(ta);
        ta.select(); document.execCommand('copy'); ta.remove();
      }
      toast('Link tanda tangan disalin');
    } catch (e) { toast('Gagal menyalin: ' + link, 'error'); }
  };
  $('#sl-tautan').onclick = salin;

  $('#sl-cetak').onclick = async () => {
    try { await cetakDokumenGambar(await slipJPG(), 'Slip Gaji'); }
    catch (e) { toast(e.message, 'error'); }
  };
  $('#sl-jpg').onclick = async () => {
    let jpg;
    try { jpg = await slipJPG(); }
    catch (e) { return toast(e.message, 'error'); }
    const a = document.createElement('a');
    a.href = jpg;
    a.download = 'SlipGaji_' + b.periode + '_' + String(it.nama || '').replace(/[^A-Za-z0-9]+/g, '_') + '.jpg';
    a.click();
    toast('Slip gaji JPG diunduh');
  };
  $('#sl-wa').onclick = async () => {
    const hp = $('#sl-hp').value.trim();
    if (!hp) { return toast('Isi No. WhatsApp guru — atau tambahkan di Data Guru', 'error'); }
    const btn = $('#sl-wa');
    btn.disabled = true;
    try {
      const gambar = await slipJPG();
      await API.post('/api/gaji', {
        act: 'kirim-wa', id: b.id, gid: it.guru_id,
        no_hp: hp, pesan: $('#sl-pesan').value, gambar
      });
      closeModal();
      toast('Slip gaji masuk antrean kirim WhatsApp');
      await pageGaji();
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };
}

/** Tunggu seluruh <img> pada dokumen selesai termuat — dipakai cetak slip & cetak semua laporan */
function tungguGambar(doc, ms) {
  return new Promise(res => {
    const d = doc || document;
    const imgs = [].slice.call(d.images || []);
    if (!imgs.length) { return res(); }
    let sisa = imgs.length, sudah = false;
    const selesai = () => { if (!sudah && --sisa <= 0) { sudah = true; res(); } };
    imgs.forEach(im => { if (im.complete) { selesai(); } else { im.onload = selesai; im.onerror = selesai; } });
    setTimeout(() => { if (!sudah) { sudah = true; res(); } }, ms || 5000);
  });
}

/** Muat pas F4 portrait (210×330 mm) pada dokumen slip — 1 slip = tepat 1 halaman penuh.
    Algoritma sama dengan kwitansi 3/halaman: atur LEBAR tata letak (w0/s) lalu zoom s sehingga
    tinggi & lebar VISUAL persis isi halaman (margin @page 0,5 cm → 320 mm). Akibatnya:
    - slip kependekan → diperbesar sampai penuh (tidak menyisakan pita putih di bawah);
    - slip kepanjangan → lebar tata letak dilebarkan dulu sehingga teks lebih renggang dan
      penyusutan huruf jauh lebih kecil dari sekadar memperkecil seluruh halaman (tidak mengecil).
    Dijalankan ulang saat beforeprint karena logo & gambar tanda tangan baru termuat sesudah
    halaman dibuka; zoom mengubah tata letak sehingga pemisah halaman ikut mengikuti. */
function pasangZoomSlip(doc) {
  const d = doc || document;
  const MM = 96 / 25.4;
  const tinggiF4 = (330 - 10) * MM;
  const sasaran = tinggiF4 - 0.5;              /* beri ruang sub-piksel supaya tidak lebih */
  try {
    [].slice.call(d.querySelectorAll('.surat')).forEach(el => {
      el.style.zoom = ''; el.style.transform = ''; el.style.marginBottom = '';
      el.style.width = ''; el.style.maxWidth = '';
      if (!el.getClientRects().length) { return; }
      const w0 = el.getBoundingClientRect().width;
      const h0 = el.getBoundingClientRect().height;
      if (!w0 || !h0) { return; }
      const pakaiZoom = !!(d.defaultView && d.defaultView.CSS && d.defaultView.CSS.supports && d.defaultView.CSS.supports('zoom', '1'));
      const f = fitScan(el, w0, sasaran);
      if (pakaiZoom) {
        el.style.zoom = f.s;
      } else {
        el.style.transform = 'scale(' + f.s + ')';
        el.style.transformOrigin = 'top left';
        el.style.marginBottom = (el.offsetHeight * (f.s - 1)) + 'px';
      }
    });
  } catch (e) {}
}

/* ---------- cetak SELURUH slip satu periode dalam satu sesi cetak — F4 portrait margin 0,5 cm, warna tetap ---------- */
async function cetakSlipSemua(b, kumpul) {
  let batch = b;
  if (!Array.isArray(batch.items) || !batch.items.length) {
    try { batch = (await API.get('/api/gaji?id=' + encodeURIComponent(b.id))).batch; }
    catch (e) { if (kumpul) { throw e; } return toast(e.message, 'error'); }
  }
  const items = (batch.items || []).filter(Boolean);
  if (!items.length) { if (kumpul) { return null; } return toast('Tidak ada slip pada periode ini', 'error'); }

  /* mode kumpul (cetak semua): serahkan fragmen polos — slip F4 potrait muat lewat halaman
     bernama kit-dok + pasangZoomSlip; judul+periode jadi bahan pemisah sebelum halaman slip */
  if (kumpul) {
    return { polos: true, judul: 'SLIP GAJI',
      periodeTeks: String(periodeLabel(batch.periode) || '').toUpperCase(),
      body: items.map((it, i) => slipHTML(batch, it, 'slip-body-' + i)).join('\n'),
      kertas: 'dok', zoomSlip: true, ttd: false };
  }
  let css = '';
  try { css = await cssUntukRender(); } catch (e) {}
  const w = window.open('', '_blank');
  if (!w) { return toast('Jendela cetak diblokir browser — izinkan pop-up lalu coba lagi', 'error'); }
  const doc = w.document;
  doc.open();
  doc.write(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>Slip Gaji ${esc(periodeLabel(batch.periode))}</title>
<style>${css}</style>
<style>
@page { size: 210mm 330mm; margin: 0.5cm; }
*, *::before, *::after { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
html, body { margin:0; padding:0; background:#fff; }
.surat { page-break-after: always; break-after: page; box-shadow:none;
  border:0; border-radius:0;
  /* lebar diset persis = lebar isi halaman (210 mm − margin 0,5 cm = 200 mm) supaya
     tata letak di layar sama dengan saat cetak → perhitungan zoom tidak meleset */
  width:200mm; max-width:200mm; margin:0 auto; }
.surat:last-child { page-break-after: auto; break-after: auto; }
</style></head><body>${items.map((it, i) => slipHTML(batch, it, 'slip-body-' + i)).join('\n')}</body></html>`);
  doc.close();

  const skalaF4 = () => pasangZoomSlip(doc);
  try { w.addEventListener('beforeprint', skalaF4); } catch (e) {}
  (async () => {
    try {
      await tungguGambar(doc);
      if (w.document && w.document.fonts && w.document.fonts.ready) { await w.document.fonts.ready; }
    } catch (e) {}
    skalaF4();
    try { w.focus(); } catch (e) {}
    setTimeout(() => { try { w.print(); } catch (e) {} }, 250);
  })();
  toast(`Membuka cetak ${items.length} slip — kertas F4 portrait (210×330 mm), 1 slip per halaman`);
}

/* ---------- kirim slip satu periode ke WhatsApp secara KUMULATIF ----------
   Satu JPG slip dirender per guru lalu masuk antrean bot (act kirim-wa) —
   guru tanpa No. WhatsApp dilewati, yang sudah pernah dikirim boleh dikirim ulang. */
async function muatBatchPenuh(b) {
  if (b && Array.isArray(b.items) && b.items.length) { return b; }
  try { return (await API.get('/api/gaji?id=' + encodeURIComponent(b.id))).batch; }
  catch (e) { throw new Error(e.message || 'Gagal memuat slip periode ini'); }
}

async function kirimSemuaSlip(b, tombol) {
  let batch = b;
  try { batch = await muatBatchPenuh(b); } catch (e) { return toast(e.message, 'error'); }
  const items = ((batch && batch.items) || []).filter(Boolean);
  if (!items.length) { return toast('Tidak ada slip pada periode ini', 'error'); }
  const adaWa = items.filter(it => String(it.no_wa || '').trim());
  const tanpaWa = items.length - adaWa.length;
  if (!adaWa.length) { return toast('Belum ada No. WhatsApp pada data guru — isi di Data Guru & Karyawan', 'error'); }
  const ulang = adaWa.filter(it => it.wa).length;
  if (!confirm('Kirim slip ' + periodeLabel(batch.periode) + ' ke ' + adaWa.length + ' guru secara kumulatif?'
    + (tanpaWa ? '\n\n' + tanpaWa + ' guru tanpa No. WhatsApp dilewati.' : '')
    + (ulang ? '\n' + ulang + ' guru sudah pernah dikirim — akan dikirim ulang.' : '')
    + '\n\nSlip + tautan tanda tangan masuk antrean bot WhatsApp satu per satu.')) { return; }

  const btn = (tombol && tombol.isConnected) ? tombol : null;
  const teksAwal = btn ? btn.innerHTML : '';
  const setTeks = (t) => { if (btn) { btn.innerHTML = t; } };
  if (btn) { btn.disabled = true; setTeks('⏳ 0/' + adaWa.length); }

  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-10000px;top:0;width:760px;visibility:hidden;';
  document.body.appendChild(box);

  let n = 0, gagal = 0;
  for (const it of adaWa) {
    try {
      box.innerHTML = slipHTML(batch, it, 'slip-bulk');
      const gambar = await domJPG('slip-bulk', 'Slip gaji');
      await API.post('/api/gaji', {
        act: 'kirim-wa', id: batch.id, gid: it.guru_id,
        no_hp: String(it.no_wa || '').trim(),
        pesan: pesanSlip(batch, it, slipTautan(batch.id, it.guru_id)),
        gambar
      });
      n++;
    } catch (e) { gagal++; }
    setTeks('⏳ ' + (n + gagal) + '/' + adaWa.length);
  }
  box.remove();
  if (btn) { btn.disabled = false; setTeks(teksAwal); }

  if (n) { toast(n + ' slip masuk antrean kirim WhatsApp' + (gagal ? ' (' + gagal + ' gagal)' : '')); }
  if (gagal) { toast(gagal + ' slip gagal dikirim', 'error'); }
  if (STATE.page === 'gaji') { try { await pageGaji(); } catch (e) {} }
}

/* ---------- cetak tabel Data Guru & Karyawan — kertas F4 landscape, margin 0,5 cm ---------- */
/* =========================================================
   REKAP INSENTIF BULANAN — grid spreadsheet <canvas>
   meniru format PDF "Insentif November": 45 kolom,
   header berlapis 4 baris, sel Jumlah/Total dihitung
   otomatis, cetak F4 landscape margin 0,3 cm
   ========================================================= */
const INS_H_HEAD = 22;
const INS_H_ROW = 24;

const INS_LEAVES = (() => {
  const L = [];
  const add = (id, label, w, t) => { L.push({ id, label, w, t }); };
  add('no', 'No', 34, 'no');
  add('nama', 'Nama', 150, 'text');
  add('psmv', 'Vol', 36, 'num'); add('psms', 'Satuan', 52, 'num'); add('psmj', 'Jumlah', 62, 'calc');
  add('psav', 'Vol', 36, 'num'); add('psas', 'Satuan', 52, 'num'); add('psaj', 'Jumlah', 62, 'calc');
  add('musrif', 'Musrif/fah', 58, 'num');
  add('gurual', 'Guru Al-Qur\'an', 68, 'num');
  add('khv', 'Vol', 34, 'num'); add('khs', 'Satuan', 50, 'num'); add('kht', 'Total', 58, 'calc');
  add('rapot', 'Rapot', 52, 'num'); add('asat', 'ASAT', 48, 'num'); add('didik', 'Pendidikan', 56, 'num');
  add('jbt1n', 'Jabatan', 74, 'text'); add('jbt1j', 'Jumlah', 62, 'num');
  add('jbt2n', 'Jabatan', 74, 'text'); add('jbt2j', 'Jumlah', 62, 'num');
  add('piket', 'Piket', 50, 'num'); add('masaker', 'Masa Kerja', 58, 'num'); add('tamb', 'Tambahan', 50, 'num');
  add('kel', 'Keluarga', 52, 'num');
  ['i1', 'i2', 'i3', 'i4'].forEach(pfx => {
    add(pfx + 'j', 'Jenis', 84, 'text'); add(pfx + 'v', 'Vol', 34, 'num');
    add(pfx + 's', 'Satuan', 50, 'num'); add(pfx + 'n', 'Jumlah', 58, 'calc');
  });
  add('ekstrak', 'Ekstrak urikuler', 62, 'num');
  add('potj', 'Jenis', 150, 'text'); add('potn', 'Jumlah', 70, 'num');
  add('tseb', 'Total Sebelum Potongan', 78, 'calc');
  add('tses', 'Jumlah Setelah Potongan', 86, 'calc');
  return L;
})();

const INS_HEAD = (() => {
  const H = [];
  const sel = (c0, c1, r0, r1, ...lines) => H.push({ c0, c1, r0, r1, lines });
  sel(0, 0, 0, 3, 'No');
  sel(1, 1, 0, 3, 'Nama');
  sel(2, 4, 0, 1, 'Pokok SMP'); sel(2, 2, 2, 3, 'Vol'); sel(3, 3, 2, 3, 'Satuan'); sel(4, 4, 2, 3, 'Jumlah');
  sel(5, 7, 0, 1, 'Pokok SMA'); sel(5, 5, 2, 3, 'Vol'); sel(6, 6, 2, 3, 'Satuan'); sel(7, 7, 2, 3, 'Jumlah');
  sel(8, 8, 0, 3, 'Musrif/fah');
  sel(9, 9, 0, 3, 'Guru Al-', 'Qur\'an');
  sel(10, 23, 0, 0, 'Tunjangan');
  sel(10, 12, 1, 2, 'Kehadiran'); sel(10, 10, 3, 3, 'Vol'); sel(11, 11, 3, 3, 'Satuan'); sel(12, 12, 3, 3, 'Total');
  sel(13, 15, 1, 2, 'Tunjangan'); sel(13, 13, 3, 3, 'Rapot'); sel(14, 14, 3, 3, 'ASAT'); sel(15, 15, 3, 3, 'Pendidikan');
  sel(16, 17, 1, 2, 'Jabatan 1'); sel(16, 16, 3, 3, 'Jabatan'); sel(17, 17, 3, 3, 'Jumlah');
  sel(18, 19, 1, 2, 'Jabatan 2'); sel(18, 18, 3, 3, 'Jabatan'); sel(19, 19, 3, 3, 'Jumlah');
  sel(20, 22, 1, 2, 'Tunjangan'); sel(20, 20, 3, 3, 'Piket'); sel(21, 21, 3, 3, 'Masa Kerja'); sel(22, 22, 3, 3, 'Tambahan');
  sel(23, 23, 1, 3, 'Keluarga');
  sel(24, 40, 0, 1, 'Insentif lainnya');
  for (let g = 0; g < 4; g++) {
    const b = 24 + g * 4;
    sel(b, b, 2, 3, 'Jenis'); sel(b + 1, b + 1, 2, 3, 'Vol');
    sel(b + 2, b + 2, 2, 3, 'Satuan'); sel(b + 3, b + 3, 2, 3, 'Jumlah');
  }
  sel(40, 40, 2, 3, 'Ekstrak', 'urikuler');
  sel(41, 42, 0, 1, 'Potongan'); sel(41, 41, 2, 3, 'Jenis'); sel(42, 42, 2, 3, 'Jumlah');
  sel(43, 43, 0, 3, 'Total', 'Sebelum', 'Potongan');
  sel(44, 44, 0, 3, 'Jumlah Setelah', 'Potongan');
  H.sort((a, b) => (a.c0 - b.c0) || (a.r0 - b.r0));
  return H;
})();

/* Data Guru & Karyawan — kanvas 48 kolom: 3 kolom identitas (No WA, Kelompok,
   Status) + 45 kolom komponen gaji persis urutan INS_LEAVES */
const GRU_LEAVES = (() => {
  const L = [];
  const add = (id, label, w, t) => { L.push({ id, label, w, t }); };
  add('no', 'No', 34, 'no');
  add('nama', 'Nama', 150, 'text');
  add('nowa', 'No WA', 96, 'text');
  add('kelompok', 'Kelompok', 92, 'text');
  add('aktif', 'Status', 64, 'text');
  INS_LEAVES.slice(2).forEach(l => { L.push({ id: l.id, label: l.label, w: l.w, t: l.t }); });
  return L;
})();

const GRU_HEAD = (() => {
  const H = [];
  const sel = (c0, c1, r0, r1, ...lines) => H.push({ c0, c1, r0, r1, lines });
  sel(0, 0, 0, 3, 'No');
  sel(1, 1, 0, 3, 'Nama');
  sel(2, 2, 0, 3, 'No WA');
  sel(3, 3, 0, 3, 'Kelompok');
  sel(4, 4, 0, 3, 'Status');
  INS_HEAD.forEach(hd => {
    if (hd.c0 >= 2) { H.push({ c0: hd.c0 + 3, c1: hd.c1 + 3, r0: hd.r0, r1: hd.r1, lines: hd.lines.slice() }); }
  });
  H.sort((a, b) => (a.c0 - b.c0) || (a.r0 - b.r0));
  return H;
})();

/* peta nama rincian tetap → kolom kanvas (case-insens) — dipakai guruKeBaris */
const GRU_RINCI_PETA = {
  'musrif/fah': 'musrif',
  "guru al-qur'an": 'gurual',
  'rapot': 'rapot',
  'asat': 'asat',
  'pendidikan': 'didik',
  'piket': 'piket',
  'masa kerja': 'masaker',
  'tambahan': 'tamb',
  'keluarga': 'kel',
  'ekstrak urikuler': 'ekstrak',
};

/** 1 data guru → 1 baris kanvas: identitas (No WA/Kelompok/Status) di c.*,
 *  komponen gaji mengikuti kolom rekap, rincian tak muat → b.sisa */
function guruKeBaris(g) {
  g = g || {};
  const c = {};
  const nm = String(g.nama || '').trim();
  if (String(g.no_wa || '').trim()) { c.nowa = String(g.no_wa).trim(); }
  if (String(g.kelompok || '').trim()) { c.kelompok = String(g.kelompok).trim(); }
  c.aktif = g.aktif ? 'aktif' : 'nonaktif';
  if (String(g.jabatan || '').trim()) { c.jbt1n = String(g.jabatan).trim(); }
  if (String(g.jabatan_2 || '').trim()) { c.jbt2n = String(g.jabatan_2).trim(); }
  if (Number(g.gaji_pokok) > 0) { c.psms = Number(g.gaji_pokok); }
  if (Number(g.gaji_pokok_vol) > 0) { c.psmv = Number(g.gaji_pokok_vol); }
  if (Number(g.gaji_pokok_sma) > 0) { c.psas = Number(g.gaji_pokok_sma); }
  if (Number(g.gaji_pokok_sma_vol) > 0) { c.psav = Number(g.gaji_pokok_sma_vol); }
  const tunj = jmlKomp(Number(g.tunjangan) || 0, Number(g.tunjangan_vol) || 0);
  if (tunj > 0) { c.jbt1j = tunj; }
  const pot = jmlKomp(Number(g.potongan) || 0, Number(g.potongan_vol) || 0);
  if (pot > 0) { c.potn = pot; }
  const potJ = String(g.potongan_jenis || '').trim();
  if (potJ) { c.potj = potJ; }
  const sisa = [];
  let slot = 0;
  const rinci = (Array.isArray(g.insentif_rinci) && g.insentif_rinci.length) ? g.insentif_rinci
    : (Number(g.insentif) > 0 ? [{ jenis_id: '', nama: 'Insentif', nominal: Number(g.insentif), volume: 0 }] : []);
  const j2k = String(g.jabatan_2 || '').trim().toLowerCase();   /* nama Jabatan 2 — utk mencocokkan rinci */
  rinci.forEach(e => {
    if (!e) { return; }
    const namaJ = String(e.nama || '').trim();
    const nom = Number(e.nominal) || 0;
    const vol = Number(e.volume) || 0;
    const total = jmlKomp(nom, vol);
    if (total <= 0) { return; }
    const k = namaJ.toLowerCase();
    /* Kehadiran menyimpan Vol + Satuan (tarif), bukan total */
    if (k === 'kehadiran' && nom > 0 && c.khs === undefined) {
      c.khs = nom;
      if (vol > 0) { c.khv = vol; }
      return;
    }
    if (k === 'jabatan 2' && c.jbt2j === undefined) { c.jbt2j = total; return; }
    /* rinci bernama persis Jabatan 2 (nama custom dari kolom jbt2n) → kolom Jabatan 2, bukan slot i1 */
    if (j2k && k === j2k && c.jbt2j === undefined) { c.jbt2j = total; return; }
    const kol = GRU_RINCI_PETA[k];
    if (kol && c[kol] === undefined) { c[kol] = total; return; }
    if (slot < 4) {
      const pfx = 'i' + (++slot);
      if (namaJ) { c[pfx + 'j'] = namaJ; }
      if (vol > 0) { c[pfx + 'v'] = vol; }
      if (nom > 0) { c[pfx + 's'] = nom; }
      return;
    }
    sisa.push({ nama: namaJ || 'Insentif', nominal: nom, volume: vol });
  });
  return { id: String(g.id || ''), nama: nm, c, sisa };
}

const INS_SUM_RAW = ['musrif', 'gurual', 'rapot', 'asat', 'didik', 'jbt1j', 'jbt2j', 'piket', 'masaker', 'tamb', 'kel', 'ekstrak'];
const INS_SUM_CALC = ['psmj', 'psaj', 'kht', 'i1n', 'i2n', 'i3n', 'i4n'];

function insAngka(n) {
  if (!isFinite(n)) { return '-'; }
  return Number(n).toLocaleString('id-ID', Number.isInteger(Number(n)) ? undefined : { maximumFractionDigits: 2 });
}
function insNum(b, k) {
  const c = (b && b.c) || {};
  const v = c[k];
  if (v === undefined || v === null || v === '') { return 0; }
  const n = Number(v);
  return isFinite(n) ? n : 0;
}
function insKali(b, a, d) {
  /* sama dengan jmlKomp di Data Guru/form bayar: Vol kosong → Satuan dianggap jumlah total */
  const x = insNum(b, a), y = insNum(b, d);
  return x > 0 ? x * y : y;
}
function insHitung(b, id) {
  if (id === 'psmj') { return insKali(b, 'psmv', 'psms'); }
  if (id === 'psaj') { return insKali(b, 'psav', 'psas'); }
  if (id === 'kht') { return insKali(b, 'khv', 'khs'); }
  if (id === 'i1n') { return insKali(b, 'i1v', 'i1s'); }
  if (id === 'i2n') { return insKali(b, 'i2v', 'i2s'); }
  if (id === 'i3n') { return insKali(b, 'i3v', 'i3s'); }
  if (id === 'i4n') { return insKali(b, 'i4v', 'i4s'); }
  if (id === 'tseb') {
    let s = 0;
    INS_SUM_CALC.forEach(k => { s += insHitung(b, k); });
    INS_SUM_RAW.forEach(k => { s += insNum(b, k); });
    return s;
  }
  if (id === 'tses') { return insHitung(b, 'tseb') - insNum(b, 'potn'); }
  return 0;
}
function insSelTeks(leaf, b, i) {
  if (leaf.t === 'no') { return String(i + 1); }
  if (leaf.t === 'text') {
    /* nama disimpan top-level (b.nama) — b.c.nama hanya pelengkap */
    let v = (b && b.c) ? b.c[leaf.id] : '';
    if (leaf.id === 'nama' && b && String(b.nama || '') !== '') { v = b.nama; }
    return (v !== undefined && v !== null && String(v) !== '') ? String(v) : '-';
  }
  if (leaf.t === 'num') {
    const n = insNum(b, leaf.id);
    return n ? insAngka(n) : '-';
  }
  const n = insHitung(b, leaf.id);
  return n ? insAngka(Math.round(n)) : '-';
}
function insParse(teks, t) {
  if (t === 'text') { return String(teks || '').trim(); }
  let s = String(teks || '').trim();
  if (s === '' || s === '-') { return null; }
  s = s.replace(/rp\s*/gi, '').replace(/\s/g, '');
  let n;
  if (/,\d+$/.test(s)) { n = parseFloat(s.replace(/\./g, '').replace(',', '.')); }
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) { n = parseFloat(s.replace(/\./g, '')); }
  else { n = parseFloat(s.replace(/,/g, '.')); }
  return isFinite(n) ? n : null;
}
function insPotong(ctx, teks, x, y, w) {
  if (ctx.measureText(teks).width <= w) { ctx.fillText(teks, x, y); return; }
  let s = teks;
  while (s.length > 1 && ctx.measureText(s + '…').width > w) { s = s.slice(0, -1); }
  ctx.fillText(s + '…', x, y);
}

/** zoom CSS halaman (html { zoom }) — 1 bila tidak ada zoom. Dipakai menerjemahkan
 *  clientX/clientY (satuan visual) ke koordinat internal (satuan kanvas/CSS). */
const cssZoom = () => {
  const z = parseFloat(getComputedStyle(document.documentElement).zoom);
  return Number.isFinite(z) && z > 0 ? z : 1;
};

function insBukaGrid(wrap, baris, onDirty, opt) {
  const o = opt || {};
  const leaves = Array.isArray(o.leaves) && o.leaves.length ? o.leaves : INS_LEAVES;
  const head = Array.isArray(o.head) && o.head.length ? o.head : INS_HEAD;
  const pokokRange = Array.isArray(o.pokokRange) && o.pokokRange.length === 2 ? o.pokokRange : [2, 7];
  const nC = leaves.length;
  const xOf = [];
  let acc = 0;
  for (let i = 0; i < nC; i++) { xOf.push(acc); acc += leaves[i].w; }
  const totalW = acc;
  /* kolom pertama dibekukan (No & Nama) — tetap terlihat saat kanvas digulir horizontal.
     Kanvas utama tetap menggambar konten apa adanya; overlay .ins-beku digeser sebesar
     scrollLeft lalu menggambar ulang kolom beku di tepi kiri viewport tiap gulir. */
  const freezeN = Math.max(0, Math.min(o.freeze === undefined ? 2 : (Number(o.freeze) || 0), nC));
  const freezeW = freezeN >= nC ? totalW : (freezeN > 0 ? xOf[freezeN] : 0);
  const headH = (head.reduce((m, h) => Math.max(m, h.r1), -1) + 1) * INS_H_HEAD;

  let data = Array.isArray(baris) ? baris : [];
  let sel = { r: -1, c: -1 };
  let selAkhir = null;   // ujung rentang (null = sel tunggal) — diperluas via Shift+klik, seret-klik, Shift+panah
  let seret = false;     // tombol utama ditahan → rentang mengikuti kursor
  let editing = false;
  let editR = -1, editC = -1;   // sel target saat editor terbuka — nilai disimpan ke sel ASAL, bukan ke sel yang diklik berikutnya

  wrap.classList.add('ins-scroll');
  wrap.tabIndex = 0;
  /* host dipakai ulang antar muat (innerHTML = '' tidak menghapus listener elemen
     itu sendiri) — lepas dulu listener grid lama supaya tidak menumpuk */
  if (Array.isArray(wrap.__insOff)) { wrap.__insOff.forEach(a => wrap.removeEventListener(a[0], a[1], a[2])); }
  wrap.__insOff = [];
  const dengar = (ev, fn, opt) => { wrap.addEventListener(ev, fn, opt); wrap.__insOff.push([ev, fn, opt]); };
  wrap.innerHTML = '<div class="ins-kepala"><canvas></canvas></div><div class="ins-beku"><canvas></canvas></div><canvas class="ins-utama"></canvas><input class="ins-edit" autocomplete="off" spellcheck="false">';
  const cv = wrap.querySelector('.ins-utama');
  const kep = wrap.querySelector('.ins-kepala');
  const cvK = kep.querySelector('canvas');
  const beku = wrap.querySelector('.ins-beku');
  const cvB = beku.querySelector('canvas');
  if (freezeN <= 0) { beku.style.display = 'none'; }
  const inp = wrap.querySelector('.ins-edit');
  const ctx = cv.getContext('2d');
  const ctxK = cvK.getContext('2d');
  const ctxB = cvB.getContext('2d');

  const tandai = () => { if (onDirty) { onDirty(); } };
  const maxR = () => data.length;
  function pastikan(r) {
    while (data.length <= r) { data.push({ nama: '', c: {} }); }
  }

  /** gambar 1 sel header pada konteks cc; x = posisi kiri sel (tanpa geser) */
  function gambarSelHeader(cc, hd, x) {
    const w = xOf[hd.c1] + leaves[hd.c1].w - xOf[hd.c0];
    const y = hd.r0 * INS_H_HEAD, h = (hd.r1 - hd.r0 + 1) * INS_H_HEAD;
    cc.fillStyle = (hd.lines[0] === 'No' || hd.lines[0] === 'Nama' || hd.lines[0] === 'Musrif/fah'
      || (hd.r0 === 0 && hd.r1 === 3)) ? '#e8eef6' : '#f1f5f9';
    if (hd.c0 >= pokokRange[0] && hd.c1 <= pokokRange[1]) { cc.fillStyle = '#eef2f8'; }
    cc.fillRect(x, y, w, h);
    cc.strokeStyle = '#94a3b8';
    cc.lineWidth = 1;
    cc.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    cc.fillStyle = '#0f172a';
    cc.font = '600 9.5px Arial';
    cc.textAlign = 'center';
    cc.textBaseline = 'middle';
    const cy = y + h / 2;
    const lineH = INS_H_HEAD;
    const startY = cy - (hd.lines.length - 1) * lineH / 2;
    hd.lines.forEach((ln, i) => { cc.fillText(ln, x + w / 2, startY + i * lineH); });
  }

  /** gambar grid ke 1 konteks. batas = jumlah kolom yang digambar
   *  (nC = semua kolom untuk kanvas utama; freezeN = hanya kolom beku untuk overlay) */
  function gambarKe(cc, lebar, batas) {
    const dpr = window.devicePixelRatio || 1;
    const nTampil = Math.max(data.length, sel.r + 1, selAkhir ? selAkhir.r + 1 : 0, 1);
    const H = headH + nTampil * INS_H_ROW + 2;
    const wPx = Math.round(lebar * dpr), hPx = Math.round(H * dpr);
    if (cc.canvas.width !== wPx || cc.canvas.height !== hPx) {
      cc.canvas.width = wPx;
      cc.canvas.height = hPx;
    }
    cc.canvas.style.width = lebar + 'px';
    cc.canvas.style.height = H + 'px';
    cc.setTransform(dpr, 0, 0, dpr, 0, 0);
    cc.fillStyle = '#ffffff';
    cc.fillRect(0, 0, lebar, H);

    head.forEach(hd => {
      if (hd.c1 >= batas) { return; }
      gambarSelHeader(cc, hd, xOf[hd.c0]);
    });

    for (let i = 0; i <= batas && i <= nC; i++) {
      const x = i < nC ? xOf[i] : totalW;
      cc.strokeStyle = '#cbd5e1';
      cc.lineWidth = 1;
      cc.beginPath();
      cc.moveTo(x + 0.5, headH);
      cc.lineTo(x + 0.5, H);
      cc.stroke();
    }

    cc.font = '11.5px Arial';
    cc.textBaseline = 'middle';
    for (let r = 0; r < nTampil; r++) {
      const y = headH + r * INS_H_ROW;
      if (r >= data.length) { cc.fillStyle = '#fcfcfd'; cc.fillRect(0, y, lebar, INS_H_ROW); }
      const b = data[r];
      for (let c = 0; c < nC && c < batas; c++) {
        const leaf = leaves[c];
        const x = xOf[c], w = leaf.w;
        if (leaf.t === 'calc') { cc.fillStyle = '#f8fafc'; cc.fillRect(x, y, w, INS_H_ROW); }
        else if (leaf.t === 'no') { cc.fillStyle = '#f8fafc'; cc.fillRect(x, y, w, INS_H_ROW); }
        const teks = r < data.length ? insSelTeks(leaf, b, r) : (leaf.t === 'no' ? String(r + 1) : '');
        if (!teks) { continue; }
        if (leaf.t === 'text') {
          cc.fillStyle = teks === '-' ? '#94a3b8' : '#0f172a';
          cc.textAlign = 'left';
          insPotong(cc, teks, x + 6, y + INS_H_ROW / 2, w - 10);
        } else if (leaf.t === 'no') {
          cc.fillStyle = '#64748b';
          cc.textAlign = 'center';
          cc.fillText(teks, x + w / 2, y + INS_H_ROW / 2);
        } else {
          cc.fillStyle = teks === '-' ? '#94a3b8' : (leaf.t === 'calc' ? '#334155' : '#0f172a');
          cc.textAlign = 'right';
          cc.fillText(teks, x + w - 6, y + INS_H_ROW / 2);
        }
      }
      cc.strokeStyle = '#e2e8f0';
      cc.lineWidth = 1;
      cc.beginPath();
      cc.moveTo(0, y + 0.5);
      cc.lineTo(lebar, y + 0.5);
      cc.stroke();
    }

    cc.strokeStyle = '#94a3b8';
    cc.lineWidth = 1;
    cc.strokeRect(0.5, 0.5, lebar - 1, H - 1);
    cc.beginPath();
    cc.moveTo(0, headH + 0.5);
    cc.lineTo(lebar, headH + 0.5);
    cc.stroke();

    /* seleksi: rentang (biru muda + garis) & sel aktif (border tegas). Digambar di
       kanvas utama & overlay beku — bagian di luar lebar kanvas dipotong ([0,lebar]) */
    const R = rentang();
    if (R) {
      const y0 = headH + R.r0 * INS_H_ROW, y1 = headH + (R.r1 + 1) * INS_H_ROW;
      const xA = xOf[R.c0], xB = xOf[R.c1] + leaves[R.c1].w;
      const fx0 = Math.max(0, Math.min(xA, lebar)), fx1 = Math.max(0, Math.min(xB, lebar));
      const tunggal = (R.r0 === R.r1 && R.c0 === R.c1);
      if (fx1 > fx0 + 2 && y1 > y0 + 2) {
        if (!tunggal) {
          cc.fillStyle = 'rgba(37,99,235,0.10)';
          cc.fillRect(fx0, y0, fx1 - fx0, y1 - y0);
          cc.strokeStyle = '#2563eb';
          cc.lineWidth = 2;
          cc.strokeRect(fx0 + 1, y0 + 1, fx1 - fx0 - 2, y1 - y0 - 2);
        }
        if (sel.c < batas && sel.r >= 0 && sel.r < nTampil) {
          const xs = xOf[sel.c], ys = headH + sel.r * INS_H_ROW;
          if (xs >= 0 && xs + leaves[sel.c].w <= lebar) {
            if (tunggal) {
              cc.fillStyle = 'rgba(37,99,235,0.12)';
              cc.fillRect(xs, ys, leaves[sel.c].w, INS_H_ROW);
            }
            cc.strokeStyle = '#2563eb';
            cc.lineWidth = 2;
            cc.strokeRect(xs + 1, ys + 1, leaves[sel.c].w - 2, INS_H_ROW - 2);
          }
        }
      }
    }

    /* batas kanan kolom beku (hanya overlay): garis tegas + bayangan halus */
    if (batas < nC) {
      const g = cc.createLinearGradient(lebar - 7, 0, lebar, 0);
      g.addColorStop(0, 'rgba(15,23,42,0)');
      g.addColorStop(1, 'rgba(15,23,42,0.13)');
      cc.fillStyle = g;
      cc.fillRect(lebar - 7, 0, 7, H);
      cc.fillStyle = '#94a3b8';
      cc.fillRect(lebar - 1.5, 0, 1.5, H);
    }
  }

  function gambarBeku() {
    if (freezeN > 0) { gambarKe(ctxB, freezeW, freezeN); }
  }

  /* strip HEADER menempel di tepi atas viewport (sticky top+left, tinggi 0 agar
     tidak mendorong kanvas utama). Karena sticky left:0, kanvas selalu menempel
     di x=0 layar → koordinat X kanvas = posisi layar: sel beku tetap di xOf-nya,
     sel kolom biasa digeser kiri sebesar scrollLeft. Digambar ulang tiap gulir. */
  let sKepala = -1;
  function gambarKepala() {
    const s = wrap.scrollLeft || 0;
    sKepala = s;
    const dpr = window.devicePixelRatio || 1;
    const wPx = Math.round(totalW * dpr), hPx = Math.round(headH * dpr);
    if (ctxK.canvas.width !== wPx || ctxK.canvas.height !== hPx) {
      ctxK.canvas.width = wPx;
      ctxK.canvas.height = hPx;
    }
    ctxK.canvas.style.width = totalW + 'px';
    ctxK.canvas.style.height = headH + 'px';
    ctxK.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctxK.fillStyle = '#ffffff';
    ctxK.fillRect(0, 0, totalW, headH);
    /* sel kolom biasa dulu (menggeser kiri mengikuti scrollLeft), lalu sel
       beku di atasnya — bagian yang tumpang tindih tertutup strip beku */
    head.forEach(hd => { if (hd.c1 < nC && hd.c0 >= freezeN) { gambarSelHeader(ctxK, hd, xOf[hd.c0] - s); } });
    for (let i = freezeN + 1; i <= nC; i++) {
      const x = (i < nC ? xOf[i] : totalW) - s;
      ctxK.strokeStyle = '#cbd5e1';
      ctxK.lineWidth = 1;
      ctxK.beginPath();
      ctxK.moveTo(x + 0.5, 0);
      ctxK.lineTo(x + 0.5, headH);
      ctxK.stroke();
    }
    head.forEach(hd => { if (hd.c1 < nC && hd.c0 < freezeN) { gambarSelHeader(ctxK, hd, xOf[hd.c0]); } });
    for (let i = 0; i < freezeN; i++) {
      ctxK.strokeStyle = '#cbd5e1';
      ctxK.lineWidth = 1;
      ctxK.beginPath();
      ctxK.moveTo(xOf[i] + 0.5, 0);
      ctxK.lineTo(xOf[i] + 0.5, headH);
      ctxK.stroke();
    }
    /* batas kanan strip beku di kepala: garis tegas + bayangan halus (seperti overlay beku) */
    if (freezeN > 0 && freezeN < nC) {
      const g = ctxK.createLinearGradient(freezeW - 7, 0, freezeW, 0);
      g.addColorStop(0, 'rgba(15,23,42,0)');
      g.addColorStop(1, 'rgba(15,23,42,0.13)');
      ctxK.fillStyle = g;
      ctxK.fillRect(freezeW - 7, 0, 7, headH);
      ctxK.fillStyle = '#94a3b8';
      ctxK.fillRect(freezeW - 1.5, 0, 1.5, headH);
    }
    /* garis atas, kiri (tepi strip saat gulir) & kanan konten; garis pemisah
       header–baris TIDAK digambar di sini (di luar tinggi kanvas) — kanvas
       utama sudah menggambar di y=headH */
    ctxK.strokeStyle = '#94a3b8';
    ctxK.lineWidth = 1;
    ctxK.beginPath();
    ctxK.moveTo(0, 0.5);
    ctxK.lineTo(totalW, 0.5);
    ctxK.stroke();
    ctxK.beginPath();
    ctxK.moveTo(0, 0);
    ctxK.lineTo(0, headH);
    ctxK.stroke();
    const xKanan = totalW - s - 0.5;
    if (xKanan > 0) {
      ctxK.beginPath();
      ctxK.moveTo(xKanan, 0);
      ctxK.lineTo(xKanan, headH);
      ctxK.stroke();
    }
  }

  function gambar() {
    geserBeku();
    gambarKe(ctx, totalW, nC);
    gambarBeku();
    gambarKepala();
  }

  /* konversi koordinat isi kanvas -> kolom, dengan memperhitungkan strip beku:
     klik pada layar x di [scrollLeft, scrollLeft+freezeW] menunjuk kolom beku di x-scrollLeft */
  function kolomDariX(cx) {
    const s = wrap.scrollLeft || 0;
    const px = (freezeW > 0 && cx >= s && cx < s + freezeW) ? (cx - s) : cx;
    let c = 0;
    while (c < nC - 1 && px >= xOf[c + 1]) { c++; }
    return c;
  }

  /* strip beku digeser sebesar scrollLeft agar selalu berada di x=0 layar */
  let sBeku = -1;
  function geserBeku() {
    const s = (freezeN > 0 ? (wrap.scrollLeft || 0) : 0);
    if (s === sBeku) { return; }
    sBeku = s;
    beku.style.left = s + 'px';
  }

  dengar('scroll', function () {
    const s = wrap.scrollLeft || 0;
    if (s !== sKepala) { gambarKepala(); }
    /* baris yang sedang diedit jangan tersembunyi di balik strip header beku */
    if (editing && wrap.scrollTop > editR * INS_H_ROW) { wrap.scrollTop = editR * INS_H_ROW; }
    if (freezeN <= 0) { return; }
    if (s === sBeku) { return; }          // gulir vertikal saja — strip tidak berubah
    geserBeku();
    gambarBeku();
    if (editing && sel.c >= freezeN) {
      /* sel yang sedang diedit jangan sampai tergeser ke bawah strip beku */
      const x = xOf[sel.c];
      if (x < (wrap.scrollLeft || 0) + freezeW) { wrap.scrollLeft = Math.max(0, x - freezeW); return; }
    }
    if (editing) { posEdit(); }
  }, { passive: true });

  function posEdit() {
    const s = (freezeN > 0 && sel.c < freezeN) ? (wrap.scrollLeft || 0) : 0;
    inp.style.left = (xOf[sel.c] + s) + 'px';
    inp.style.top = (headH + sel.r * INS_H_ROW) + 'px';
    inp.style.width = leaves[sel.c].w + 'px';
    inp.style.height = INS_H_ROW + 'px';
  }
  function mulaiEdit(preset) {
    if (editing) { return; }
    if (sel.r < 0 || sel.c < 0) { return; }
    const leaf = leaves[sel.c];
    if (leaf.t === 'no' || leaf.t === 'calc') { return; }
    if (sel.r >= data.length) { pastikan(sel.r); gambar(); }
    const b = data[sel.r];
    editing = true;
    editR = sel.r;
    editC = sel.c;
    posEdit();
    if (preset !== undefined) { inp.value = preset; }
    else if (leaf.id === 'nama') { inp.value = String(b.nama || ((b.c && b.c.nama) || '')); }
    else { inp.value = (b.c && b.c[leaf.id] !== undefined && b.c[leaf.id] !== null) ? String(b.c[leaf.id]) : ''; }
    inp.classList.add('on');
    inp.focus();
    if (preset === undefined) { inp.select(); }
    inp.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    /* pastikan baris diedit tidak tergeser ke bawah strip header beku */
    if (wrap.scrollTop > sel.r * INS_H_ROW) {
      wrap.scrollTop = sel.r * INS_H_ROW;
      posEdit();
    }
  }
  function tutupEdit(simpan, refokus) {
    if (!editing) { return; }
    editing = false;
    inp.classList.remove('on');
    if (simpan && editR >= 0 && editR < data.length) {
      const leaf = leaves[editC];
      const b = data[editR];
      if (!b.c) { b.c = {}; }
      const v = insParse(inp.value, leaf.t);
      if (v === null || v === '') { delete b.c[leaf.id]; }
      else { b.c[leaf.id] = v; }
      if (leaf.t === 'text' && leaf.id === 'nama') { b.nama = String(v || ''); }
      tandai();
    }
    editR = -1; editC = -1;
    if (refokus !== false) { wrap.focus(); }
    gambar();
  }
  /** rentang sel aktif (normalisasi anchor ↔ ujung) — null bila belum ada pilihan */
  function rentang() {
    if (sel.r < 0 || sel.c < 0) { return null; }
    if (!selAkhir) { return { r0: sel.r, c0: sel.c, r1: sel.r, c1: sel.c }; }
    return {
      r0: Math.min(sel.r, selAkhir.r), r1: Math.max(sel.r, selAkhir.r),
      c0: Math.min(sel.c, selAkhir.c), c1: Math.max(sel.c, selAkhir.c)
    };
  }
  /** gulir agar sel (r,c) terlihat: di bawah strip header beku & setelah kolom beku */
  function tampilkan(r, c) {
    const y = headH + r * INS_H_ROW;
    const top = wrap.scrollTop, h = wrap.clientHeight;
    /* baris harus berada DI BAWAH strip header beku — jangan sampai tersembunyi */
    if (y < top + headH) { wrap.scrollTop = Math.max(0, y - headH); }
    else if (y + INS_H_ROW > top + h) { wrap.scrollTop = y + INS_H_ROW - h; }
    /* kolom beku selalu terlihat di strip kiri — jangan digeser */
    if (c >= freezeN) {
      const x = xOf[c];
      const kiri = wrap.scrollLeft + freezeW;   // area terlihat utk kolom biasa mulai setelah strip beku
      if (x < kiri) { wrap.scrollLeft = Math.max(0, x - freezeW); }
      else if (x + leaves[c].w > wrap.scrollLeft + wrap.clientWidth) { wrap.scrollLeft = x + leaves[c].w - wrap.clientWidth; }
    }
  }
  function pilih(r, c) {
    sel = { r: Math.max(0, Math.min(r, maxR())), c: Math.max(0, Math.min(c, nC - 1)) };
    selAkhir = null;
    gambar();
    tampilkan(sel.r, sel.c);
  }
  /** perluas rentang dari sel (anchor) ke (r,c) — dipakai Shift+klik & Shift+panah */
  function pilihRentang(r, c) {
    selAkhir = { r: Math.max(0, Math.min(r, maxR())), c: Math.max(0, Math.min(c, nC - 1)) };
    gambar();
  }

  dengar('mousedown', e => {
    if (e.target === inp) { return; }            // biarkan kursor dipindah di dalam input yang sedang terbuka
    if (e.button) { return; }                    // hanya tombol utama — tengah/kanan tak menandai sel
    if (editing) { tutupEdit(true, false); }     // simpan dulu ke sel ASAL sebelum pindah seleksi
    const rect = cv.getBoundingClientRect();
    /* clientX/Y satuan visual (ikut zoom halaman) —ubah dulu ke satuan internal kanvas */
    const z = cssZoom();
    const mx = (e.clientX - rect.left) / z, my = (e.clientY - rect.top) / z;
    /* strip header menempel di layar: area terlihatnya selalu y konten [scrollTop, scrollTop+headH) */
    const sT = wrap.scrollTop || 0;
    if (my >= sT && my < sT + headH) {
      pilih(sel.r >= 0 ? sel.r : 0, kolomDariX(mx));
      wrap.focus();
      return;
    }
    const r = Math.floor((my - headH) / INS_H_ROW);
    const c = kolomDariX(mx);
    if (e.shiftKey && sel.r >= 0) { pilihRentang(r, c); }   // Shift+klik: perluas dari anchor
    else { pilih(r, c); }
    seret = true;
    wrap.focus();
  });
  /* seret-klik: rentang diperluas mengikuti kursor (dibatasi baris data) */
  dengar('mousemove', e => {
    if (!seret || editing || sel.r < 0) { return; }
    const rect = cv.getBoundingClientRect();
    const z = cssZoom();
    const mx = (e.clientX - rect.left) / z, my = (e.clientY - rect.top) / z;
    if (my < (wrap.scrollTop || 0) + headH) { return; }        // di area header — tahan dulu
    let r = Math.floor((my - headH) / INS_H_ROW);
    r = Math.max(0, Math.min(r, Math.max(data.length - 1, 0)));
    const c = kolomDariX(mx);
    const end = selAkhir || sel;
    if (end.r === r && end.c === c) { return; }
    selAkhir = { r, c };
    gambar();
  });
  dengar('mouseup', () => { seret = false; });
  dengar('mouseleave', () => { seret = false; });
  dengar('dblclick', e => { if (e.target === inp) { return; } mulaiEdit(); });
  dengar('keydown', e => {
    if (e.target === inp) { return; }
    /* salin rentang (Ctrl/Cmd+C) — TSV siap ditempel ke Excel */
    if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); salinRentang(); return; }
    /* Shift + panah/Home/End/PgUp/PgDn = perluas rentang dari sel awal (anchor) */
    if (e.shiftKey && ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'PageDown', 'PageUp'].indexOf(e.key) >= 0) {
      e.preventDefault();
      if (sel.r < 0) { pilih(0, 0); return; }
      const end = selAkhir || sel;
      let r = end.r, c = end.c;
      if (e.key === 'ArrowDown') { r++; }
      else if (e.key === 'ArrowUp') { r--; }
      else if (e.key === 'ArrowRight') { c++; }
      else if (e.key === 'ArrowLeft') { c--; }
      else if (e.key === 'Home') { c = 0; }
      else if (e.key === 'End') { c = nC - 1; }
      else if (e.key === 'PageDown') { r += 10; }
      else { r -= 10; }
      pilihRentang(r, c);
      tampilkan(selAkhir.r, selAkhir.c);
      return;
    }
    if (e.key === 'Escape' && selAkhir) { e.preventDefault(); selAkhir = null; gambar(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); pilih(sel.r + 1, sel.c); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); pilih(sel.r - 1, sel.c); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); pilih(sel.r, sel.c + 1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); pilih(sel.r, sel.c - 1); return; }
    if (e.key === 'Home') { e.preventDefault(); pilih(sel.r, 0); return; }
    if (e.key === 'End') { e.preventDefault(); pilih(sel.r, nC - 1); return; }
    if (e.key === 'PageDown') { e.preventDefault(); pilih(sel.r + 10, sel.c); return; }
    if (e.key === 'PageUp') { e.preventDefault(); pilih(sel.r - 10, sel.c); return; }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); if (sel.r >= 0) { mulaiEdit(); } return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (sel.r < 0) { pilih(0, 0); return; }
      const nc = sel.c + (e.shiftKey ? -1 : 1);
      if (nc >= nC) { pilih(sel.r + 1, 0); }
      else if (nc < 0) { pilih(Math.max(0, sel.r - 1), nC - 1); }
      else { pilih(sel.r, nc); }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const R = rentang();
      if (!R || R.r0 >= data.length) { return; }
      let ada = false;
      for (let r = R.r0; r <= R.r1 && r < data.length; r++) {
        const b = data[r];
        for (let c = R.c0; c <= R.c1; c++) {
          const leaf = leaves[c];
          if (leaf.t === 'no' || leaf.t === 'calc') { continue; }
          if (b.c && b.c[leaf.id] !== undefined) { delete b.c[leaf.id]; ada = true; }
          if (leaf.id === 'nama' && b.nama) { b.nama = ''; ada = true; }
        }
      }
      if (ada) { tandai(); gambar(); }
      return;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (sel.r < 0) { pilih(0, 0); }
      e.preventDefault();
      selAkhir = null;               // mengetik = fokus 1 sel — rentang runtuh dulu
      mulaiEdit(e.key);
    }
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); tutupEdit(true); pilih(sel.r + 1, sel.c); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      tutupEdit(true);
      const nc = sel.c + (e.shiftKey ? -1 : 1);
      if (nc >= nC) { pilih(sel.r + 1, 0); }
      else if (nc < 0) { pilih(Math.max(0, sel.r - 1), nC - 1); }
      else { pilih(sel.r, nc); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); tutupEdit(false); return; }
  });
  inp.addEventListener('blur', () => { tutupEdit(true, false); });

  /* ---- salin & tempel rentang (Ctrl+C / Ctrl+V, TSV siap Excel) ---- */
  /** teks sel utk disalin: angka mentah (1000, bukan 1.000) agar Excel anggap bilangan */
  function teksSalin(leaf, b, r) {
    if (leaf.t === 'no') { return String(r + 1); }
    if (leaf.t === 'calc') { const n = b ? insHitung(b, leaf.id) : 0; return n ? String(Math.round(n * 100) / 100) : ''; }
    if (leaf.t === 'num') { const n = b ? insNum(b, leaf.id) : 0; return n ? String(n) : ''; }
    if (leaf.id === 'nama' && b && String(b.nama || '') !== '') { return String(b.nama); }
    const v = (b && b.c) ? b.c[leaf.id] : undefined;
    return (v !== undefined && v !== null) ? String(v) : '';
  }
  async function salinRentang() {
    const R = rentang();
    if (!R) { toast('Tidak ada sel yang ditandai — klik atau seret dulu', 'error'); return false; }
    const barisT = [];
    for (let r = R.r0; r <= R.r1; r++) {
      const cells = [];
      for (let c = R.c0; c <= R.c1; c++) {
        cells.push(teksSalin(leaves[c], r < data.length ? data[r] : null, r).replace(/[\t\r\n]+/g, ' '));
      }
      barisT.push(cells.join('\t'));
    }
    const tsv = barisT.join('\n');
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(tsv); ok = true; }
    } catch (err) { ok = false; }
    if (!ok) {
      /* cadangan browser lama / izin clipboard ditolak */
      const ta = document.createElement('textarea');
      ta.value = tsv;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (err2) { ok = false; }
      document.body.removeChild(ta);
    }
    const n = (R.r1 - R.r0 + 1) * (R.c1 - R.c0 + 1);
    toast(ok ? n + ' sel disalin — tempel dgn Ctrl+V (Excel dsb.)' : 'Gagal menyalin ke papan klip', ok ? '' : 'error');
    return ok;
  }
  /** tempel TSV (baris \n, kolom \t) mulai dari sel aktif — kolom no/calc dilompati
   *  (hasil hitung), baris bertambah bila melebihi data */
  function tempelTsv(teks) {
    if (!teks) { return 0; }
    if (sel.r < 0) { pilih(0, 0); }
    const R = rentang();
    if (!R) { return 0; }
    const bts = String(teks).replace(/\r\n?/g, '\n').split('\n');
    while (bts.length && bts[bts.length - 1] === '') { bts.pop(); }
    if (!bts.length) { return 0; }
    let n = 0, kolomMaks = 0;
    bts.forEach((line, i) => {
      const r = R.r0 + i;
      const cells = line.split('\t');
      kolomMaks = Math.max(kolomMaks, cells.length);
      cells.forEach((val, j) => {
        const c = R.c0 + j;
        if (c >= nC || r < 0) { return; }
        const leaf = leaves[c];
        if (leaf.t === 'no' || leaf.t === 'calc') { return; }
        pastikan(r);
        const b = data[r];
        if (!b.c) { b.c = {}; }
        const v = insParse(val, leaf.t);
        if (v === null || v === '') { if (b.c[leaf.id] !== undefined) { delete b.c[leaf.id]; } }
        else { b.c[leaf.id] = v; }
        if (leaf.id === 'nama') { b.nama = (v === null || v === '') ? '' : String(v); }
        n++;
      });
    });
    if (n) {
      selAkhir = {
        r: Math.min(R.r0 + bts.length - 1, Math.max(data.length - 1, 0)),
        c: Math.min(R.c0 + kolomMaks - 1, nC - 1)
      };
      tandai();
      gambar();
      tampilkan(selAkhir.r, selAkhir.c);
      toast(n + ' sel ditempel');
    }
    return n;
  }
  dengar('paste', e => {
    if (e.target === inp) { return; }             // biarkan input editor menempel normal
    const cd = e.clipboardData || window.clipboardData;
    const t = cd ? cd.getData('text/plain') : '';
    if (!t) { return; }
    e.preventDefault();
    tempelTsv(t);
  });

  gambar();

  const api = {
    data: () => data,
    redraw: gambar,
    sel: () => sel,
    rentang: rentang,
    pilih: (r, c) => { pilih(r, c); },
    perpanjang: (r, c) => { pilihRentang(r, c); },
    salin: salinRentang,
    tempel: tempelTsv,
    fokus: () => wrap.focus(),
    tambahBaris() {
      data.push({ nama: '', c: {} });
      sel = { r: data.length - 1, c: 1 };
      tandai();
      gambar();
      pilih(data.length - 1, 1);
      wrap.focus();
    },
    ganti(baris) {
      /* ganti seluruh baris (dipakai import Excel) — menandai kotor lalu render ulang */
      data = Array.isArray(baris) ? baris : [];
      sel = { r: data.length ? 0 : -1, c: 1 };
      selAkhir = null;
      tandai();
      gambar();
      if (data.length) { pilih(0, 1); }
      wrap.focus();
    },
    hapusBaris() {
      if (sel.r < 0 || sel.r >= data.length) { return false; }
      data.splice(sel.r, 1);
      sel = { r: Math.min(sel.r, Math.max(data.length - 1, 0)), c: sel.c };
      selAkhir = null;
      tandai();
      gambar();
      return true;
    },
    isiDariGuru(guru) {
      /* isi baris BARU dari Data Guru: pokok → Pokok SMP, tunjangan → Jabatan 1 Jumlah,
         rincian → kolom tetap / slot i1–i4, potongan → Potongan Jumlah.
         Baris yang namanya sudah ada dibiarkan (tidak ditimpa). */
      let n = 0;
      const lewat = [];
      (guru || []).forEach(g => {
        if (!g || !g.aktif) { return; }
        const nm = String(g.nama || '').trim();
        if (!nm) { return; }
        if (data.some(b => String(b.nama || '').trim() === nm)) { return; }
        const row = guruKeBaris(g);
        const c = row.c;
        delete c.nowa; delete c.kelompok; delete c.aktif;
        if (row.sisa.length) { lewat.push(nm + ' (' + row.sisa.length + ')'); }
        data.push({ id: row.id, nama: nm, c });
        n++;
      });
      if (n) { tandai(); gambar(); }
      return { n, lewat };
    }
  };
  wrap.__grid = api;   // akses instan dari elemen wrap (mis. tes & pemakaian luar)
  return api;
}

/** Cetak grid spreadsheet (rekap insentif / data guru) — F4 landscape margin 0,3 cm */
async function cetakGrid(leaves, head, baris, judul, info, toastTeks) {
  baris = Array.isArray(baris) ? baris : [];
  if (!baris.length) { return toast('Tidak ada baris untuk dicetak', 'error'); }
  const set = (typeof GJ !== 'undefined' && GJ && GJ.profil) || {};
  const totalW = leaves.reduce((a, l) => a + l.w, 0);
  const cols = leaves.map(l => `<col style="width:${(l.w / totalW * 100).toFixed(3)}%">`).join('');
  const maxR = head.reduce((m, h) => Math.max(m, h.r1), -1) + 1;
  const headRows = [];
  for (let r = 0; r < maxR; r++) {
    const ths = head.filter(h => h.r0 === r).map(h =>
      `<th colspan="${h.c1 - h.c0 + 1}" rowspan="${h.r1 - h.r0 + 1}">${h.lines.map(esc).join('<br>')}</th>`).join('');
    headRows.push(`<tr>${ths}</tr>`);
  }
  const rows = baris.map((b, i) => {
    const tds = leaves.map(l => {
      const teks = insSelTeks(l, b, i);
      const cls = l.t === 'no' ? 'mid' : (l.t === 'text' ? 'txt' : 'num');
      const muted = teks === '-' ? ' class="muted"' : '';
      return `<td class="${cls}"${muted}>${esc(teks)}</td>`;
    }).join('');
    return `<tr>${tds}</tr>`;
  }).join('');
  const w = window.open('', '_blank');
  if (!w) { return toast('Jendela cetak diblokir browser — izinkan pop-up lalu coba lagi', 'error'); }
  const doc = w.document;
  doc.open();
  doc.write(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>${esc(judul)}</title>
<style>
@page { size: 330mm 215mm; margin: 0.3cm; }
html, body { margin:0; padding:0; background:#fff; }
body { font-family: Arial, Helvetica, sans-serif; font-size:6.5pt; color:#0f172a; }
.print-head { text-align:center; margin-bottom:4px; }
.print-head h2 { margin:0; font-size:12pt; }
.print-head p { margin:1px 0; font-size:7.5pt; }
table { width:100%; border-collapse:collapse; table-layout:fixed; }
th, td { border:0.5pt solid #64748b; padding:1.5px 2px; font-size:6pt; vertical-align:middle; }
thead th { background:#eef2f7 !important; font-weight:700; text-align:center; }
td.num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
td.mid { text-align:center; }
td.txt { text-align:left; white-space:normal; word-break:break-word; }
.muted { color:#94a3b8; }
tbody tr:nth-child(even) td { background:#fafafa; }
</style></head><body>
<div class="print-head">
  <h2>${esc(set.nama_pesantren || '')}</h2>
  <p>${esc(set.alamat || '')}</p>
  <p><strong>${esc(judul)}</strong> · ${info}</p>
</div>
<table>
<colgroup>${cols}</colgroup>
<thead>${headRows.join('')}</thead>
<tbody>${rows}</tbody>
</table>
</body></html>`);
  doc.close();
  w.focus();
  setTimeout(() => { try { w.print(); } catch (e) {} }, 400);
  toast(toastTeks);
}

async function cetakRekapInsentif(periode, baris) {
  return cetakGrid(INS_LEAVES, INS_HEAD, baris,
    'REKAP INSENTIF — ' + periodeLabel(periode).toUpperCase(),
    (Array.isArray(baris) ? baris.length : 0) + ' baris · Dicetak ' + tglLabel(today()),
    'Membuka cetak rekap insentif ' + periodeLabel(periode) + ' — F4 landscape, margin 0,3 cm');
}

async function insInitTab(f) {
  const inpPer = document.getElementById('gj-ins-periode');
  const host = document.getElementById('gj-ins-host');
  const statusEl = document.getElementById('gj-ins-status');
  if (!inpPer || !host) { return; }
  let periode = f.insPeriode || (GJ.insList[0] || {}).periode || thisMonth();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periode)) { periode = thisMonth(); }
  inpPer.value = periode;
  STATE.gaji = Object.assign({}, STATE.gaji, { insPeriode: periode });
  let gridId = null;
  let kotor = false;
  let grid = null;

  const setStatus = (teks) => { if (statusEl) { statusEl.textContent = teks; } };
  const tandaiKotor = () => {
    kotor = true;
    GJ_KOTOR = true;
    const hint = host.querySelector('.ins-kosong');
    if (hint) { hint.remove(); }
    setStatus('● Belum disimpan');
  };

  async function muat(p) {
    setStatus('Memuat…');
    try {
      const d = await API.get('/api/insentif?periode=' + encodeURIComponent(p));
      if (STATE.page !== 'gaji' || STATE.gaji.tab !== 'rekap' || periode !== p) { return; }
      gridId = (d.grid && d.grid.id) || null;
      let baris = (d.grid && Array.isArray(d.grid.baris)) ? d.grid.baris : [];
      let salinanDari = null;
      kotor = false;
      GJ_KOTOR = false;
      if (!baris.length) {
        /* periode kosong → bawa baris periode sebelumnya sebagai draf (belum disimpan) */
        const prev = (GJ.insList || []).find(x => x.periode < p && (x.jumlah || 0) > 0);
        if (prev) {
          try {
            const dp = await API.get('/api/insentif?periode=' + encodeURIComponent(prev.periode));
            if (STATE.page !== 'gaji' || STATE.gaji.tab !== 'rekap' || periode !== p) { return; }
            const barisPrev = (dp.grid && Array.isArray(dp.grid.baris)) ? dp.grid.baris : [];
            if (barisPrev.length) {
              baris = barisPrev.map(b => ({ id: String(b.id || ''), nama: String(b.nama || ''), c: Object.assign({}, b.c || {}) }));
              salinanDari = prev.periode;
              kotor = true;
              GJ_KOTOR = true;
            }
          } catch (e) { /* periode sebelumnya gagal dimuat → biarkan kosong */ }
        }
      }
      host.innerHTML = '';
      grid = insBukaGrid(host, baris, tandaiKotor);
      if (salinanDari) {
        setStatus('Draf salinan dari ' + periodeLabel(salinanDari) + ' — belum disimpan');
      } else {
        setStatus(gridId ? 'Tersimpan' : 'Belum ada — belum disimpan');
      }
      if (!baris.length) {
        const hint = document.createElement('div');
        hint.className = 'ins-kosong';
        hint.textContent = 'Belum ada baris — klik "📥 Import Excel", "👥 Isi dari Guru" atau "＋ Baris"';
        host.appendChild(hint);
      }
    } catch (e) { toast(e.message, 'error'); setStatus('Gagal memuat'); }
  }

  inpPer.addEventListener('change', async () => {
    const p = inpPer.value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(p)) { return toast('Periode tidak valid', 'error'); }
    if (kotor && !confirm('Perubahan belum disimpan — pindah periode dan buang perubahan?')) {
      inpPer.value = periode;
      return;
    }
    periode = p;
    STATE.gaji = Object.assign({}, STATE.gaji, { insPeriode: p });
    await muat(p);
  });

  const btnTambah = document.getElementById('gj-ins-tambah');
  if (btnTambah) {
    btnTambah.onclick = () => {
      if (!grid) { return; }
      grid.tambahBaris();
    };
  }
  const btnGuru = document.getElementById('gj-ins-guru');
  if (btnGuru) {
    btnGuru.onclick = () => {
      if (!grid) { return; }
      const r = grid.isiDariGuru(GJ.guru || []);
      if (r.n) { toast(r.n + ' baris ditambahkan dari data guru (pokok, tunjangan, insentif, potongan terisi)'); }
      else { toast('Semua guru aktif sudah ada di baris', 'error'); }
      if (r.lewat && r.lewat.length) {
        toast('Rincian melebihi slot (i1–i4): ' + r.lewat.join(', '), 'error');
      }
    };
  }
  const btnImport = document.getElementById('gj-ins-import');
  if (btnImport) {
    btnImport.onclick = () => {
      if (!grid) { return; }
      importRekap(grid, periode);
    };
  }
  const btnHapusBaris = document.getElementById('gj-ins-hapus-baris');
  if (btnHapusBaris) {
    btnHapusBaris.onclick = () => {
      if (!grid) { return; }
      if (!grid.hapusBaris()) { return toast('Pilih baris yang akan dihapus dulu (klik sel pada baris tersebut)', 'error'); }
    };
  }
  const btnSimpan = document.getElementById('gj-ins-simpan');
  if (btnSimpan) {
    btnSimpan.onclick = async () => {
      if (!grid) { return; }
      const baris = grid.data().map(b => ({ id: String(b.id || ''), nama: String(b.nama || '').trim(), c: b.c || {} }))
        .filter(b => b.nama || Object.keys(b.c).length);
      const rekapKosong = !(GJ.insList || []).length;
      btnSimpan.disabled = true;
      try {
        const r = await API.post('/api/insentif', { periode, baris });
        GJ_KOTOR = false;
        toast(r.pesan || 'Rekap insentif disimpan');
        await pageGaji();
        tawarLangkahBerikut('rekap', rekapKosong);
      } catch (e) { toast(e.message, 'error'); }
      finally { if (btnSimpan.isConnected) { btnSimpan.disabled = false; } }
    };
  }
  const btnCetak = document.getElementById('gj-ins-cetak');
  if (btnCetak) {
    btnCetak.onclick = () => {
      if (!grid) { return; }
      cetakRekapInsentif(periode, grid.data());
    };
  }
  const btnHapus = document.getElementById('gj-ins-hapus');
  if (btnHapus) {
    btnHapus.onclick = async () => {
      if (!gridId) { return toast('Periode ini belum tersimpan', 'error'); }
      if (!confirm('Hapus seluruh rekap insentif ' + periodeLabel(periode) + '?')) { return; }
      btnHapus.disabled = true;
      try {
        await API.del('/api/insentif?id=' + encodeURIComponent(gridId));
        toast('Rekap insentif dihapus');
        GJ.insList = (GJ.insList || []).filter(x => x.id !== gridId);
        const tabN = document.querySelector('[data-gj-tab="rekap"] .tab-n');
        if (tabN) { tabN.textContent = '(' + GJ.insList.length + ')'; }
        const tabRekap = document.querySelector('[data-gj-tab="rekap"] .tab-step');
        if (tabRekap && !GJ.insList.length) { tabRekap.classList.remove('ok'); tabRekap.textContent = '1'; }
        gridId = null;
        await muat(periode);
      } catch (e) { toast(e.message, 'error'); }
      finally { if (btnHapus.isConnected) { btnHapus.disabled = false; } }
    };
  }

  await muat(periode);
  if (grid) { grid.fokus(); }
}

/* ---------- tab Data Guru & Karyawan — kanvas 48 kolom editable (upsert) ---------- */
function guruInitTab(f, tampil) {
  const host = document.getElementById('gj-guru-host');
  const statusEl = document.getElementById('gj-guru-status');
  if (!host) { return; }
  let grid = null;
  let kotor = false;

  const setStatus = (teks) => { if (statusEl) { statusEl.textContent = teks; } };
  const tandaiKotor = () => {
    kotor = true;
    GJ_KOTOR = true;
    const hint = host.querySelector('.ins-kosong');
    if (hint) { hint.remove(); }
    setStatus('● Belum disimpan');
  };

  const rows = (tampil || []).map(g => guruKeBaris(g));
  host.innerHTML = '';
  grid = insBukaGrid(host, rows, tandaiKotor, { leaves: GRU_LEAVES, head: GRU_HEAD, pokokRange: [5, 10] });
  kotor = false;
  GJ_KOTOR = false;
  setStatus('Tersimpan');
  if (!rows.length) {
    const hint = document.createElement('div');
    hint.className = 'ins-kosong';
    hint.textContent = (f.q || f.kelompok)
      ? 'Tidak ada guru pada filter ini'
      : 'Belum ada data guru — klik "➕ Tambah Guru" atau "📥 Import Excel"';
    host.appendChild(hint);
  }

  const btnTambahBaris = document.getElementById('gj-guru-tambah-baris');
  if (btnTambahBaris) { btnTambahBaris.onclick = () => { if (grid) { grid.tambahBaris(); } }; }

  const btnHapusBaris = document.getElementById('gj-guru-hapus-baris');
  if (btnHapusBaris) {
    btnHapusBaris.onclick = async () => {
      if (!grid) { return; }
      const s = grid.sel();
      const baris = grid.data();
      if (s.r < 0 || s.r >= baris.length) { return toast('Pilih baris yang akan dihapus dulu (klik sel pada baris tersebut)', 'error'); }
      const b = baris[s.r];
      if (b.id) {
        if (!confirm(`Hapus data "${b.nama || ''}"?${kotor ? '\n\n⚠ Perubahan kanvas yang belum disimpan ikut terbuang.' : ''}\n\nRiwayat slip gaji yang sudah dibayar tetap tersimpan.`)) { return; }
        try {
          await API.del('/api/guru?id=' + encodeURIComponent(b.id));
          GJ_KOTOR = false;
          toast('Data guru dihapus');
          await pageGaji();
        } catch (e) { toast(e.message, 'error'); }
        return;
      }
      grid.hapusBaris();
    };
  }

  const btnImport = document.getElementById('gj-guru-import');
  if (btnImport) { btnImport.onclick = () => { if (!gajiBolehPindah()) { return; } importGuru(); }; }

  const btnTambah = document.getElementById('gj-guru-tambah');
  if (btnTambah) { btnTambah.onclick = () => { if (!gajiBolehPindah()) { return; } modalGuru(null); }; }

  const btnCetak = document.getElementById('gj-guru-cetak');
  if (btnCetak) {
    btnCetak.onclick = () => {
      if (!grid) { return; }
      const info = grid.data().length + ' orang · Dicetak ' + tglLabel(today())
        + (f.q ? ' · hasil pencarian "' + f.q + '"' : '');
      cetakGrid(GRU_LEAVES, GRU_HEAD, grid.data(), 'DATA GURU & KARYAWAN', info,
        'Membuka cetak data guru — F4 landscape, margin 0,3 cm');
    };
  }

  const btnSimpan = document.getElementById('gj-guru-simpan');
  if (btnSimpan) {
    btnSimpan.onclick = async () => {
      if (!grid) { return; }
      const semua = grid.data();
      const baris = semua.map(b => ({
        id: String(b.id || ''),
        nama: String(b.nama || '').trim(),
        c: b.c || {},
        sisa: Array.isArray(b.sisa) ? b.sisa : []
      })).filter(b => b.nama);
      const tanpaNama = semua.filter(b => !String(b.nama || '').trim() && (b.id || Object.keys(b.c || {}).length)).length;
      if (!baris.length) { return toast('Belum ada baris dengan nama yang bisa disimpan', 'error'); }
      const guruKosong = !(GJ.guru || []).length;
      btnSimpan.disabled = true;
      try {
        const r = await API.post('/api/guru?act=baris', { baris });
        GJ_KOTOR = false;
        toast((r.pesan || 'Data guru disimpan') + (tanpaNama ? ' · ' + tanpaNama + ' baris tanpa nama dilewati' : ''));
        await pageGaji();
        tawarLangkahBerikut('guru', guruKosong);
      } catch (e) { toast(e.message, 'error'); }
      finally { if (btnSimpan.isConnected) { btnSimpan.disabled = false; } }
    };
  }
}

/* ---------- modal pilih guru → slip (pintasan dari daftar periode) ---------- */
async function pilihSlip(b) {
  let batch = null;
  try { batch = (await API.get('/api/gaji?id=' + encodeURIComponent(b.id))).batch; }
  catch (e) { return toast(e.message, 'error'); }
  const items = (batch.items || []).filter(Boolean);
  if (!items.length) { return toast('Tidak ada slip pada periode ini', 'error'); }
  openModal('🖨️ Slip Gaji — ' + periodeLabel(batch.periode), `
    <p class="hint" style="margin-bottom:10px">No. ${esc(batch.no_bkk || '-')} · ${esc([batch.akun, batch.sumber_dana].filter(Boolean).join(' ← '))} · <strong>${items.length} orang</strong> — klik tombol pada baris untuk membuka slip siap cetak / unduh JPG / kirim WhatsApp.</p>
    <div class="table-wrap"><table>
      <thead><tr><th class="num" style="width:44px">No</th><th>Nama</th><th>Jabatan</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
      <tbody>${items.map((it, i) => `
        <tr>
          <td class="num muted">${i + 1}</td>
          <td><strong>${esc(it.nama || '-')}</strong></td>
          <td class="muted">${esc(it.jabatan || '-')}</td>
          <td class="num">${fmt(Number(it.total) || 0)}</td>
          <td class="nowrap"><span class="badge ${it.ttd ? 'cash' : 'bank'}">✍️ ${it.ttd ? 'sudah' : 'belum'}</span>${it.wa ? ' <span class="badge cash">📱</span>' : ''}</td>
          <td class="nowrap"><button class="btn btn-sm" data-pslip="${i}">🖨️ Slip</button></td>
        </tr>`).join('')}</tbody>
    </table></div>`,
    `<button class="btn btn-primary" id="ps-cetak-semua">🖨️ Cetak Semua Slip</button>
     <button class="btn" onclick="closeModal()">Tutup</button>`, 780);
  $$('#modalBody [data-pslip]').forEach(el => {
    el.onclick = () => { const it = items[Number(el.dataset.pslip)]; if (it) { bukaSlip(batch, it); } };
  });
  $('#ps-cetak-semua').onclick = () => cetakSlipSemua(batch);
}

/** Buka PDF rincian gaji (1 baris per guru + pemisah kelompok) di tab baru */
function unduhPdfGaji(b) {
  const id = String((b && b.id) || '');
  if (!id) { return toast('Periode gaji tidak ditemukan', 'error'); }
  const w = window.open(apiUrl('/api/gaji?id=' + encodeURIComponent(id) + '&act=pdf'), '_blank');
  if (!w) { return toast('Jendela unduhan diblokir browser — izinkan pop-up lalu coba lagi', 'error'); }
  toast('Membuka PDF rincian gaji…');
}

/* ---------- import Excel / CSV guru & karyawan ---------- */
function headerGuru() {
  const customJenis = (GJ.jenis || []).map(j => j.nama);
  if (!customJenis.length) customJenis.push('Insentif Tahfidz');
  return ['No', 'Nama', 'Jabatan', 'Kelompok', 'No WA', 'Gaji Pokok', 'Volume Pokok', 'Tunjangan', 'Volume Tunjangan', ...customJenis, 'Potongan', 'Volume Potongan', 'Status'];
}
function unduhTemplateGuru() {
  downloadCsv('template-import-guru.csv', [
    headerGuru(),
    [1, 'Ust. Ahmad Fauzi', 'Guru Tahfidz', '081234567890', 3000000, 1, 300000, 1, 500000, 0, '', 'aktif']
  ]);
}
function importGuru() {
  let parsed = [];
  openModal('📥 Import Data Guru & Karyawan dari Excel', `
    <p class="hint">Header kolom baris pertama harus cocok: <em>Nama, Jabatan, No WA, Gaji Pokok, Volume Pokok, Tunjangan, Volume Tunjangan, Potongan, Volume Potongan, Status (aktif/nonaktif)</em>. Satuan = harga per satuan (Rp); kosongkan Volume bila kolom Nominal sudah berupa jumlah total (Jumlah = Volume × Satuan). Kolom lain yang bernilai angka otomatis dijadikan master <strong>Jenis Insentif</strong> (mis. <em>Insentif Tahfidz, Bonus Kegiatan</em>).</p>
    <div class="flex wrap-actions" style="margin-top:12px">
      <button class="btn" id="im-g-tpl">⬇ Template CSV</button>
      <label class="btn btn-primary" style="cursor:pointer">📥 Pilih File (.xlsx / .csv)<input type="file" id="im-g-file" accept=".xlsx,.xls,.csv" hidden></label>
    </div>
    <label class="flex" style="margin-top:14px;gap:8px;cursor:pointer">
      <input type="checkbox" id="im-g-ovr" checked> Perbarui data guru jika nama sudah ada
    </label>
    <div id="im-g-prev" class="mt"></div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button><button class="btn btn-gold" id="im-g-go" disabled>📥 Import Sekarang</button>`, 760);

  $('#im-g-tpl').onclick = () => unduhTemplateGuru();
  $('#im-g-file').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      let rows;
      if (/\.csv$/i.test(file.name)) {
        rows = parseCsvText(await file.text());
      } else {
        if (typeof XLSX === 'undefined') throw new Error('Library Excel belum termuat (butuh internet). Simpan file sebagai CSV lalu import ulang.');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      }
      parsed = rows.filter(r => r && Object.values(r).some(v => String(v ?? '').trim() !== ''));
      $('#im-g-go').disabled = !parsed.length;
      if (!parsed.length) { $('#im-g-prev').innerHTML = '<p class="muted">Tidak ada baris terbaca.</p>'; return; }
      const heads = Object.keys(parsed[0]);
      $('#im-g-prev').innerHTML = `
        <div class="card card-pad" style="box-shadow:none;background:var(--green-50);border-color:var(--green-100)">
          <strong>${parsed.length} baris terbaca</strong> — ${heads.length} kolom: ${heads.slice(0, 12).map(h => `<span class="badge lunas" style="margin:2px">${esc(h)}</span>`).join('')}${heads.length > 12 ? '…' : ''}
        </div>
        <div class="table-wrap mt" style="margin-top:12px;max-height:220px;overflow:auto">
          <table><thead><tr>${heads.slice(0, 8).map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${parsed.slice(0, 5).map(r => `<tr>${heads.slice(0, 8).map(h => `<td>${esc(String(r[h] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>
        </div>`;
    } catch (err) { toast(err.message, 'error'); }
    e.target.value = '';
  };
  $('#im-g-go').onclick = async () => {
    if (!parsed.length) return;
    const btn = $('#im-g-go'); btn.disabled = true;
    const guruKosong = !(GJ.guru || []).length;
    try {
      const r = await API.post('/api/guru?act=import', { rows: parsed, overwrite: $('#im-g-ovr').checked });
      toast(r.pesan);
      closeModal();
      await pageGaji();
      if (guruKosong) { tawarLangkahBerikut('guru', true); }
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };
}

/* ---------- alur langkah gaji: tawarkan pindah ke langkah berikutnya saat langkah baru saja terisi pertama kali ---------- */
function tawarLangkahBerikut(setelah, baruTerisi) {
  /* urut sesuai alur: Rekap → Data Guru → Jenis Insentif → Pembayaran Gaji */
  const langkah = [
    { id: 'rekap', nama: 'Rekap Insentif', ada: () => (GJ.insList || []).length > 0 },
    { id: 'guru', nama: 'Data Guru & Karyawan', ada: () => (GJ.guru || []).length > 0 },
    { id: 'insentif', nama: 'Jenis Insentif', ada: () => (GJ.jenis || []).length > 0 },
    { id: 'bayar', nama: 'Pembayaran Gaji', ada: () => true },
  ];
  const i = langkah.findIndex(l => l.id === setelah);
  if (i < 0 || !baruTerisi) { return; }                 /* hanya saat langkah ini tadinya kosong lalu baru terisi */
  /* lompati langkah berikutnya yang sudah terisi → tawarkan yang pertama masih kosong (atau Pembayaran Gaji bila semua terisi) */
  let next = null;
  for (let j = i + 1; j < langkah.length; j++) {
    if (langkah[j].id === 'bayar') { next = (langkah[0].ada() && langkah[1].ada() && langkah[2].ada()) ? langkah[j] : null; break; }
    if (!langkah[j].ada()) { next = langkah[j]; break; }
  }
  if (!next) { return; }
  if (confirm(`✔ Langkah "${langkah[i].nama}" sudah terisi.\n\nLanjut ke ${next.id === 'bayar' ? 'menu' : 'langkah berikutnya'} — ${next.nama}?`)) {
    STATE.gaji = Object.assign({}, STATE.gaji, { tab: next.id, detail: '' });
    pageGaji();
    window.scrollTo(0, 0);
  }
}

/* ---------- pembaruan counter tanda tangan & WA tanpa reload halaman ----------
   Penerima menandatangani lewat link publik (slip.html) di luar aplikasi ini —
   polling ringan: GET saja, hanya saat halaman Gaji aktif & aman (tanpa modal,
   isian sedang fokus, ketikan terakhir <60 dtk), dan hanya node counter yang
   disegarkan (gulir, tombol & form tidak tersentuh). */
let GJ_POLL = null, GJ_POLL_SNAP = '';
function gajiPollMulai() {
  gajiPollHentikan();
  GJ_POLL_SNAP = '';
  GJ_POLL = setInterval(gajiPollCek, 15000);
}
function gajiPollHentikan() { if (GJ_POLL) { clearInterval(GJ_POLL); GJ_POLL = null; } }
async function gajiPollCek() {
  if (STATE.page !== 'gaji') { gajiPollHentikan(); return; }
  if (!updateAman()) return;
  let list = null;
  try { list = ((await API.get('/api/gaji')) || {}).list || []; } catch (e) { return; }
  if (STATE.page !== 'gaji') { gajiPollHentikan(); return; }
  const snap = list.map(b => b.id + ':' + b.ttd + ':' + b.wa).join('|');
  if (snap !== GJ_POLL_SNAP) {
    GJ_POLL_SNAP = snap;
    GJ.list = list;
    const stat = document.getElementById('gj-stat-ttd');
    if (stat) {
      const jmlTtd = list.reduce((a, b) => a + (Number(b.ttd) || 0), 0);
      const jmlSlip = list.reduce((a, b) => a + (Number(b.jumlah) || 0), 0);
      stat.innerHTML = jmlTtd + '<span style="font-size:14px">/' + jmlSlip + '</span>';
    }
    list.forEach(b => {
      const td = document.querySelector('[data-gj-status="' + b.id + '"]');
      if (td) td.innerHTML = gajiStatusBaris(b);
    });
  }
  /* tampilan detail 1 periode — header + badge tiap orang (hanya bila sedang terbuka) */
  const detId = (STATE.gaji && STATE.gaji.detail) || '';
  if (!detId) return;
  let det = null;
  try { det = ((await API.get('/api/gaji?id=' + encodeURIComponent(detId))) || {}).batch || null; } catch (e) { return; }
  if (!det || STATE.page !== 'gaji' || ((STATE.gaji || {}).detail || '') !== detId) return;
  const hdr = document.getElementById('gj-detail-status');
  if (hdr) hdr.innerHTML = gajiStatusDetail(det);
  if (GJ.batch && GJ.batch.id === det.id) {
    GJ.batch = det;
    (det.items || []).forEach((it, i) => {
      const td = document.querySelector('[data-gj-status-it="' + i + '"]');
      if (td) td.innerHTML = gajiStatusItem(it);
    });
  }
}

/* ---------- halaman utama ---------- */
async function pageGaji() {
  GJ_KOTOR = false;
  const f = Object.assign({ q: '', detail: '', tab: 'rekap', kelompok: '', insPeriode: '' }, STATE.gaji);
  STATE.gaji = f;
  const qs = f.q ? '?q=' + encodeURIComponent(f.q) : '';
  const [gr, gj, akun, set, jns, det, ins] = await Promise.all([
    API.get('/api/guru' + qs),
    API.get('/api/gaji'),
    API.get('/api/akun'),
    API.get('/api/pengaturan'),
    API.get('/api/jenis-insentif').then(d => d.list || []).catch(() => []),
    f.detail ? API.get('/api/gaji?id=' + encodeURIComponent(f.detail)).then(d => d.batch).catch(e => { toast(e.message, 'error'); return null; })
             : Promise.resolve(null),
    API.get('/api/insentif').then(d => d.list || []).catch(() => [])
  ]);
  if (STATE.page !== 'gaji') { return; }
  if (f.detail && !det) {   /* batch sudah dihapus di tab lain → kembali ke daftar */
    STATE.gaji = { q: f.q, tab: f.tab, kelompok: f.kelompok || '' };
    return pageGaji();
  }
  GJ = { list: gj.list || [], setelan: gj.setelan || {}, guru: gr.list || [], jenis: jns, akun, profil: set, batch: det, insList: ins };
  gajiPollMulai();

  const totalSemua = GJ.list.reduce((a, b) => a + (Number(b.total) || 0), 0);
  const jmlSlip = GJ.list.reduce((a, b) => a + (Number(b.jumlah) || 0), 0);
  const jmlTtd = GJ.list.reduce((a, b) => a + (Number(b.ttd) || 0), 0);
  const guruAktif = GJ.guru.filter(g => g.aktif).length;

  const stats = `
    <div class="grid grid-4">
      <div class="stat iuran"><div class="stat-ico">👥</div><div class="stat-label">Guru & Karyawan Aktif</div><div class="stat-value">${guruAktif}</div><div class="stat-sub">${GJ.guru.length} terdaftar</div></div>
      <div class="stat masuk"><div class="stat-ico">📅</div><div class="stat-label">Periode Dibayar</div><div class="stat-value">${GJ.list.length}</div><div class="stat-sub">${jmlSlip} slip gaji</div></div>
      <div class="stat keluar"><div class="stat-ico">💸</div><div class="stat-label">Total Pembayaran Gaji</div><div class="stat-value" style="font-size:19px">${fmt(totalSemua)}</div><div class="stat-sub">seluruh periode</div></div>
      <div class="stat saldo"><div class="stat-ico">✍️</div><div class="stat-label">Sudah Tanda Tangan</div><div class="stat-value" id="gj-stat-ttd">${jmlTtd}<span style="font-size:14px">/${jmlSlip}</span></div><div class="stat-sub">penerimaan slip</div></div>
    </div>`;

  if (f.detail && det) {
    /* ===== detail 1 periode: slip per orang ===== */
    const b = det;
    const draf = b.status === 'draf';
    $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>SLIP GAJI ${periodeLabel(b.periode).toUpperCase()}</strong> — ${draf ? '<strong style="color:#b45309">DRAF · belum dibayar</strong>' : 'No. ' + esc(b.no_bkk)} · ${tglPanjang(b.tanggal)}</p>
      <p>${esc(b.akun)} ← ${esc(b.sumber_dana)} · ${esc(b.jenis_transaksi)} · ${b.jumlah} orang · <strong>${fmt(b.total)}</strong></p>
    </div>

    ${draf ? `<div class="card no-print" style="border-color:#1976d2;background:#e3f0fd">
      <div class="card-pad flex" style="gap:10px;align-items:center;flex-wrap:wrap">
        <span class="badge bank">📝 DRAF</span>
        <span>Belum ada <strong>No. BKK</strong> &amp; <strong>jurnal kas</strong> — slip boleh dicetak/dikirim dulu, klik <strong>✔ Bayar Sekarang</strong> saat siap menerbitkan.</span>
      </div>
    </div>` : ''}

    <div class="card no-print">
      <div class="card-pad flex" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <div class="flex" style="gap:8px;flex-wrap:wrap">
          <button class="btn" id="gj-back">← Daftar Pembayaran</button>
          <button class="btn" id="gj-cetak-semua" title="Cetak seluruh slip periode ini dalam satu sesi">🖨️ Cetak Semua Slip</button>
          <button class="btn" id="gj-kirim-semua" title="Kirim slip seluruh guru periode ini ke WhatsApp secara kumulatif — 1 antrean per guru">📱 Kirim Semua Slip</button>
          <button class="btn" id="gj-pdf" title="Unduh PDF rincian gaji — 1 baris per guru">⬇ PDF Rincian</button>
          ${draf ? `<button class="btn btn-primary" id="gj-bayar-draf" title="Terbitkan No. BKK &amp; jurnal kas periode ini">✔ Bayar Sekarang</button>` : ''}
        </div>
        <span class="muted" id="gj-detail-status">${gajiStatusDetail(b)}</span>
      </div>
    </div>

    <div class="card mt">
      <div class="card-head"><h3>Daftar Slip Gaji (${b.items.length})</h3><span class="muted">klik <strong>Slip</strong> — cetak JPG, kirim WhatsApp atau salin link tanda tangan</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Nama</th><th class="num">Pokok</th><th class="num">Tunjangan</th><th class="num">Insentif</th><th class="num">Potongan</th><th class="num">Total</th><th>Status</th><th class="tbl-aksi"></th></tr></thead>
        <tbody>${b.items.map((it, i) => {
          const pSmp = jmlKomp(it.gaji_pokok, it.gaji_pokok_vol);
          const pSma = jmlKomp(Number(it.gaji_pokok_sma) || 0, Number(it.gaji_pokok_sma_vol) || 0);
          const tPokok = [['Pokok SMP', pSmp]].concat(pSma > 0 ? [['Pokok SMA', pSma]] : [])
            .map(p => p[0] + ': ' + fmt(p[1])).join(' • ');
          return `
          <tr>
            <td class="num muted">${i + 1}</td>
            <td><strong>${esc(it.nama)}</strong>${it.jabatan ? `<br><span class="muted" style="font-size:11.5px">${esc(it.jabatan)}</span>` : ''}</td>
            <td class="num" title="${esc(tPokok)}">${fmt(pSmp + pSma)}</td>
            <td class="num"${volTitle(it.tunjangan_vol, it.tunjangan)}>${fmt(jmlKomp(it.tunjangan, it.tunjangan_vol))}</td>
            <td class="num" ${(Array.isArray(it.insentif_rinci) && it.insentif_rinci.length) ? `title="${esc(it.insentif_rinci.map(e => (e.nama || 'Insentif') + ': ' + fmt(jmlKomp(e.nominal, e.volume)) + (Number(e.volume) > 0 ? ` (${volTeks(e.volume, e.nominal)})` : '')).join(' • '))}"` : ''}>${fmt(it.insentif)}</td>
            <td class="num"${volTitle(it.potongan_vol, it.potongan)}>${fmt(jmlKomp(it.potongan, it.potongan_vol))}</td>
            <td class="num neg">${fmt(it.total)}</td>
            <td class="nowrap" data-gj-status-it="${i}">${gajiStatusItem(it)}</td>
            <td class="nowrap tbl-aksi"><button class="btn btn-sm" data-gj-slip="${i}">🖨️ Slip</button></td>
          </tr>`; }).join('')}</tbody>
        <tfoot><tr style="background:var(--surface-2)">
          <td colspan="6"><strong>Total ${b.items.length} orang</strong></td>
          <td class="num"><strong class="neg">${fmt(b.total)}</strong></td>
          <td colspan="2"></td>
        </tr></tfoot>
      </table></div>
    </div>`;

    $('#gj-back').onclick = () => { STATE.gaji = { q: f.q, tab: f.tab, kelompok: f.kelompok || '' }; pageGaji(); };
    $('#gj-cetak-semua').onclick = () => cetakSlipSemua(b);
    $('#gj-kirim-semua').onclick = () => kirimSemuaSlip(b, $('#gj-kirim-semua'));
    const pdfBtn = $('#gj-pdf');
    if (pdfBtn) { pdfBtn.onclick = () => unduhPdfGaji(b); }
    const bayarDraf = $('#gj-bayar-draf');
    if (bayarDraf) { bayarDraf.onclick = () => modalBayar({ editDraf: b.id }); }
    $$('[data-gj-slip]').forEach(el => {
      el.onclick = () => {
        const it = b.items[Number(el.dataset.gjSlip)];
        if (it) { bukaSlip(b, it); }
      };
    });
    window.scrollTo(0, 0);
    return;
  }

  /* ===== daftar pembayaran + data guru ===== */
  const barisBatch = GJ.list.map(b => {
    const draf = b.status === 'draf';
    return `
    <tr${draf ? ' style="background:var(--surface-2)"' : ''}>
      <td><strong>${periodeLabel(b.periode)}</strong></td>
      <td class="nowrap">${tglLabel(b.tanggal)}</td>
      <td class="nowrap">${draf ? '<span class="muted">—</span>' : esc(b.no_bkk)}</td>
      <td>${esc(b.akun)}</td>
      <td>${esc(b.sumber_dana)}</td>
      <td class="num">${b.jumlah}</td>
      <td class="num neg">${fmt(b.total)}</td>
      <td class="nowrap" data-gj-status="${esc(b.id)}">${gajiStatusBaris(b)}</td>
      <td class="nowrap tbl-aksi">
        <button class="btn btn-sm" data-gj-detail="${esc(b.id)}">👁️ Detail</button>
        ${draf ? `<button class="btn btn-sm btn-primary" data-gj-bayar="${esc(b.id)}" title="Terbitkan No. BKK &amp; jurnal kas periode ini">✔ Bayar</button>` : ''}
        <button class="btn btn-sm" data-gj-cetak="${esc(b.id)}" title="Pilih guru lalu cetak slip periode ini">🖨️ Slip</button>
        <button class="btn btn-sm" data-gj-pdf="${esc(b.id)}" title="Unduh PDF rincian gaji — 1 baris per guru">⬇</button>
        <button class="btn btn-sm" data-gj-kirim="${esc(b.id)}" title="Kirim seluruh slip periode ini ke WhatsApp secara kumulatif">📱</button>
        <button class="btn btn-sm" data-gj-salin="${esc(b.id)}" title="Salin isi periode ini ke form bayar bulan berikutnya">📋</button>
        ${draf ? '' : `<button class="btn btn-sm" data-gj-jurnal="${esc(b.id)}" title="Samakan jurnal kas dengan angka sebelum potongan — slip, tanda tangan &amp; WA tetap">🔁</button>`}
        <button class="btn btn-sm" data-gj-hapus="${esc(b.id)}">🗑️</button>
      </td>
    </tr>`; }).join('');

  const cardBayar = `
    <div class="card no-print">
      <div class="card-head"><h3>💵 Pembayaran Gaji Per Periode</h3><span class="muted">satu periode = <strong>satu nomor BKK</strong> → jurnal kas keluar otomatis (jurnal kas tetap bisa disunting dari menu Jurnal Kas)</span></div>
      <div class="card-pad">
        <button class="btn btn-primary" id="gj-bayar">💵 Bayar Gaji Periode…</button>
      </div>
      ${GJ.list.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th></th><th>Tanggal</th><th>No BKK</th><th>Akun Pengeluaran</th><th>Sumber Dana</th><th class="num">Orang</th><th class="num">Total</th><th>Status</th><th></th></tr></thead>
        <tbody>${barisBatch}</tbody>
      </table></div>` : `
      <div class="empty"><div class="empty-ico">💼</div><p>Belum ada pembayaran gaji. Tambahkan data guru lalu klik <strong>Bayar Gaji Periode</strong>.</p></div>`}
    </div>`;

  const cardInsentif = `
    <div class="card no-print">
      <div class="card-head"><h3>🎯 Jenis Insentif (${GJ.jenis.length})</h3>
        <span class="muted">nama rincian dari Rekap &amp; Data Guru <strong>otomatis terbuat</strong> jadi master — nama jenis = kolom di form bayar &amp; baris rincian di slip gaji — <strong>Akun Pemasukan</strong> = kas yang ditarik saat bayar (jurnal dipecah per akun)</span></div>
      <div class="card-pad flex" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field grow" style="min-width:220px"><label>Jenis baru</label>
          <input id="gj-ji-nama" placeholder="mis. Insentif Tahfidz / Bonus Kegiatan" autocomplete="off"></div>
        <div class="field" style="min-width:210px"><label>Akun Pemasukan</label>
          <select id="gj-ji-akun">${selAkunPemasukan('')}</select></div>
        <button class="btn btn-primary" id="gj-ji-tambah">＋ Tambah Jenis</button>
      </div>
      ${GJ.jenis.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th class="num">NO</th><th>Nama Jenis</th><th>Akun Pemasukan</th><th>Status</th><th></th></tr></thead>
        <tbody>${GJ.jenis.map((j, i) => `
          <tr ${j.aktif ? '' : 'style="opacity:.55"'}>
            <td class="num muted">${i + 1}</td>
            <td><input class="gj-ji-nama" data-id="${esc(j.id)}" value="${esc(j.nama)}" autocomplete="off" style="width:100%"></td>
            <td><select class="gj-ji-akun" data-id="${esc(j.id)}" style="width:100%">${selAkunPemasukan(j.akun_pemasukan || '')}</select></td>
            <td><label class="flex" style="gap:6px;cursor:pointer"><input type="checkbox" class="gj-ji-aktif" data-id="${esc(j.id)}" ${j.aktif ? 'checked' : ''}> <span>${j.aktif ? 'aktif' : 'nonaktif'}</span></label></td>
            <td class="nowrap"><button class="btn btn-sm" data-ji-hapus="${esc(j.id)}">🗑️</button></td>
          </tr>`).join('')}</tbody>
      </table></div>` : `
      <div class="empty"><div class="empty-ico">🎯</div><p>Belum ada jenis insentif. Tambahkan nama kolom (mis. <strong>Insentif Tahfidz</strong>) — kolomnya otomatis muncul di form bayar gaji.</p></div>`}
    </div>`;

  /* submenu kelompok: satu tombol per kelompok (urut daftar bawaan, lalu sisanya) — menyaring kanvas guru */
  const semuaGuru = GJ.guru;
  const hitungKel = {};
  semuaGuru.forEach(g => { const k = String(g.kelompok || '').trim(); hitungKel[k] = (hitungKel[k] || 0) + 1; });
  const kelUrut = KELOMPOK.filter(k => hitungKel[k]);
  Object.keys(hitungKel).filter(k => k && !KELOMPOK.includes(k)).sort((a, b) => a.localeCompare(b)).forEach(k => kelUrut.push(k));
  const adaKosong = !!hitungKel[''];
  const fKel = String(f.kelompok || '');
  const tampil = fKel === '' ? semuaGuru
    : fKel === '__kosong__' ? semuaGuru.filter(g => !String(g.kelompok || '').trim())
    : semuaGuru.filter(g => String(g.kelompok || '').trim() === fKel);
  const tombolKel = (label, val, n) => `<button type="button" class="tab${fKel === val ? ' on' : ''}" data-gj-kel="${esc(val)}">${label} <span style="opacity:.75">(${n})</span></button>`;
  const submenuKel = (kelUrut.length || adaKosong) ? `
      <div class="card-pad" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding-top:0;padding-bottom:4px">
        ${tombolKel('Semua', '', semuaGuru.length)}
        ${kelUrut.map(k => tombolKel(esc(k), k, hitungKel[k])).join('')}
        ${adaKosong ? tombolKel('Tanpa Kelompok', '__kosong__', hitungKel['']) : ''}
      </div>` : '';

  const cardGuru = `
    <div class="card no-print">
      <div class="card-head"><h3>👥 Data Guru & Karyawan (${fKel ? tampil.length + ' dari ' + semuaGuru.length : semuaGuru.length})</h3>
        <span class="muted">kanvas 48 kolom (No WA, Kelompok, Status + 45 kolom komponen gaji) — terisi otomatis saat Rekap disimpan; klik sel lalu ketik untuk mengedit (Ctrl+C/V salin–tempel rentang), lalu <strong>💾 Simpan</strong> (nama baru = tambah guru)</span></div>
      ${submenuKel}
      <div class="card-pad flex" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field grow" style="min-width:200px"><label>Cari</label><input id="gj-cari" value="${esc(f.q)}" placeholder="nama / jabatan / no. WA" autocomplete="off"></div>
        <button class="btn" id="gj-cari-btn">🔍 Cari</button>
        ${f.q ? '<button class="btn" id="gj-cari-reset">Reset</button>' : ''}
        <span class="grow"></span>
        <span class="muted" id="gj-guru-status" style="font-size:12px">…</span>
        <button class="btn" id="gj-guru-import">📥 Import Excel</button>
        <button class="btn" id="gj-guru-cetak" title="Cetak kanvas data guru — F4 landscape, margin 0,3 cm">🖨️ Cetak</button>
        <button class="btn" id="gj-guru-tambah-baris">＋ Baris</button>
        <button class="btn" id="gj-guru-hapus-baris" title="Hapus baris yang sedang dipilih">✕ Hapus Baris</button>
        <button class="btn" id="gj-guru-tambah">➕ Tambah Guru</button>
        <button class="btn btn-primary" id="gj-guru-simpan">💾 Simpan</button>
      </div>
      <div id="gj-guru-host" class="ins-host"></div>
    </div>`;

  const cardRekap = `
    <div class="card no-print">
      <div class="card-head"><h3>📋 Rekap Insentif Bulanan</h3>
        <span class="muted">spreadsheet 45 kolom sesuai format PDF — import Excel / isi dari data guru, klik sel lalu ketik untuk mengedit (Tab/Enter pindah, Esc batal), sel abu-abu = hasil hitung otomatis; tandai rentang dgn seret / Shift+klik / Shift+panah → <strong>Ctrl+C</strong> salin, <strong>Ctrl+V</strong> tempel (Excel), <strong>Del</strong> hapus rentang; saat <strong>💾 Simpan</strong> data otomatis tersinkron ke Data Guru &amp; nama rincian jadi master Jenis Insentif</span></div>
      <div class="card-pad flex" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
        <div class="field" style="min-width:150px"><label>Periode</label>
          <input type="month" id="gj-ins-periode" value="${esc(f.insPeriode || '')}"></div>
        <button class="btn" id="gj-ins-guru" title="Tambahkan baris untuk tiap guru aktif (nama, pokok, tunjangan, insentif rinci, potongan)">👥 Isi dari Guru</button>
        <button class="btn" id="gj-ins-import" title="Import Excel 45 kolom sesuai format PDF">📥 Import Excel</button>
        <button class="btn" id="gj-ins-tambah">＋ Baris</button>
        <button class="btn" id="gj-ins-hapus-baris" title="Hapus baris yang sedang dipilih">✕ Hapus Baris</button>
        <span class="grow"></span>
        <span class="muted" id="gj-ins-status" style="font-size:12px">…</span>
        <button class="btn" id="gj-ins-cetak" title="Cetak F4 landscape, margin 0,3 cm">🖨️ Cetak F4</button>
        <button class="btn" id="gj-ins-hapus" title="Hapus rekap periode ini">🗑️</button>
        <button class="btn btn-primary" id="gj-ins-simpan">💾 Simpan</button>
      </div>
      <div id="gj-ins-host" class="ins-host"></div>
    </div>`;

  /* sub-menu gaji — ALUR 3 LANGKAH berurutan: Rekap Insentif → Data Guru → Jenis Insentif (hanya bagian aktif dirender) */
  const langkahGaji = [
    { id: 'rekap', ico: '📋', label: 'Rekap Insentif', n: (GJ.insList || []).length, done: (GJ.insList || []).length > 0,
      teks: 'pilih bulan → <strong>📥 Import Excel</strong> 45 kolom (format PDF) atau <strong>👥 Isi dari Guru</strong> / <strong>＋ Baris</strong> → edit sel (Tab/Enter pindah, Esc batal) → <strong>💾 Simpan</strong> — saat disimpan data <strong>otomatis tersinkron ke Data Guru</strong> &amp; nama rincian otomatis jadi master Jenis Insentif' },
    { id: 'guru', ico: '👥', label: 'Data Guru & Karyawan', n: GJ.guru.length, done: GJ.guru.length > 0,
      teks: 'terisi <strong>otomatis saat Rekap disimpan</strong> — edit langsung di kanvas 48 kolom (pokok, tunjangan, insentif, potongan, No WA, Kelompok, Status) → <strong>💾 Simpan</strong>; nama baru = tambah guru' },
    { id: 'insentif', ico: '🎯', label: 'Jenis Insentif', n: GJ.jenis.length, done: GJ.jenis.length > 0,
      teks: 'nama rincian dari Rekap <strong>otomatis terbuat</strong> jadi master jenis — tinggal atur <strong>Akun Pemasukan</strong> per jenis (kas yang ditarik saat bayar)' },
  ];
  const tabDefs = [
    ...langkahGaji.map((l, i) => Object.assign({}, l, { step: i + 1 })),
    { id: 'bayar', ico: '💵', label: 'Pembayaran Gaji', n: GJ.list.length },
  ];
  const tabsHtml = `<div class="tabs no-print" style="margin-top:14px">${tabDefs.map((t, i) => {
    const badge = t.step ? `<span class="tab-step${t.done ? ' ok' : ''}">${t.done ? '✓' : t.step}</span>` : '';
    const nx = tabDefs[i + 1];
    const panah = t.step && nx && (nx.step === t.step + 1 || (nx.id === 'bayar' && t.step === 3)) ? '<span class="tab-arrow">→</span>' : '';
    return `<button type="button" class="tab${f.tab === t.id ? ' on' : ''}" data-gj-tab="${t.id}">${badge}${t.ico} ${t.label} <span class="tab-n" style="opacity:.75">(${t.n})</span></button>${panah}`;
  }).join('')}</div>`;

  /* panduan langkah — hanya pada tab alur (guru/insentif/rekap), tidak di detail & tab bayar */
  const idxLangkah = langkahGaji.findIndex(l => l.id === f.tab);
  const panduanHtml = idxLangkah >= 0 ? (() => {
    const cur = langkahGaji[idxLangkah];
    const prev = idxLangkah > 0 ? langkahGaji[idxLangkah - 1] : null;
    const next = idxLangkah < langkahGaji.length - 1 ? langkahGaji[idxLangkah + 1] : null;
    const kurang = cur.done ? '' : ' <em style="color:var(--gold);font-weight:700">— belum ada data</em>';
    return `
      <div class="gj-panduan no-print">
        <span class="gj-panduan-step">Langkah ${idxLangkah + 1} / 3</span>
        <span style="flex:1;min-width:260px"><strong>${cur.ico} ${cur.label}</strong> — ${cur.teks}${kurang}</span>
        <span class="gj-panduan-aksi">
          ${prev ? `<button type="button" class="btn btn-sm" data-gj-tab="${prev.id}">← ${prev.ico} ${prev.label}</button>` : ''}
          ${next
            ? `<button type="button" class="btn btn-sm btn-primary" data-gj-tab="${next.id}">Lanjut: ${next.ico} ${next.label} →</button>`
            : `<button type="button" class="btn btn-sm btn-primary" data-gj-tab="bayar">💵 Pembayaran Gaji →</button>`}
        </span>
      </div>`;
  })() : '';

  const kartuAktif = f.tab === 'rekap' ? cardRekap : f.tab === 'insentif' ? cardInsentif : f.tab === 'guru' ? cardGuru : cardBayar;
  $('#content').innerHTML = stats + tabsHtml + panduanHtml + kartuAktif;
  $$('[data-gj-tab]').forEach(el => {
    el.onclick = () => {
      if (el.dataset.gjTab === f.tab) return;
      if (!gajiBolehPindah()) return;
      STATE.gaji = Object.assign({}, STATE.gaji, { tab: el.dataset.gjTab });
      pageGaji();
      window.scrollTo(0, 0);
    };
  });
  if (f.tab === 'rekap') { insInitTab(f); }
  if (f.tab === 'guru') { guruInitTab(f, tampil); }

  const cari = () => {
    if (!gajiBolehPindah()) { return; }
    STATE.gaji = Object.assign({}, STATE.gaji, { q: $('#gj-cari').value.trim(), detail: '', tab: f.tab, kelompok: f.kelompok || '' });
    pageGaji();
  };
  const cariBtn = $('#gj-cari-btn');
  if (cariBtn) { cariBtn.onclick = cari; }
  const cariInp = $('#gj-cari');
  if (cariInp) { cariInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); cari(); } }); }
  const rst = $('#gj-cari-reset');
  if (rst) { rst.onclick = () => { if (!gajiBolehPindah()) { return; } STATE.gaji = Object.assign({}, STATE.gaji, { q: '', detail: '', tab: f.tab, kelompok: f.kelompok || '' }); pageGaji(); }; }
  $$('[data-gj-kel]').forEach(el => {
    el.onclick = () => {
      const val = el.dataset.gjKel || '';
      if (val === fKel) return;
      if (!gajiBolehPindah()) return;
      STATE.gaji = Object.assign({}, STATE.gaji, { kelompok: val, detail: '' });
      pageGaji();
    };
  });
  const btnBayar = $('#gj-bayar');
  if (btnBayar) { btnBayar.onclick = () => modalBayar(); }

  /* ---------- kelola jenis insentif ---------- */
  const addJi = async () => {
    const inp = $('#gj-ji-nama');
    const nm = (inp ? inp.value : '').trim();
    if (!nm) return toast('Nama jenis insentif wajib diisi', 'error');
    const sel = $('#gj-ji-akun');
    const jenisKosong = !(GJ.jenis || []).length;
    try {
      await API.post('/api/jenis-insentif', { nama: nm, akun_pemasukan: sel ? sel.value : '' });
      toast('Jenis insentif ditambahkan');
      await pageGaji();
      tawarLangkahBerikut('insentif', jenisKosong);
    } catch (e) { toast(e.message, 'error'); }
  };
  const btnJi = $('#gj-ji-tambah');
  if (btnJi) {
    btnJi.onclick = addJi;
    const inpJi = $('#gj-ji-nama');
    if (inpJi) inpJi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addJi(); } });
  }
  $$('.gj-ji-nama').forEach(inp => {
    inp.addEventListener('change', async () => {
      const nm = inp.value.trim();
      if (!nm) return toast('Nama jenis insentif tidak boleh kosong', 'error');
      try {
        await API.put('/api/jenis-insentif?id=' + encodeURIComponent(inp.dataset.id), { nama: nm });
        toast('Jenis insentif diperbarui');
        pageGaji();
      } catch (e) { toast(e.message, 'error'); }
    });
  });
  $$('.gj-ji-aktif').forEach(chk => {
    chk.addEventListener('change', async () => {
      try {
        await API.put('/api/jenis-insentif?id=' + encodeURIComponent(chk.dataset.id), { aktif: chk.checked });
        toast('Status jenis insentif diperbarui');
        pageGaji();
      } catch (e) { toast(e.message, 'error'); chk.checked = !chk.checked; }
    });
  });
  $$('.gj-ji-akun').forEach(sel => {
    sel.addEventListener('change', async () => {
      try {
        await API.put('/api/jenis-insentif?id=' + encodeURIComponent(sel.dataset.id), { akun_pemasukan: sel.value });
        toast(sel.value ? 'Akun pemasukan jenis insentif diperbarui' : 'Jenis insentif ikut sumber dana');
        pageGaji();
      } catch (e) { toast(e.message, 'error'); pageGaji(); }
    });
  });
  $$('[data-ji-hapus]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.jiHapus;
      const j = (GJ.jenis || []).find(x => String(x.id) === String(id));
      if (!confirm(`Hapus jenis insentif "${j ? j.nama : ''}"?\n\nJika masih dipakai pada rincian data guru, sistem akan menolak (sebaiknya nonaktifkan saja).`)) return;
      try {
        await API.del('/api/jenis-insentif?id=' + encodeURIComponent(id));
        toast('Jenis insentif dihapus');
        pageGaji();
      } catch (e) { toast(e.message, 'error'); }
    };
  });
  $$('[data-gj-detail]').forEach(el => {
    el.onclick = () => { STATE.gaji = Object.assign({}, STATE.gaji, { detail: el.dataset.gjDetail }); pageGaji(); };
  });
  /* pintasan slip dari daftar: pilih guru → modal slip, atau cetak semua sekaligus */
  $$('[data-gj-cetak]').forEach(el => {
    el.onclick = () => {
      const b = GJ.list.find(x => x.id === el.dataset.gjCetak);
      if (b) { pilihSlip(b); }
    };
  });
  /* salin periode lama → form bayar bulan berikutnya (belum tersimpan apa pun) */
  $$('[data-gj-salin]').forEach(el => {
    el.onclick = async () => {
      const src0 = GJ.list.find(x => x.id === el.dataset.gjSalin);
      if (!src0) { return; }
      const btn = el; btn.disabled = true;
      try {
        const d = await API.get('/api/gaji?id=' + encodeURIComponent(src0.id));
        modalBayar({ salin: d.batch || src0 });
      } catch (e) { toast(e.message, 'error'); }
      finally { btn.disabled = false; }
    };
  });
  /* bayar draf dari daftar → buka form sudah terisi lalu terbitkan No. BKK & jurnal */
  $$('[data-gj-bayar]').forEach(el => {
    el.onclick = () => { modalBayar({ editDraf: el.dataset.gjBayar }); };
  });
  /* unduh PDF rincian gaji — 1 baris per guru, baris pemisah kelompok */
  $$('[data-gj-pdf]').forEach(el => {
    el.onclick = () => unduhPdfGaji({ id: el.dataset.gjPdf });
  });
  /* kirim slip kumulatif langsung dari daftar periode */
  $$('[data-gj-kirim]').forEach(el => {
    el.onclick = () => {
      const b = GJ.list.find(x => String(x.id) === String(el.dataset.gjKirim));
      if (b) { kirimSemuaSlip(b, el); }
    };
  });
  /* perbarui jurnal kas batch lunas → angka sebelum potongan (slip & ttd tak tersentuh) */
  $$('[data-gj-jurnal]').forEach(el => {
    el.onclick = () => modalUpdateJurnal(el.dataset.gjJurnal);
  });
  $$('[data-gj-hapus]').forEach(el => {
    el.onclick = async () => {
      const b = GJ.list.find(x => x.id === el.dataset.gjHapus);
      const draf = b && b.status === 'draf';
      if (!confirm(draf
        ? `Hapus draf gaji ${b ? periodeLabel(b.periode) : ''}?\n\nDraf belum punya jurnal kas — hanya data draf & slipnya yang hilang.`
        : `Hapus pembayaran gaji ${b ? periodeLabel(b.periode) : ''}?\n\nJurnal kas keluar & transaksi terkait ikut terhapus. Tanda tangan/riwayat WA pada periode ini ikut hilang.`)) return;
      try { await API.del('/api/gaji?id=' + encodeURIComponent(el.dataset.gjHapus)); toast(draf ? 'Draf gaji dihapus' : 'Pembayaran gaji dihapus'); }
      catch (e) { toast(e.message, 'error'); }
      pageGaji();
    };
  });
}

/* Perbarui jurnal kas batch LUNAS → angka sebelum potongan (gross).
   Slip (termasuk sudah ditandatangani), riwayat WhatsApp, No. BKK & total periode
   TIDAK berubah — hanya baris jurnal/transaksi yang disamakan. Idempoten. */
function modalUpdateJurnal(id) {
  const b = GJ.list.find(x => String(x.id) === String(id));
  const label = b ? `${periodeLabel(b.periode)}${b.no_bkk ? ' — ' + b.no_bkk : ''}` : id;
  openModal('🔁 Perbarui Jurnal Kas — ' + esc(label), `
    <p style="margin-bottom:10px">Baris <strong>jurnal kas keluar</strong> periode ini akan disamakan dengan aturan baru —
    <strong>angka sebelum potongan (gross)</strong>: gaji pokok + tunjangan + seluruh insentif utuh, potongan tidak dijurnalkan.</p>
    <p class="hint" style="margin-bottom:10px">✅ <strong>TIDAK berubah:</strong> slip gaji (termasuk yang sudah ditandatangani), riwayat WhatsApp,
    No. BKK, tanggal, dan total per periode (tetap setelah potongan).</p>
    <p class="hint">Baris yang sudah benar dibiarkan — aman dijalankan berulang.</p>`,
    `<button class="btn btn-primary" id="uj-go">🔁 Perbarui Jurnal</button>
     <button class="btn" onclick="closeModal()">Batal</button>`, 560);
  $('#uj-go').onclick = async () => {
    const btn = $('#uj-go'); btn.disabled = true; btn.textContent = '⏳ Memperbarui…';
    try {
      const r = await API.post('/api/gaji?id=' + encodeURIComponent(id), { act: 'update-jurnal' });
      closeModal();
      if (!r.ubah && !r.tambah) { toast(r.pesan || 'Jurnal sudah sesuai — tidak ada perubahan'); return; }
      toast(r.pesan || 'Jurnal diperbarui');
      openModal('✔ Jurnal Diperbarui — ' + esc(label), `
        <p class="hint" style="margin-bottom:8px"><strong>${r.ubah}</strong> baris diubah${r.tambah ? `, <strong>${r.tambah}</strong> baris ditambah` : ''}${r.lewati ? ` — ${r.lewati} dilewati (tanpa grup)` : ''}. Slip, tanda tangan &amp; WA tidak tersentuh.</p>
        <div style="max-height:50vh;overflow:auto;font-size:13px;line-height:1.7">${(r.detail || []).map(d => '• ' + esc(d)).join('<br>')}</div>`,
        `<button class="btn btn-primary" onclick="closeModal()">Tutup</button>`, 640);
    } catch (e) { closeModal(); toast(e.message, 'error'); }
  };
}

/* Pesan WhatsApp Surat Tagihan — inti surat ringkas: tanpa KOP & tanda tangan,
   rincian cukup jumlah total (sapaan, Yth. wali, nomor + total, salam penutup) */
function pesanSuratTagihan(o) {
  const nama  = String(o.nama || '').trim();
  const total = Number(o.total) || 0;
  const set   = o.set || {};
  return [
    'Assalamualaikum.',
    '',
    'Yth. Bapak/Ibu/Wali Ananda' + (nama ? ' ' + nama : ''),
    '',
    'Berikut kami sampaikan tagihan administrasi yang harus dibayarkan (pembayaran paling lambat tanggal 5 setiap bulannya):',
    '',
    'Terlampir Surat Tagihan No. ' + String(o.nomor || '') + (total > 0 ? ' sebesar ' + fmt(total) : '') + '.',
    '',
    "Wassalamu'alaikum warahmatullahi wabarakatuh.",
    '- ' + String(set.nama_pesantren || '')
  ].join('\n');
}

/* =========================================================
   SURAT TAGIHAN SANTRI — surat resmi tagihan belum lunas
   ========================================================= */
async function pageSuratTagihan() {
  const f = Object.assign({ santri_id: '', nomor: '', lamp: '-', hal: 'Informasi Administrasi Keuangan', tanggal: today() }, STATE.suratTagihan);
  STATE.suratTagihan = f;

  const [santriList, set, rw] = await Promise.all([
    API.get('/api/santri'),
    API.get('/api/pengaturan'),
    API.get('/api/surat-tagihan?act=riwayat').catch(() => ({ list: [] }))
  ]);
  const santriArr = Array.isArray(santriList) ? santriList : [];
  const riwayat = rw && Array.isArray(rw.list) ? rw.list : [];

  let data = null;
  if (f.santri_id) {
    try { data = await API.get('/api/surat-tagihan?' + new URLSearchParams({ santri_id: f.santri_id })); }
    catch (e) { toast(e.message, 'error'); }
  }
  if (data && !f.nomor) { f.nomor = data.nomor || ''; STATE.suratTagihan.nomor = f.nomor; }

  const namaSurat = (set.nama_lembaga || 'LEMBAGA SOSIAL, PENDIDIKAN DAN DAKWAH');
  const baris = data && Array.isArray(data.rows) ? data.rows : [];
  const total = data ? Number(data.total) || 0 : 0;
  const st = data ? data.santri : null;

  const statusTxt = (s) => s === 'lunas' ? 'Lunas' : s === 'sebagian' ? 'Sebagian Lunas' : 'Belum Lunas';

  const letterHTML = !st ? `
    <div class="empty surat-empty">
      <div class="empty-ico">✉️</div>
      <p>Pilih santri terlebih dahulu — surat tagihan akan tampil di sini.</p>
    </div>` : `
    <article class="surat" id="surat-body">
      <header class="surat-kop">
        <div class="surat-kop-logo">${set.logo ? `<img src="${esc(set.logo)}" alt="Logo">` : esc((set.logo_teks || 'PP').toUpperCase().slice(0, 3))}</div>
        <div class="surat-kop-txt">
          <h2>${esc(set.nama_pesantren)}</h2>
          <p class="surat-lembaga">${esc(namaSurat)}</p>
          <p>${set.alamat ? 'Sekretariat: ' + esc(set.alamat) : ''}</p>
          <p>${[set.web ? 'Web: ' + esc(set.web) : '', set.telp ? 'Telp/Hp: ' + esc(set.telp) : ''].filter(Boolean).join('. ')}</p>
        </div>
        <div class="surat-kop-spasi" aria-hidden="true"></div>
      </header>

      <table class="surat-meta">
        <tr><td class="k">No</td><td class="c">:</td><td class="v"><input id="st-nomor" class="st-inline" list="st-nomor-list" value="${esc(f.nomor)}" placeholder="B-3/PP-ASHSH/01/XII/2026"></td></tr>
        <tr><td class="k">Lamp</td><td class="c">:</td><td class="v"><input id="st-lamp" class="st-inline" value="${esc(f.lamp)}"></td></tr>
        <tr><td class="k">Hal</td><td class="c">:</td><td class="v"><input id="st-hal" class="st-inline st-hal" value="${esc(f.hal)}"></td></tr>
      </table>

      <div class="surat-isi">
        <p class="surat-yth">Yth. Bapak/Ibu/Wali Ananda <strong>${esc(st.nama)}</strong></p>
        <p class="surat-yth">Ditempat</p>

        <p class="surat-salam"><em>Assalamu'alaikum warahmatullahi wabarakatuh</em></p>

        <p>Puji syukur kehadirat Allah SWT yang telah melimpahkan karunia-Nya kepada kita semua. Shalawat serta salam semoga selalu tercurah kepada junjungan kita Nabi Muhammad SAW beserta sahabatnya dan semoga kita termasuk orang-orang yang mendapatkan syafa'atnya di yaumil akhir nanti. Aamiin.</p>

        <p>Demi kelancaran proses belajar mengajar, kami sangat menghargai kerjasama yang baik dari bapak/ibu untuk membayar SPP secara rutin dan pembayaran paling lambat tanggal 5 setiap bulannya. Berikut kami sampaikan tagihan administrasi yang harus dibayarkan:</p>

        ${baris.length ? `
        <table class="surat-tbl">
          <thead>
            <tr><th class="num">No</th><th>Jenis Pembayaran</th><th class="num">Jumlah</th><th>Keterangan</th></tr>
          </thead>
          <tbody>
            ${baris.map((r, i) => `
            <tr>
              <td class="num">${i + 1}</td>
              <td>${esc(r.label)}</td>
              <td class="num">Rp ${angkaKw(r.tampil_sisa !== undefined && r.tampil_sisa !== null ? r.tampil_sisa : r.sisa)}</td>
              <td class="ket">${statusTxt(r.status)}</td>
            </tr>`).join('')}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" class="tot-label">Total tagihan yang harus dibayarkan</td>
              <td class="num tot-nilai" colspan="2">Rp ${angkaKw(total)}</td>
            </tr>
          </tfoot>
        </table>` : `<p class="surat-kosong">Tidak ada tagihan yang belum lunas untuk santri ini.</p>`}

        <p>Demikian pemberitahuan ini kami sampaikan. Atas perhatian dan kerjasama kami ucapkan terima kasih. Semoga Allah SWT memudahkan semua urusan kita.</p>

        <p class="surat-salam"><em>Wassalamu'alaikum warahmatullahi wabarakatuh</em></p>
      </div>

      <footer class="surat-ttd">
        <div class="surat-ttd-kiri">
          <div class="st-kecil">Mengetahui</div>
          <div class="st-jab">Mudir Pondok Pesantren</div>
          <div class="st-nama-jab">${esc((set.nama_pesantren || '').replace(/^Pondok Pesantren\s*/i, ''))}</div>
          <div class="st-ttd-ruang st-ttd-cap">${set.cap ? `<img class="st-cap" src="${esc(set.cap)}" alt="Cap Pesantren">` : ''}${set.ttd_mudir ? `<img src="${esc(set.ttd_mudir)}" alt="TTD Mudir">` : ''}</div>
          <div class="st-nama">${esc(set.nama_mudir || '-')}</div>
        </div>
        <div class="surat-ttd-kanan">
          <div class="st-tgl">${esc([set.kota, tglPanjang(f.tanggal)].filter(Boolean).join(', '))}</div>
          <div class="st-jab">Bendahara,</div>
          <div class="st-ttd-ruang">${set.ttd_bendahara ? `<img src="${esc(set.ttd_bendahara)}" alt="TTD Bendahara">` : ''}</div>
          <div class="st-nama">${esc(set.nama_bendahara || '-')}</div>
        </div>
      </footer>
    </article>`;

  $('#content').innerHTML = `
    <div class="filters card card-pad no-print" style="margin-bottom:14px">
      <div class="field grow"><label>Santri</label>
        <select id="st-santri">
          <option value="">— pilih santri —</option>
          ${santriArr.map(s => `<option value="${esc(s.id)}" ${f.santri_id === s.id ? 'selected' : ''}>${esc(s.nama)} — ${esc(s.kelas || '-')}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>Tanggal Surat</label><input type="date" id="st-tgl" value="${f.tanggal}"></div>
      <datalist id="st-nomor-list">${riwayat.map(r => `<option value="${esc(r.nomor)}">${esc(r.nama || '')}${r.tanggal ? ' · ' + tglLabel(r.tanggal) : ''}</option>`).join('')}</datalist>
      <button class="btn" id="st-reset">Reset</button>
      <button class="btn btn-primary" id="st-cetak" ${st ? '' : 'disabled'}>🖨️ Cetak / PDF</button>
      <button class="btn" id="st-jpg" ${st ? '' : 'disabled'}>⬇ JPG</button>
      <button class="btn" id="st-wa" ${st ? '' : 'disabled'}>📱 Kirim WhatsApp</button>
      <button class="btn" id="st-riwayat-btn">🕓 Riwayat Nomor</button>
    </div>

    ${letterHTML}

    <div class="card mt no-print" id="st-riwayat" hidden>
      <div class="card-head"><h3>🕓 Riwayat Nomor Surat Terbit</h3><button class="btn btn-sm" id="st-riwayat-close">Tutup</button></div>
      <div class="table-wrap" id="st-riwayat-body"></div>
    </div>`;

  $('#st-santri').onchange = () => {
    STATE.suratTagihan = Object.assign({}, STATE.suratTagihan, { santri_id: $('#st-santri').value, nomor: '' });
    pageSuratTagihan();
  };
  $('#st-tgl').onchange = () => { STATE.suratTagihan.tanggal = $('#st-tgl').value; pageSuratTagihan(); };
  $('#st-reset').onclick = () => { STATE.suratTagihan = {}; pageSuratTagihan(); };

  if (st) {
    const bind = (id, key) => { const el = $('#' + id); if (el) el.onchange = () => { STATE.suratTagihan[key] = el.value; }; };
    bind('st-nomor', 'nomor'); bind('st-lamp', 'lamp'); bind('st-hal', 'hal');
  }

  /* --- riwayat nomor terbit --- */
  const muatRiwayat = async () => {
    const box = $('#st-riwayat-body');
    try {
      const r = await API.get('/api/surat-tagihan?act=riwayat');
      const rl = Array.isArray(r.list) ? r.list : [];
      box.innerHTML = rl.length ? `<table>
        <thead><tr><th>Nomor</th><th>Tanggal</th><th>Santri</th><th class="num">Total</th><th></th></tr></thead>
        <tbody>${rl.map(a => `<tr>
          <td class="nowrap"><strong>${esc(a.nomor)}</strong></td>
          <td class="nowrap">${a.tanggal ? tglLabel(a.tanggal) : '-'}</td>
          <td>${esc(a.nama || '-')}${a.kelas ? ` <span class="muted">· ${esc(a.kelas)}</span>` : ''}</td>
          <td class="num pos">${fmt(a.total)}</td>
          <td class="actions"><button class="btn btn-sm" data-sid="${esc(a.santri_id || '')}" data-no="${esc(a.nomor)}">Buka</button></td>
        </tr>`).join('')}</tbody></table>` : `<div class="empty"><div class="empty-ico">🕓</div><p>Belum ada nomor surat yang diterbitkan.</p></div>`;
      $$('#st-riwayat-body [data-no]').forEach(b => b.onclick = () => {
        STATE.suratTagihan = { santri_id: b.dataset.sid, nomor: b.dataset.no };
        pageSuratTagihan();
      });
    } catch (e) { box.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
  };
  $('#st-riwayat-btn').onclick = () => { $('#st-riwayat').hidden = false; muatRiwayat(); $('#st-riwayat').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  $('#st-riwayat-close').onclick = () => { $('#st-riwayat').hidden = true; };

  /* nilai input saat ini (lebih andal daripada menunggu onchange) */
  const nilaiInput = () => ({
    nomor: (($('#st-nomor') || {}).value || '').trim(),
    lamp:  (($('#st-lamp') || {}).value || '').trim(),
    hal:   (($('#st-hal') || {}).value || '').trim(),
    tanggal: (($('#st-tgl') || {}).value || '') || f.tanggal
  });

  /* --- cetak: terbitkan nomor (riwayat) lalu cetak = JPG pratinjau --- */
  $('#st-cetak').onclick = async () => {
    if (!st) return;
    const v = nilaiInput();
    const btn = $('#st-cetak');
    btn.disabled = true;
    try {
      if (v.nomor) {
        await API.post('/api/surat-tagihan?act=terbit', {
          nomor: v.nomor, santri_id: st.id, nama: st.nama, kelas: st.kelas,
          tanggal: v.tanggal, lamp: v.lamp, hal: v.hal, total
        });
        STATE.suratTagihan.nomor = v.nomor;
      }
      await cetakSuratTagihan();
    } catch (e) { toast(e.message, 'error'); }
    btn.disabled = false;
  };

  /* --- unduh JPG --- */
  $('#st-jpg').onclick = async () => {
    if (!st) return;
    const btn = $('#st-jpg');
    btn.disabled = true;
    try {
      const jpg = await suratJPG();
      const v = nilaiInput();
      const a = document.createElement('a');
      a.href = jpg;
      a.download = 'SuratTagihan_' + (v.nomor || 'tanpa-nomor').replace(/[\\/:*?"<>|]+/g, '-') + '.jpg';
      a.click();
      toast('Surat JPG diunduh');
    } catch (e) { toast(e.message, 'error'); }
    btn.disabled = false;
  };

  /* --- kirim WhatsApp: langsung antre + gambar surat, tanpa dialog pilihan --- */
  $('#st-wa').onclick = async () => {
    if (!st) return;
    const v = nilaiInput();
    if (!v.nomor) return toast('Isi nomor surat dulu (klik Cetak utk menerbitkan)', 'error');
    const hp = String(st.no_wa || '').trim();
    if (!hp) return toast('Tidak ada No WA wali untuk santri ini — isi dulu di Data Santri', 'error');
    const btn = $('#st-wa');
    btn.disabled = true;
    try {
      const pesan  = pesanSuratTagihan({ nama: st.nama, nomor: v.nomor, total, set });
      const gambar = await suratJPG();
      await API.post('/api/surat-tagihan?act=kirim-wa', {
        nomor: v.nomor, santri_id: st.id,
        nama: st.nama, no_hp: hp, pesan, total, gambar
      });
      toast('Surat Tagihan masuk antrean kirim WhatsApp');
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btn.isConnected) btn.disabled = false; }
  };
}

/* =========================================================
   IURAN SANTRI
   ========================================================= */
async function pageIuran() {
  const f = Object.assign({ periode: thisMonth(), status: 'semua', jenis_id: '', q: '' }, STATE.iuran);
  STATE.iuran = f;
  const [jenis, rekap, tags] = await Promise.all([
    API.get('/api/jenis-tagihan'),
    API.get('/api/laporan/iuran'),
    API.get('/api/tagihan?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v)))
  ]);

  const bulanIni = rekap.find(r => r.periode === thisMonth()) || { total: 0, terkumpul: 0, sisa: 0, lunas: 0, belum: 0, sebagian: 0, jumlah_tagihan: 0 };
  const persen = bulanIni.total ? Math.round(bulanIni.terkumpul / bulanIni.total * 100) : 0;

  cariSebelum('i-q');
  $('#content').innerHTML = `
    <div class="flex between" style="flex-wrap:wrap;gap:8px;margin-bottom:12px">
      <button class="btn btn-sm" id="i-back">← Kembali</button>
      <span class="muted" style="font-size:12.5px">Halaman ini tanpa menu sidebar — buka lewat <strong>Generate</strong> (Jurnal Kas) atau <strong>Lihat Tunggakan</strong> (Dashboard)</span>
    </div>

    <div class="grid grid-4">
      <div class="stat iuran"><div class="stat-ico">🧾</div><div class="stat-label">Tagihan Bulan Ini</div><div class="stat-value">${fmt(bulanIni.total)}</div><div class="stat-sub">${bulanIni.jumlah_tagihan} tagihan • ${periodeLabel(thisMonth())}</div></div>
      <div class="stat masuk"><div class="stat-ico">✅</div><div class="stat-label">Terkumpul</div><div class="stat-value">${fmt(bulanIni.terkumpul)}</div><div class="stat-sub">${persen}% dari total</div></div>
      <div class="stat keluar"><div class="stat-ico">⏳</div><div class="stat-label">Belum Dibayar</div><div class="stat-value">${fmt(bulanIni.sisa)}</div><div class="stat-sub">${bulanIni.belum + bulanIni.sebagian} menunggu</div></div>
      <div class="stat"><div class="stat-ico">📊</div><div class="stat-label">Lunas / Sebagian</div><div class="stat-value">${bulanIni.lunas} / ${bulanIni.sebagian}</div><div class="stat-sub">dari ${bulanIni.jumlah_tagihan} bulan ini</div></div>
    </div>

    <div class="card mt">
      <div class="card-head"><h3>Rekap per Periode</h3><span class="muted">Klik untuk filter</span></div>
      <div class="table-wrap">
        ${rekap.length ? `<table>
          <thead><tr><th>Periode</th><th class="num">Total Tagihan</th><th class="num">Terkumpul</th><th class="num">Sisa</th><th>Progress</th><th>Status</th></tr></thead>
          <tbody>${rekap.map(r => {
            const p = r.total ? Math.round(r.terkumpul / r.total * 100) : 0;
            return `<tr data-periode="${r.periode}" style="cursor:pointer">
              <td><strong>${periodeLabel(r.periode)}</strong></td>
              <td class="num">${fmt(r.total)}</td>
              <td class="num pos">${fmt(r.terkumpul)}</td>
              <td class="num neg">${fmt(r.sisa)}</td>
              <td style="min-width:130px"><div class="progress"><span style="width:${p}%"></span></div><small class="muted">${p}%</small></td>
              <td><span class="badge ${p === 100 ? 'lunas' : p > 0 ? 'sebagian' : 'belum'}">${p === 100 ? 'Lunas' : p > 0 ? 'Sebagian' : 'Belum'}</span></td>
            </tr>`;
          }).join('')}</tbody>
        </table>` : `<div class="empty"><div class="empty-ico">🗓️</div><p>Belum ada tagihan dibuat.</p></div>`}
      </div>
    </div>

    <div class="filters card card-pad mt">
      <div class="field"><label>Periode</label><select id="i-periode">
        <option value="">Semua</option>
        ${[...new Set(rekap.map(r => r.periode))].sort().reverse().map(p => `<option value="${p}" ${f.periode === p ? 'selected' : ''}>${periodeLabel(p)}</option>`).join('')}
        ${rekap.every(r => r.periode !== f.periode) && f.periode ? `<option value="${f.periode}" selected>${periodeLabel(f.periode)}</option>` : ''}
      </select></div>
      <div class="field grow"><label>Cari santri</label><input id="i-q" value="${esc(f.q)}" placeholder="nama atau NIS…"></div>
      <div class="field"><label>Status</label><select id="i-status">
        <option value="semua">Semua</option>
        <option value="belum" ${f.status === 'belum' ? 'selected' : ''}>Belum</option>
        <option value="sebagian" ${f.status === 'sebagian' ? 'selected' : ''}>Sebagian</option>
        <option value="lunas" ${f.status === 'lunas' ? 'selected' : ''}>Lunas</option>
      </select></div>
      <div class="field"><label>Jenis Iuran</label><select id="i-jenis">
        <option value="">Semua</option>
        ${jenis.map(j => `<option value="${j.id}" ${f.jenis_id === j.id ? 'selected' : ''}>${esc(j.nama)}</option>`).join('')}
      </select></div>
      <button class="btn" id="i-reset">Reset</button>
      <button class="btn btn-gold" id="i-generate">⚙️ Generate Tagihan</button>
      <button class="btn btn-danger" id="i-hapus">🗑 Hapus Tagihan</button>
      <button class="btn btn-primary" id="i-add">＋ Jenis Iuran</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>Daftar Tagihan (${tags.length})</h3><span class="muted">Status: ${f.status}</span></div>
      <div class="table-wrap">
        ${tags.length ? `<table>
          <thead><tr><th>Santri</th><th>Periode</th><th>Jenis</th><th class="num">Tagihan</th><th class="num">Dibayar</th><th class="num">Sisa</th><th>Status</th><th></th></tr></thead>
          <tbody>${tags.map(t => `
            <tr>
              <td><strong>${esc(t.nama_santri)}</strong><br><small class="muted">${esc(t.nis)} • ${esc(t.kelas)}</small></td>
              <td class="nowrap">${periodeLabel(t.periode)}</td>
              <td>${esc(t.jenis)}</td>
              <td class="num">${fmt(t.nominal)}</td>
              <td class="num pos">${fmt(t.total_bayar)}</td>
              <td class="num ${t.sisa > 0 ? 'neg' : 'pos'}">${fmt(tampilSisa(t))}</td>
              <td><span class="badge ${t.status}">${t.status === 'belum' ? 'Belum' : t.status === 'lunas' ? 'Lunas' : 'Sebagian'}</span></td>
              <td class="actions">${t.sisa > 0
                ? `<button class="btn btn-sm btn-primary" data-bayar="${t.id}">Bayar</button>`
                : `<button class="btn btn-sm" data-detail="${t.id}">Riwayat</button>`}</td>
            </tr>`).join('')}</tbody>
        </table>` : `<div class="empty"><div class="empty-ico">🧾</div><p>Tidak ada tagihan. Klik <strong>Generate Tagihan</strong> untuk membuat iuran massal.</p></div>`}
      </div>
    </div>`;

  pasangCari('i-q', () => STATE.iuran, () => pageIuran(), 450);
  ['i-periode', 'i-status', 'i-jenis'].forEach(id => $('#' + id).onchange = () => {
    STATE.iuran = { periode: $('#i-periode').value, status: $('#i-status').value, jenis_id: $('#i-jenis').value, q: $('#i-q').value.trim() };
    pageIuran();
  });
  $('#i-reset').onclick = () => { STATE.iuran = { periode: thisMonth() }; pageIuran(); };
  $('#i-back').onclick = () => { location.hash = '#/' + (STATE.prevPage && STATE.prevPage !== 'iuran' ? STATE.prevPage : 'dashboard'); };
  $$('[data-periode]').forEach(tr => tr.onclick = () => { STATE.iuran.periode = tr.dataset.periode; pageIuran(); });
  $$('[data-bayar]').forEach(b => b.onclick = () => formBayar(b.dataset.bayar));
  $$('[data-detail]').forEach(b => b.onclick = () => detailTagihan(b.dataset.detail));
  $('#i-generate').onclick = () => formGenerate();
  $('#i-hapus').onclick = () => formHapusTagihan(rekap);
  $('#i-add').onclick = () => formJenisIuran();
}

async function formHapusTagihan(rekap) {
  const periodes = [...new Set(rekap.map(r => r.periode))].sort().reverse();
  const cur = STATE.iuran.periode || thisMonth();
  if (!periodes.includes(cur)) { periodes.unshift(cur); }
  const bulanan = [
    { key: 'spp', nama: 'SPP' },
    { key: 'infaq', nama: 'Infaq Wajib' },
    { key: 'laundry', nama: 'Laundry Wajib' }
  ];
  const custom = await API.get('/api/kolom-custom');
  const kolom = [...bulanan, ...KD.lain, ...custom.map(c => ({ key: c.key, nama: c.nama })), { key: 'tagihan_lain', nama: 'Tagihan Lain (saldo minus)' }];
  openModal('Hapus Tagihan per Periode', `
    <div class="form-grid">
      <div class="field full"><label>Periode</label><select id="h-periode">
        ${periodes.map(p => `<option value="${p}" ${p === cur ? 'selected' : ''}>${periodeLabel(p)}</option>`).join('')}
      </select></div>
      <div class="field full"><label>Jenis tagihan</label><div id="h-kolom">
        <label class="gen-kolom"><input type="checkbox" id="h-semua" checked> Semua jenis</label>
        <div class="gen-kolom-list" id="h-daftar" style="margin-top:6px" hidden>
          ${kolom.map(k => `<label class="gen-kolom"><input type="checkbox" value="${esc(k.key)}" data-kolom> ${esc(k.nama)}</label>`).join('')}
        </div>
      </div></div>
    </div>
    <div class="gen-warn" style="margin-top:12px">⚠️ Hanya tagihan <strong>yang belum memiliki pembayaran</strong> yang dihapus — tagihan lunas/berbayar aman. Setelah dihapus, klik <strong>Generate Tagihan</strong> bila ingin membuat ulang.</div>`,
    `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-danger" id="h-save">🗑 Hapus Tagihan</button>`);
  const semua = $('#h-semua'), daftar = $('#h-daftar');
  semua.onchange = () => { daftar.hidden = semua.checked; };
  $('#h-save').onclick = async () => {
    const body = { periode: $('#h-periode').value };
    if (!semua.checked) {
      body.kolom = $$('#h-daftar input:checked').map(i => i.value);
      if (!body.kolom.length) return toast('Pilih minimal satu jenis tagihan', 'error');
    }
    try {
      const r = await API.post('/api/tagihan/hapus', body);
      toast(r.pesan); closeModal(); pageIuran();
    } catch (e) { toast(e.message, 'error'); }
  };
}

async function formGenerate() {
  const [santri, custom] = await Promise.all([API.get('/api/santri?status=aktif'), API.get('/api/kolom-custom')]);
  const bln = thisMonth();
  const bulanan = [
    { key: 'spp', nama: 'SPP' },
    { key: 'infaq', nama: 'Infaq Wajib' },
    { key: 'laundry', nama: 'Laundry Wajib' }
  ];
  const lain = [...KD.lain, ...custom.map(c => ({ key: c.key, nama: c.nama }))];
  const adaIsi = (key) => santri.some(s => nilaiSantri(s, key) > 0);
  const cb = (o, on) => `<label class="gen-kolom"><input type="checkbox" value="${esc(o.key)}" ${on ? 'checked' : ''}> ${esc(o.nama)}</label>`;
  openModal('Generate Tagihan Massal', `
    ${!santri.length ? `<div class="gen-warn">⚠️ Tidak ada <strong>santri aktif</strong> — tambah/ubah status santri dulu. <a class="btn btn-sm" href="#/santri" id="g-ke-santri" style="margin-left:6px">Buka Data Santri</a></div>` : ''}
    <div class="form-grid">
      <div class="field full"><label>Periode (bulan tagihan)</label><input type="month" id="g-periode" value="${bln}"></div>
      <div class="field full"><label>Jenis Tagihan — kolom Data Santri</label>
        <div id="g-kolom">
          <p class="gen-grp">Bulanan — menyesuaikan periode yang dipilih</p>
          <div class="gen-kolom-list">${bulanan.map(o => cb(o, true)).join('')}</div>
          <p class="gen-grp">Kolom lain — nilai di Data Santri</p>
          <div class="gen-kolom-list">${lain.map(o => cb(o, adaIsi(o.key))).join('')}</div>
          <p class="gen-grp">Tagihan khusus — dari saldo kas</p>
          <div class="gen-kolom-list">${cb({ key: 'tagihan_lain', nama: 'Tagihan Lain (saldo kas minus)' }, adaIsi('tagihan_lain'))}</div>
        </div>
        <span class="hint">Nominal tiap santri diambil dari kolomnya sendiri (mis. SPP November → kolom <strong>SPP November</strong>). Nilai 0 tidak dibuatkan tagihan & tagihan yang sudah ada tidak digandakan. Opsi <strong>Tagihan Lain</strong> mengikuti saldo kas Tagihan Lain-lain yang minus (diubah di Data Santri / jurnal) — dgn <em>regenerate</em>, baris lamanya dihapus lalu dibuat ulang.</span>
      </div>
      <div class="field full"><label>Santri</label><select id="g-santri" multiple size="${Math.min(6, Math.max(santri.length, 3))}" style="padding:6px">
        ${santri.map(s => `<option value="${s.id}" selected>${esc(s.nama)} — ${esc(s.kelas)}</option>`).join('')}
      </select><span class="hint">Kosongkan = semua santri aktif.</span></div>
      <div class="field full">
        <label class="gen-kolom" style="font-size:13.5px"><input type="checkbox" id="g-hapus"> 🗑 Hapus tagihan lama periode ini lalu buat ulang (regenerate)</label>
        <span class="hint">Centang bila nominal di Data Santri sudah diubah — tagihan lama pada kolom terpilih dihapus, lalu digenerate ulang. Tagihan yang sudah memiliki pembayaran tetap dipertahankan.</span>
      </div>
    </div>`,
    `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-gold" id="g-save">⚙️ Generate</button>`);
  const keSantri = $('#g-ke-santri');
  if (keSantri) keSantri.onclick = () => closeModal();
  $('#g-hapus').onchange = (e) => { $('#g-save').textContent = e.target.checked ? '🗑 Hapus & Generate' : '⚙️ Generate'; };
  $('#g-save').onclick = async () => {
    const payload = {
      periode: $('#g-periode').value,
      kolom: $$('#g-kolom input:checked').map(i => i.value),
      santri_ids: [...$('#g-santri').selectedOptions].map(o => o.value),
      hapus_dulu: $('#g-hapus').checked
    };
    if (!payload.periode) return toast('Pilih periode', 'error');
    if (!payload.kolom.length) return toast('Pilih minimal satu kolom tagihan', 'error');
    if (!payload.santri_ids.length && !santri.length) return toast('Tidak ada santri aktif — tambah santri di menu Data Santri', 'error');
    try {
      const r = await API.post('/api/tagihan/generate', payload);
      toast(r.pesan); closeModal(); pageIuran();
    } catch (e) { toast(e.message, 'error'); }
  };
}

async function formJenisIuran() {
  const jenis = await API.get('/api/jenis-tagihan');
  openModal('Kelola Jenis Iuran', `
    <div class="card" style="box-shadow:none">
      <div class="table-wrap"><table>
        <thead><tr><th>Nama</th><th class="num">Nominal / bulan</th><th></th></tr></thead>
        <tbody>${jenis.map(j => `<tr>
          <td>${esc(j.nama)}</td>
          <td class="num">${fmt(j.nominal)}</td>
          <td class="actions"><button class="btn btn-sm btn-danger" data-delj="${j.id}">Hapus</button></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
    <div class="form-grid mt" style="margin-top:16px">
      <div class="field"><label>Nama jenis iuran</label><input id="j-nama" placeholder="mis. Uang Seragam"></div>
      <div class="field"><label>Nominal (Rp)</label><input type="number" id="j-nom" min="0" step="5000" placeholder="0"></div>
    </div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button><button class="btn btn-primary" id="j-save">＋ Tambah</button>`);
  $('#j-save').onclick = async () => {
    const nama = $('#j-nama').value.trim(), nominal = Number($('#j-nom').value);
    if (!nama || nominal <= 0) return toast('Nama & nominal wajib diisi', 'error');
    try { await API.post('/api/jenis-tagihan', { nama, nominal }); toast('Jenis iuran ditambah'); formJenisIuran(); }
    catch (e) { toast(e.message, 'error'); }
  };
  $$('[data-delj]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus jenis iuran ini?')) return;
    try { await API.del('/api/jenis-tagihan/' + b.dataset.delj); toast('Dihapus'); formJenisIuran(); }
    catch (e) { toast(e.message, 'error'); }
  });
}

async function formBayar(id) {
  const all = await API.get('/api/tagihan?' + new URLSearchParams({ periode: STATE.iuran.periode || '', q: STATE.iuran.q || '' }));
  const t = all.find(x => x.id === id);
  if (!t) return toast('Tagihan tidak ditemukan', 'error');
  openModal('Pembayaran Iuran', `
    <div class="card card-pad" style="box-shadow:none;background:var(--green-50);border-color:var(--green-100)">
      <strong>${esc(t.nama_santri)}</strong> <span class="muted">(${esc(t.nis)} • ${esc(t.kelas)})</span><br>
      <span class="muted">${esc(t.jenis)} — ${periodeLabel(t.periode)}</span>
      <div class="flex between" style="margin-top:10px">
        <span>Tagihan <strong>${fmt(t.nominal)}</strong></span>
        <span>Sisa <strong class="neg">${fmt(tampilSisa(t))}</strong></span>
      </div>
    </div>
    <div class="form-grid mt" style="margin-top:16px">
      <div class="field"><label>Tanggal Bayar</label><input type="date" id="b-tgl" value="${today()}"></div>
      <div class="field"><label>Jumlah (Rp)</label><input type="number" id="b-jml" value="${tampilSisa(t) || t.sisa}" min="1" step="1000"></div>
      <div class="field"><label>Metode</label><select id="b-metode">
        <option>Tunai</option><option>Transfer</option><option>QRIS</option><option>Setor ke Bendahara</option>
      </select></div>
      <div class="field"><label>Petugas</label><input id="b-petugas" value="Bendahara" placeholder="Nama petugas"></div>
      <div class="field full"><label>Catatan</label><input id="b-ket" placeholder="opsional"></div>
    </div>
    <p class="hint muted" style="margin-top:12px;font-size:12px">💡 Pembayaran otomatis dicatat sebagai pemasukan pada kas pondok.</p>`,
    `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="b-save">💳 Bayar</button>`);
  $('#b-save').onclick = async () => {
    const payload = {
      tanggal: $('#b-tgl').value, jumlah: Number($('#b-jml').value),
      metode: $('#b-metode').value, petugas: $('#b-petugas').value.trim(), keterangan: $('#b-ket').value.trim()
    };
    if (payload.jumlah <= 0) return toast('Jumlah harus > 0', 'error');
    try {
      const r = await API.post(`/api/tagihan/${id}/bayar`, payload);
      toast(r.pesan || 'Pembayaran tersimpan'); closeModal(); refreshSaldo(); pageIuran();
    } catch (e) { toast(e.message, 'error'); }
  };
}

async function detailTagihan(id) {
  const all = await API.get('/api/tagihan?' + new URLSearchParams({ periode: STATE.iuran.periode || '' }));
  const t = all.find(x => x.id === id);
  if (!t) return toast('Tagihan tidak ditemukan', 'error');
  openModal('Riwayat Pembayaran', `
    <p><strong>${esc(t.nama_santri)}</strong> — ${esc(t.jenis)} ${periodeLabel(t.periode)}</p>
    <div class="flex between" style="margin:12px 0">
      <span>Tagihan <strong>${fmt(t.nominal)}</strong></span>
      <span>Dibayar <strong class="pos">${fmt(t.total_bayar)}</strong></span>
      <span>Sisa <strong class="${t.sisa ? 'neg' : 'pos'}">${fmt(t.sisa)}</strong></span>
    </div>
    <table>
      <thead><tr><th>Tanggal</th><th>Metode</th><th>Petugas</th><th class="num">Jumlah</th><th></th></tr></thead>
      <tbody>${t.riwayat.map(p => `<tr>
        <td>${tglLabel(p.tanggal)}</td><td>${esc(p.metode)}</td><td>${esc(p.petugas)}</td>
        <td class="num pos">${fmt(p.jumlah)}</td>
        <td class="actions"><button class="btn btn-sm btn-danger" data-delp="${p.id}">✕</button></td>
      </tr>`).join('')}</tbody>
    </table>`,
    `<button class="btn" onclick="closeModal()">Tutup</button>`);
  $$('[data-delp]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus pembayaran ini? Transaksi kas terkait juga ikut terhapus.')) return;
    try { await API.del('/api/pembayaran/' + b.dataset.delp); toast('Pembayaran dihapus'); closeModal(); refreshSaldo(); pageIuran(); }
    catch (e) { toast(e.message, 'error'); }
  });
}

/* =========================================================
   DATA SANTRI (kolom tagihan lengkap)
   ========================================================= */
const BLN3 = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const KD = (() => {
  const spp = [], infaq = [], laundry = [];
  BLN.forEach((b, i) => {
    const s = String(i + 1).padStart(2, '0');
    spp.push({ key: 'spp_' + s, nama: 'SPP ' + b, singkat: BLN3[i], grup: 'spp' });
    infaq.push({ key: 'infaq_' + s, nama: 'Infaq Wajib ' + b, singkat: BLN3[i], grup: 'infaq' });
    laundry.push({ key: 'laundry_' + s, nama: 'Laundry Wajib ' + b, singkat: BLN3[i], grup: 'laundry' });
  });
  const lain = [
    ['administrasi_awal', 'Administrasi Awal'], ['wakaf', 'Wakaf'], ['daftar_ulang', 'Daftar Ulang'],
    ['tunggakan_spp', 'Tunggakan SPP'], ['tunggakan_infaq', 'Tunggakan Infaq Wajib'],
    ['tunggakan_laundry', 'Tunggakan Laundry Wajib'], ['tunggakan_daftar_ulang', 'Tunggakan Daftar Ulang'],
    ['akhirusanah', 'Akhirusanah'], ['study_tour', 'Study Tour'], ['bimbel', 'Bimbel'], ['rihlah', 'Rihlah']
  ].map(([k, n]) => ({ key: k, nama: n, singkat: n, grup: 'lainnya' }));
  const semua = [...spp, ...infaq, ...laundry, ...lain];
  return { spp, infaq, laundry, lain, semua, set: new Set(semua.map(k => k.key)) };
})();
/* kolom kas khusus Data Santri — saldo awal uang saku/tabungan/tagihan lain + nominal pembagian uang saku */
const KASK = [
  ['saldo_awal_us', 'Saldo Awal Uang Saku'],
  ['saldo_awal_tab', 'Saldo Awal Tabungan'],
  ['saldo_awal_lain', 'Saldo Awal Tagihan Lain'],
  ['nominal_us', 'Nominal Pembagian Uang Saku']
].map(([k, n]) => ({ key: k, nama: n, singkat: n, grup: 'kas', t: 'rupiah' }));
const KASET = new Set(KASK.map(k => k.key));
/* utang Tagihan Lain-lain (saldo kas minus) — tampil sbg tagihan plus & ikut Total Tagihan */
const UTANG_TL = { key: 'tagihan_lain', nama: 'Tagihan Lain', singkat: 'Tagihan Lain', t: 'rupiah' };
const isNumSantri = (c) => !!(c && (c.cus || KD.set.has(c.key) || KASET.has(c.key) || c.key === UTANG_TL.key));
const fmtNum = (n) => (Number(n) || 0) ? Number(n).toLocaleString('id-ID') : '<span class="muted">·</span>';

function kolomTabelSantri(grup, custom) {
  const c = custom.map(x => ({ key: x.key, nama: x.nama, cus: true }));
  const ident = [
    { key: 'no', nama: 'No', t: 'num' },
    { key: 'nama', nama: 'Nama' },
    { key: 'kelas', nama: 'Kelas' },
    { key: 'no_wa', nama: 'No WA' }
  ];
  const total = [{ key: 'total_tagihan', nama: 'Total Tagihan', t: 'rupiah' }];
  const utangTl = [UTANG_TL];
  const aksi = [{ key: '_aksi', nama: '' }];
  switch (grup) {
    case 'spp': return [ident[0], ident[1], ...KD.spp, ...aksi];
    case 'infaq': return [ident[0], ident[1], ...KD.infaq, ...aksi];
    case 'laundry': return [ident[0], ident[1], ...KD.laundry, ...aksi];
    case 'lainnya': return [ident[0], ident[1], ...KD.lain, ...utangTl, ...c, ...aksi];
    case 'kas': return [ident[0], ident[1], ident[2], ...KASK, ...utangTl, ...aksi];
    case 'semua': return [...ident, ...KD.spp, ...KD.infaq, ...KD.laundry, ...KD.lain, ...KASK, ...utangTl, ...c, ...total, ...aksi];
    default: return [...ident, ...total, ...c, ...aksi];
  }
}
function nilaiSantri(s, key) {
  if (!s) return 0;
  if (key === UTANG_TL.key) return Number(s.tagihan_lain) || 0;
  if (KD.set.has(key) || KASET.has(key)) return Number(s[key]) || 0;
  return Number((s.custom || {})[key]) || 0;
}
function allJenisOpsi(santriObj, custom) {
  const cus = (custom || []).map(x => ({ key: x.key, nama: x.nama }));
  return [...KD.semua, ...cus].map(k => ({ key: k.key, nama: k.nama, nilai: nilaiSantri(santriObj, k.key) }));
}

async function pageSantri() {
  const f = Object.assign({ q: '', kelas: 'semua', grup: 'umum' }, STATE.santri);
  STATE.santri = f;
  const [list, custom] = await Promise.all([API.get('/api/santri'), API.get('/api/kolom-custom')]);
  STATE.santriCustom = custom;
  const kelasUnik = [...new Set(list.map(s => s.kelas))].sort((a, b) => a.localeCompare(b));
  const q = f.q.toLowerCase();
  const rows = list.filter(s => {
    if (f.kelas !== 'semua' && s.kelas !== f.kelas) return false;
    if (q && !(String(s.nama).toLowerCase().includes(q) || String(s.no_wa).includes(q) || String(s.nis).toLowerCase().includes(q))) return false;
    return true;
  });
  const totalTagihan = rows.reduce((a, s) => a + (Number(s.total_tagihan) || 0), 0);
  const totalTunggakan = rows.reduce((a, s) => a + nilaiSantri(s, 'tunggakan_spp') + nilaiSantri(s, 'tunggakan_infaq') + nilaiSantri(s, 'tunggakan_laundry') + nilaiSantri(s, 'tunggakan_daftar_ulang'), 0);

  const cols = kolomTabelSantri(f.grup, custom);
  const grupTab = [['umum', 'Umum'], ['spp', 'SPP'], ['infaq', 'Infaq Wajib'], ['laundry', 'Laundry Wajib'], ['lainnya', 'Lainnya'], ['kas', '💰 Kas Khusus'], ['semua', 'Semua']];

  const th = cols.map(c => `<th class="${c.t === 'num' || c.t === 'rupiah' ? 'num' : ''} ${c.key === 'no' || c.key === 'nama' ? 'sticky-col' + (c.key === 'nama' ? '2' : '') : ''}">${esc(c.nama)}</th>`).join('');
  const td = (s, c) => {
    const st = c.key === 'no' ? ' class="num sticky-col"' : c.key === 'nama' ? ' class="sticky-col2"' : '';
    if (c.key === '_aksi') return `<td class="actions"><button class="btn btn-sm" data-edit="${s.id}">Edit</button> <button class="btn btn-sm btn-danger" data-del="${s.id}">Hapus</button></td>`;
    if (c.t === 'num') return `<td${st}>${s.no}</td>`;
    if (c.t === 'rupiah') {
      if (c.key === UTANG_TL.key) {
        const v = Number(s.tagihan_lain) || 0;
        return `<td class="num">${v > 0 ? `<span class="neg">${fmt(v)}</span>` : '<span class="muted">·</span>'}</td>`;
      }
      return `<td class="num">${c.key === 'total_tagihan' ? fmt(s.total_tagihan) : fmt(s[c.key] ?? 0)}</td>`;
    }
    if (isNumSantri(c)) return `<td class="num">${fmtNum(nilaiSantri(s, c.key))}</td>`;
    return `<td${st}>${c.key === 'nama' ? `<strong>${esc(s[c.key])}</strong>` : esc(s[c.key] ?? '')}</td>`;
  };
  const sumCols = cols.filter(c => isNumSantri(c) && c.key !== 'no');
  const foot = sumCols.length ? `<tfoot><tr>${cols.map(c => {
    if (c.key === '_aksi') return '<td></td>';
    if (c.key === 'nama') return '<td><strong>Total</strong></td>';
    if (c.key === 'no') return '<td class="num sticky-col"></td>';
    if (!isNumSantri(c) && c.t !== 'rupiah') return '<td></td>';
    const sum = c.key === 'total_tagihan' ? totalTagihan : rows.reduce((a, s) => a + nilaiSantri(s, c.key), 0);
    return `<td class="num"><strong>${fmt(sum)}</strong></td>`;
  }).join('')}</tr></tfoot>` : '';

  cariSebelum('s-q');
  $('#content').innerHTML = `
    <div class="grid grid-4">
      <div class="stat"><div class="stat-ico">👨‍🎓</div><div class="stat-label">Total Santri</div><div class="stat-value">${rows.length}</div><div class="stat-sub">dari ${list.length} terdaftar</div></div>
      <div class="stat saldo"><div class="stat-ico">🧾</div><div class="stat-label">Total Tagihan</div><div class="stat-value" style="font-size:18px">${fmt(totalTagihan)}</div><div class="stat-sub">kolom tagihan + Tagihan Lain (saldo minus)</div></div>
      <div class="stat keluar"><div class="stat-ico">⚠️</div><div class="stat-label">Total Tunggakan</div><div class="stat-value" style="font-size:18px">${fmt(totalTunggakan)}</div><div class="stat-sub">SPP · Infaq · Laundry · Daftar Ulang</div></div>
      <div class="stat iuran"><div class="stat-ico">➕</div><div class="stat-label">Kolom Custom</div><div class="stat-value">${custom.length}</div><div class="stat-sub">kolom tambahan buatan sendiri</div></div>
    </div>

    <div class="filters card card-pad mt">
      <div class="field grow"><label>Cari</label><input id="s-q" value="${esc(f.q)}" placeholder="nama, NIS, no WA…"></div>
      <div class="field"><label>Kelas</label><select id="s-kelas">
        <option value="semua">Semua Kelas</option>
        ${kelasUnik.map(k => `<option value="${esc(k)}" ${f.kelas === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
      </select></div>
      <button class="btn" id="s-reset">Reset</button>
      <button class="btn" id="s-kolom">⚙️ Kolom Custom</button>
      <button class="btn" id="s-tpl">⬇ Template</button>
      <button class="btn" id="s-csv">⬇ CSV</button>
      <button class="btn btn-gold" id="s-import">📥 Import Excel</button>
      <button class="btn btn-primary" id="s-add">＋ Tambah Santri</button>
    </div>

    <div class="tabs card-pad" style="padding-bottom:0">
      ${grupTab.map(([k, n]) => `<button class="tab ${f.grup === k ? 'on' : ''}" data-grup="${k}">${n}</button>`).join('')}
      <span class="muted" style="margin-left:auto;font-size:12px">${cols.length - 1} kolom ditampilkan • geser ke samping untuk melihat semua</span>
    </div>

    <div class="card">
      <div class="card-head"><h3>Daftar Santri (${rows.length})</h3><span class="muted">Klik Edit untuk ubah tagihan per santri</span></div>
      <div class="table-wrap">
        ${rows.length ? `<table class="tbl-santri">
          <thead><tr>${th}</tr></thead>
          <tbody>${rows.map(s => `<tr>${cols.map(c => td(s, c)).join('')}</tr>`).join('')}</tbody>
          ${foot}
        </table>` : `<div class="empty"><div class="empty-ico">👨‍🎓</div><p>Tidak ada santri ditemukan.</p><button class="btn btn-primary" id="s-add2">Tambah Santri</button></div>`}
      </div>
    </div>`;

  pasangCari('s-q', () => STATE.santri, () => pageSantri());
  $('#s-kelas').onchange = () => { STATE.santri.kelas = $('#s-kelas').value; pageSantri(); };
  $('#s-reset').onclick = () => { STATE.santri = { q: '', kelas: 'semua', grup: STATE.santri.grup }; pageSantri(); };
  $$('.tab[data-grup]').forEach(b => b.onclick = () => { STATE.santri.grup = b.dataset.grup; pageSantri(); });
  $('#s-add').onclick = () => formSantri(null, custom);
  if ($('#s-add2')) $('#s-add2').onclick = () => formSantri(null, custom);
  $$('[data-edit]').forEach(b => b.onclick = () => formSantri(rows.find(x => x.id === b.dataset.edit), custom));
  $$('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Hapus santri ini?')) return;
    try { await API.del('/api/santri/' + b.dataset.del); toast('Santri dihapus'); pageSantri(); }
    catch (e) { toast(e.message, 'error'); }
  });
  $('#s-import').onclick = () => importSantri(custom);
  $('#s-kolom').onclick = () => kelolaKolom(custom);
  $('#s-tpl').onclick = () => unduhTemplateSantri(custom);
  $('#s-csv').onclick = () => exportSantriCsv(rows, custom);
}

function formSantri(s, custom) {
  const b = s || {};
  custom = custom || STATE.santriCustom || [];
  const n = (v) => (Number(v) || 0) !== 0 ? Number(v) : '';
  const blokJudul = (t) => `<div class="form-sec"><h4>${t}</h4></div>`;
  /* Tahun carry (2027 dst): saldo awal kas khusus dihitung server dari saldo akhir
     tahun sebelumnya → input dikunci supaya tidak menampilkan/menyimpan angka basi */
  const kunciAwal = (k) => TAHUN_CARRY && String(k.key || '').indexOf('saldo_awal_') === 0;
  const inp = (k, label) => `<div class="field"><label title="${esc(k.nama)}">${esc(label || k.nama)}</label>
    <input class="sf-num" type="number" data-key="${k.key}" data-cus="${k.cus ? 1 : ''}" value="${n(nilaiSantri(b, k.key))}" min="0" step="1000" placeholder="0"${kunciAwal(k) ? ' disabled' : ''}></div>`;

  openModal(b.id ? 'Edit Santri — ' + b.nama : 'Tambah Santri', `
    <div class="form-grid">
      <div class="field full"><label>Nama Lengkap *</label><input id="sf-nama" value="${esc(b.nama || '')}" placeholder="Nama santri"></div>
      <div class="field"><label>Kelas</label><input id="sf-kelas" value="${esc(b.kelas || '')}" placeholder="mis. TMI 2"></div>
      <div class="field"><label>No. WA</label><input id="sf-wa" value="${esc(b.no_wa || '')}" placeholder="08xxxxxxxxxx"></div>
      <div class="field"><label>NIS (opsional)</label><input id="sf-nis" value="${esc(b.nis || '')}" placeholder="otomatis jika kosong"></div>
      <div class="field"><label>Status</label><select id="sf-status">
        <option value="aktif" ${(b.status || 'aktif') === 'aktif' ? 'selected' : ''}>Aktif</option>
        <option value="cuti" ${b.status === 'cuti' ? 'selected' : ''}>Cuti</option>
        <option value="lulus" ${b.status === 'lulus' ? 'selected' : ''}>Lulus</option>
      </select></div>

      ${blokJudul('SPP per Bulan')}
      <div class="grid-num">${KD.spp.map(k => inp(k, k.singkat)).join('')}</div>
      ${blokJudul('Infaq Wajib per Bulan')}
      <div class="grid-num">${KD.infaq.map(k => inp(k, k.singkat)).join('')}</div>
      ${blokJudul('Laundry Wajib per Bulan')}
      <div class="grid-num">${KD.laundry.map(k => inp(k, k.singkat)).join('')}</div>
      ${blokJudul('Tagihan Lainnya')}
      <div class="grid-num n3">${KD.lain.map(k => inp(k)).join('')}</div>
      ${blokJudul('Saldo Awal Kas Khusus & Pembagian Uang Saku')}
      <div class="grid-num n3">${KASK.map(k => inp(k, k.nama)).join('')}</div>
      <p class="hint muted" style="grid-column:1/-1;margin:-2px 0 4px">${TAHUN_CARRY
        ? 'Tahun ini saldo awal uang saku / tabungan / tagihan lain dihitung otomatis dari saldo akhir tahun sebelumnya, jadi kolomnya terkunci. Nominal Pembagian Uang Saku tetap bisa diedit.'
        : 'Saldo awal adalah angka pembuka saldo uang saku / tabungan / tagihan lain santri (mutasi jurnal dijumlahkan di atasnya). Nominal Pembagian dipakai otomatis sebagai nominal tiap santri pada fitur 💰 Pembagian Uang Saku.'}</p>
      ${custom.length ? blokJudul('Kolom Custom') + `<div class="grid-num n3">${custom.map(c => inp({ key: c.key, nama: c.nama, cus: true })).join('')}</div>` : ''}
    </div>`,
    `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="sf-save">💾 Simpan</button>`, 940);

  $('#sf-save').onclick = async () => {
    const payload = {
      nama: $('#sf-nama').value.trim(),
      kelas: $('#sf-kelas').value.trim() || '-',
      no_wa: $('#sf-wa').value.trim(),
      nis: $('#sf-nis').value.trim(),
      status: $('#sf-status').value,
      custom: {}
    };
    if (!payload.nama) return toast('Nama wajib diisi', 'error');
    $$('.sf-num').forEach(i => {
      if (i.disabled) return;   /* kolom terkunci (saldo awal tahun carry) — jangan dikirim */
      const v = i.value === '' ? 0 : Number(i.value);
      if (i.dataset.cus) payload.custom[i.dataset.key] = v;
      else payload[i.dataset.key] = v;
    });
    try {
      if (b.id) await API.put('/api/santri/' + b.id, payload);
      else await API.post('/api/santri', payload);
      toast('Data santri tersimpan'); closeModal(); pageSantri();
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* ---------- Import Excel ---------- */
function parseCsvText(text) {
  text = text.replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const delim = (first.split(';').length > first.split(',').length) ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  if (rows.length < 2) return [];
  const head = rows.shift().map(h => String(h).trim());
  return rows.filter(r => r.some(c => String(c).trim() !== '')).map(r => {
    const o = {}; head.forEach((h, i) => { if (h) o[h] = r[i] ?? ''; }); return o;
  });
}

function downloadCsv(filename, rows) {
  const csv = rows.map(r => r.map(c => {
    const s = String(c ?? '');
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }));
  a.download = filename; a.click();
}

function headerSantri(custom) {
  return ['No', 'Nama', 'Kelas', 'No WA', ...KD.semua.map(k => k.nama), ...KASK.map(k => k.nama), ...(custom || []).map(c => c.nama)];
}
function unduhTemplateSantri(custom) {
  downloadCsv('template-import-santri.csv', [headerSantri(custom)]);
}
function exportSantriCsv(rows, custom) {
  const head = headerSantri(custom);
  const body = rows.map(s => [
    s.no, s.nama, s.kelas, s.no_wa,
    ...KD.semua.map(k => nilaiSantri(s, k.key)),
    ...KASK.map(k => nilaiSantri(s, k.key)),
    ...(custom || []).map(c => nilaiSantri(s, c.key))
  ]);
  downloadCsv(`santri-${today()}.csv`, [head, ...body]);
}

function importSantri(custom) {
  custom = custom || STATE.santriCustom || [];
  let parsed = [];
  openModal('📥 Import Data Santri dari Excel', `
    <p class="hint">Judul kolom baris pertama harus cocok (boleh potongan): <em>Nama, Kelas, No WA, SPP Januari, Infaq Wajib Januari, Laundry Wajib Januari, Administrasi Awal, Wakaf, Daftar Ulang, Bimbel, Saldo Awal Uang Saku, Nominal Pembagian Uang Saku…</em>. Kolom yang tidak dikenal otomatis jadi kolom baru.</p>
    <div class="flex wrap-actions" style="margin-top:12px">
      <button class="btn" id="im-tpl">⬇ Template CSV</button>
      <label class="btn btn-primary" style="cursor:pointer">📥 Pilih File (.xlsx / .csv)<input type="file" id="im-file" accept=".xlsx,.xls,.csv" hidden></label>
    </div>
    <label class="flex" style="margin-top:14px;gap:8px;cursor:pointer">
      <input type="checkbox" id="im-ovr" checked> Perbarui santri yang namanya sudah ada
    </label>
    <div id="im-prev" class="mt"></div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button><button class="btn btn-gold" id="im-go" disabled>📥 Import Sekarang</button>`, 760);

  $('#im-tpl').onclick = () => unduhTemplateSantri(custom);
  $('#im-file').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      let rows;
      if (/\.csv$/i.test(file.name)) {
        rows = parseCsvText(await file.text());
      } else {
        if (typeof XLSX === 'undefined') throw new Error('Library Excel belum termuat (butuh internet). Simpan file sebagai CSV lalu import ulang.');
        const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
        rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      }
      parsed = rows.filter(r => r && Object.values(r).some(v => String(v ?? '').trim() !== ''));
      $('#im-go').disabled = !parsed.length;
      if (!parsed.length) { $('#im-prev').innerHTML = '<p class="muted">Tidak ada baris terbaca.</p>'; return; }
      const heads = Object.keys(parsed[0]);
      $('#im-prev').innerHTML = `
        <div class="card card-pad" style="box-shadow:none;background:var(--green-50);border-color:var(--green-100)">
          <strong>${parsed.length} baris terbaca</strong> — ${heads.length} kolom: ${heads.slice(0, 12).map(h => `<span class="badge lunas" style="margin:2px">${esc(h)}</span>`).join('')}${heads.length > 12 ? '…' : ''}
        </div>
        <div class="table-wrap mt" style="margin-top:12px;max-height:220px;overflow:auto">
          <table><thead><tr>${heads.slice(0, 8).map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${parsed.slice(0, 5).map(r => `<tr>${heads.slice(0, 8).map(h => `<td>${esc(String(r[h] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>
        </div>`;
    } catch (err) { toast(err.message, 'error'); }
    e.target.value = '';
  };
  $('#im-go').onclick = async () => {
    if (!parsed.length) return;
    try {
      const r = await API.post('/api/santri?act=import', { rows: parsed, overwrite: $('#im-ovr').checked });
      toast(r.pesan); closeModal(); pageSantri();
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* ---------- Kolom Custom ---------- */
async function kelolaKolom(custom) {
  const render = (list) => {
    $('#kc-list').innerHTML = list.length ? `<table><tbody>${list.map(c => `
      <tr><td><strong>${esc(c.nama)}</strong><br><small class="muted">${esc(c.key)}</small></td>
      <td class="actions"><button class="btn btn-sm btn-danger" data-delc="${c.key}">Hapus</button></td></tr>`).join('')}</tbody></table>`
      : `<p class="muted" style="font-size:12.5px">Belum ada kolom custom. Tambahkan kolom tagihan sesuai kebutuhan (mis. Seragam, Makan, Kegiatan…).</p>`;
    $$('[data-delc]').forEach(b => b.onclick = async () => {
      if (!confirm('Hapus kolom ini? Nilai pada semua santri ikut terhapus.')) return;
      try { await API.del('/api/kolom-custom/' + b.dataset.delc); toast('Kolom dihapus'); render(await API.get('/api/kolom-custom')); }
      catch (e) { toast(e.message, 'error'); }
    });
  };
  openModal('⚙️ Kelola Kolom Custom', `
    <div id="kc-list"></div>
    <div class="form-grid mt" style="margin-top:16px">
      <div class="field full"><label>Nama kolom baru</label><input id="kc-nama" placeholder="mis. Seragam / Kegiatan / Perpustakaan"></div>
    </div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button><button class="btn btn-primary" id="kc-add">＋ Tambah Kolom</button>`, 560);
  render(custom);
  $('#kc-add').onclick = async () => {
    const nama = $('#kc-nama').value.trim();
    if (!nama) return toast('Nama kolom wajib diisi', 'error');
    try {
      await API.post('/api/kolom-custom', { nama });
      $('#kc-nama').value = ''; toast('Kolom ditambahkan');
      const list = await API.get('/api/kolom-custom');
      render(list); STATE.santriCustom = list;
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* =========================================================
   REKAP PEMBAYARAN PERSANTRI (matriks santri × jenis iuran)
   ========================================================= */
async function pageRekap() {
  const f = Object.assign({ periode: 'kumulatif', kelas: 'semua', status: 'semua', q: '' }, STATE.rekap);
  STATE.rekap = f;
  const [santri, jenis, bulan] = await Promise.all([
    API.get('/api/santri'),
    API.get('/api/jenis-tagihan'),
    API.get('/api/laporan/iuran')
  ]);

  const qs = new URLSearchParams();
  if (f.periode === 'kumulatif') qs.set('periode_sampai', thisMonth());
  else if (f.periode && f.periode !== 'semua') qs.set('periode', f.periode);
  const tags = await API.get('/api/tagihan' + (qs.toString() ? '?' + qs.toString() : ''));

  /* agregat per santri × jenis iuran */
  const agg = {}, colTot = {}, rowMap = {};
  let totTagihan = 0, totBayar = 0, totSisa = 0;
  tags.forEach(t => {
    const nominal = Number(t.nominal) || 0;
    const bayar   = Number(t.total_bayar) || 0;
    const sisa    = Number(t.sisa) || 0;
    const tampil  = tampilSisa(t);        /* sel matriks: angsuran bulan berjalan bila ada jadwal */
    totTagihan += nominal; totBayar += bayar; totSisa += sisa;
    const k = t.santri_id + '|' + t.jenis_id;
    if (!agg[k]) agg[k] = { bayar: 0, sisa: 0 };
    agg[k].bayar += bayar; agg[k].sisa += tampil;
    if (!colTot[t.jenis_id]) colTot[t.jenis_id] = { bayar: 0, sisa: 0 };
    colTot[t.jenis_id].bayar += bayar; colTot[t.jenis_id].sisa += tampil;
    if (!rowMap[t.santri_id]) rowMap[t.santri_id] = { bayar: 0, sisa: 0 };
    rowMap[t.santri_id].bayar += bayar; rowMap[t.santri_id].sisa += tampil;
  });

  const adaTagihan = (id) => tags.some(t => t.santri_id === id);
  const adaSisa    = (id) => tags.some(t => t.santri_id === id && Number(t.sisa) > 0);

  const kelasUnik = [...new Set(santri.map(s => s.kelas))].sort((a, b) => String(a).localeCompare(String(b)));
  const q = f.q.toLowerCase();
  const rows = santri.filter(s => {
    if (f.kelas !== 'semua' && s.kelas !== f.kelas) return false;
    if (q && !(String(s.nama).toLowerCase().includes(q) || String(s.nis || '').toLowerCase().includes(q))) return false;
    const byr = adaTagihan(s.id), ssa = adaSisa(s.id);
    if (f.status === 'belum' && !ssa) return false;
    if (f.status === 'lunas' && !(byr && !ssa)) return false;
    if (f.status === 'kosong' && byr) return false;
    return true;
  }).sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)));

  const cols = jenis.filter(j => colTot[j.id]);
  const showCols = cols.length ? cols : jenis;
  const persen = totTagihan ? Math.round(totBayar / totTagihan * 100) : 0;
  const belumTagihan = tags.filter(t => Number(t.sisa) > 0).length;
  const belumSantri  = rows.filter(s => adaSisa(s.id)).length;
  const scopeLabel = f.periode === 'kumulatif' ? `kumulatif s/d ${periodeLabel(thisMonth())}`
    : f.periode === 'semua' ? 'semua periode' : periodeLabel(f.periode);

  const cellTd = (sid, jid) => {
    const c = agg[sid + '|' + jid];
    if (!c) return '<td class="num rc-kosong">–</td>';
    if (c.sisa <= 0) return `<td class="num rc-lunas">${fmt(c.bayar)} <small>✓</small></td>`;
    if (c.bayar <= 0) return `<td class="num rc-belum" title="Belum dibayar — otomatis muncul di daftar Entry Kas Jurnal Kas">${fmt(c.sisa)}</td>`;
    return `<td class="num rc-seb"><span class="rc-lunas">${fmt(c.bayar)}</span><br><small class="rc-belum">sisa ${fmt(c.sisa)}</small></td>`;
  };

  const thHtml = [
    '<th class="num sticky-col">No</th>', '<th class="sticky-col2">Nama</th>', '<th>Kelas</th>',
    ...showCols.map(j => `<th class="num">${esc(j.nama)}</th>`),
    '<th class="num">Terbayar</th>', '<th class="num">Sisa</th>'
  ].join('');

  const tbody = rows.map((s, i) => {
    const rt = rowMap[s.id] || { bayar: 0, sisa: 0 };
    return `<tr>
      <td class="num sticky-col">${i + 1}</td>
      <td class="sticky-col2"><strong>${esc(s.nama)}</strong><br><small class="muted">${esc(s.nis || '-')}</small></td>
      <td>${esc(s.kelas)}</td>
      ${showCols.map(j => cellTd(s.id, j.id)).join('')}
      <td class="num">${rt.bayar > 0 ? `<span class="rc-lunas">${fmt(rt.bayar)}</span>` : '<span class="muted">–</span>'}</td>
      <td class="num">${rt.sisa > 0 ? `<span class="rc-belum">${fmt(rt.sisa)}</span>` : (rowMap[s.id] ? '<span class="badge lunas">Lunas</span>' : '<span class="muted">–</span>')}</td>
    </tr>`;
  }).join('');

  const tfoot = `<tfoot><tr>
    <td class="sticky-col"></td>
    <td class="sticky-col2"><strong>Total</strong></td>
    <td></td>
    ${showCols.map(j => {
      const c = colTot[j.id] || { bayar: 0, sisa: 0 };
      return `<td class="num"><strong>${fmt(c.bayar)}</strong>${c.sisa > 0 ? `<br><small class="rc-belum">${fmt(c.sisa)}</small>` : ''}</td>`;
    }).join('')}
    <td class="num"><strong>${fmt(totBayar)}</strong></td>
    <td class="num rc-belum"><strong>${fmt(totSisa)}</strong></td>
  </tr></tfoot>`;

  const bulanOpts = [...new Set(bulan.map(b => b.periode))].sort().reverse();
  if (f.periode && f.periode !== 'kumulatif' && f.periode !== 'semua' && !bulanOpts.includes(f.periode)) bulanOpts.unshift(f.periode);

  cariSebelum('r-q');
  $('#content').innerHTML = `
    <div class="grid grid-4">
      <div class="stat iuran"><div class="stat-ico">🧾</div><div class="stat-label">Total Tagihan</div><div class="stat-value">${fmt(totTagihan)}</div><div class="stat-sub">${tags.length} tagihan • ${scopeLabel}</div></div>
      <div class="stat masuk"><div class="stat-ico">✅</div><div class="stat-label">Terbayar</div><div class="stat-value">${fmt(totBayar)}</div><div class="stat-sub">${persen}% dari total tagihan</div></div>
      <div class="stat keluar"><div class="stat-ico">⏳</div><div class="stat-label">Belum Dibayar</div><div class="stat-value">${fmt(totSisa)}</div><div class="stat-sub">${belumTagihan} tagihan • ${belumSantri} santri ditampilkan</div></div>
      <div class="stat"><div class="stat-ico">👥</div><div class="stat-label">Santri Ditampilkan</div><div class="stat-value">${rows.length}</div><div class="stat-sub">dari ${santri.length} terdaftar</div></div>
    </div>

    <div class="card card-pad mt rc-info">
      <span>ℹ️ Sel <span class="rc-lunas">hijau</span> = santri sudah bayar (terisi nominal) · Sel <span class="rc-belum">merah</span> = tagihan belum dibayar → <strong>otomatis muncul di daftar Entry Kas Jurnal Kas</strong> (bisa dicentang banyak sekaligus)</span>
      ${totSisa > 0
        ? `<button class="btn btn-primary" id="rk-jurnal">➕ Entry Kas (${belumTagihan} tagihan)</button>`
        : '<span class="badge lunas" style="margin-left:auto">Semua tagihan lunas ✓</span>'}
    </div>

    <div class="filters card card-pad mt">
      <div class="field"><label>Periode</label><select id="r-periode">
        <option value="kumulatif" ${f.periode === 'kumulatif' ? 'selected' : ''}>Kumulatif s/d ${periodeLabel(thisMonth())}</option>
        ${bulanOpts.map(p => `<option value="${p}" ${f.periode === p ? 'selected' : ''}>${periodeLabel(p)}</option>`).join('')}
        <option value="semua" ${f.periode === 'semua' ? 'selected' : ''}>Semua periode</option>
      </select></div>
      <div class="field"><label>Kelas</label><select id="r-kelas">
        <option value="semua">Semua Kelas</option>
        ${kelasUnik.map(k => `<option value="${esc(k)}" ${f.kelas === k ? 'selected' : ''}>${esc(k)}</option>`).join('')}
      </select></div>
      <div class="field"><label>Status</label><select id="r-status">
        <option value="semua" ${f.status === 'semua' ? 'selected' : ''}>Semua</option>
        <option value="belum" ${f.status === 'belum' ? 'selected' : ''}>Belum bayar</option>
        <option value="lunas" ${f.status === 'lunas' ? 'selected' : ''}>Sudah lunas</option>
        <option value="kosong" ${f.status === 'kosong' ? 'selected' : ''}>Tanpa tagihan</option>
      </select></div>
      <div class="field grow"><label>Cari santri</label><input id="r-q" value="${esc(f.q)}" placeholder="nama atau NIS…"></div>
      <button class="btn" id="r-reset">Reset</button>
      <button class="btn" id="r-csv">⤓ CSV</button>
    </div>

    <div class="card">
      <div class="card-head"><h3>Rekap Pembayaran per Santri (${rows.length})</h3><span class="muted">${scopeLabel} • geser ke samping untuk semua jenis iuran</span></div>
      <div class="table-wrap">
        ${rows.length ? `<table class="tbl-santri">
          <thead><tr>${thHtml}</tr></thead>
          <tbody>${tbody}</tbody>
          ${tfoot}
        </table>` : `<div class="empty"><div class="empty-ico">🔍</div><p>Tidak ada santri ditemukan pada filter ini.</p></div>`}
      </div>
    </div>`;

  pasangCari('r-q', () => STATE.rekap, () => pageRekap());
  ['r-periode', 'r-kelas', 'r-status'].forEach(id => $('#' + id).onchange = () => {
    STATE.rekap = { periode: $('#r-periode').value, kelas: $('#r-kelas').value, status: $('#r-status').value, q: $('#r-q').value.trim() };
    pageRekap();
  });
  $('#r-reset').onclick = () => { STATE.rekap = { periode: 'kumulatif' }; pageRekap(); };
  $('#r-csv').onclick = () => {
    const head = ['No', 'Nama', 'Kelas'].concat(showCols.map(j => j.nama)).concat(['Terbayar', 'Sisa']);
    const lines = [head.join(';')];
    rows.forEach((s, i) => {
      const rt = rowMap[s.id] || { bayar: 0, sisa: 0 };
      const cells = showCols.map(j => {
        const c = agg[s.id + '|' + j.id];
        if (!c) return '';
        return c.sisa <= 0 ? c.bayar : (c.bayar <= 0 ? 'BELUM ' + c.sisa : c.bayar + ' (sisa ' + c.sisa + ')');
      });
      lines.push([i + 1, `"${String(s.nama).replace(/"/g, '""')}"`, s.kelas].concat(cells).concat([rt.bayar, rt.sisa]).join(';'));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rekap-pembayaran-${today()}.csv`;
    a.click();
  };
  if ($('#rk-jurnal')) $('#rk-jurnal').onclick = () => {
    STATE.jurnal.arah = 'masuk';
    if ((location.hash.split('?')[0] || '') === '#/entry-jurnal') pageJurnal();
    else location.hash = '#/entry-jurnal';
  };
}

/* =========================================================
   LAPORAN
   ========================================================= */
async function pageLaporan() {
  const awal = thisMonth() + '-01';
  if (!STATE.laporan) STATE.laporan = { dari: awal, sampai: today(), jenis: 'semua' };
  const f = STATE.laporan;
  const [lap, rekap, set] = await Promise.all([
    API.get('/api/laporan?' + new URLSearchParams(f)),
    API.get('/api/laporan/iuran'),
    API.get('/api/pengaturan')
  ]);

  const km = lap.rincian_kategori;
  const masukKat = km.filter(k => k.jenis === 'masuk');
  const keluarKat = km.filter(k => k.jenis === 'keluar');

  const rowKat = (k) => `<tr>
    <td><span class="kat-dot" style="background:${k.warna}"></span>${esc(k.kategori)}</td>
    <td class="num">${k.jumlah_item}</td>
    <td class="num">${k.jenis === 'masuk' ? '+' : '−'} ${fmt(k.jumlah)}</td>
  </tr>`;

  $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>LAPORAN KEUANGAN</strong> — Periode ${tglLabel(lap.periode.dari)} s/d ${tglLabel(lap.periode.sampai)} (TA ${esc(set.tahun_ajaran)})</p>
    </div>

    <div class="filters card card-pad">
      <div class="field"><label>Dari</label><input type="date" id="l-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="l-sampai" value="${f.sampai}"></div>
      <div class="field"><label>Jenis</label><select id="l-jenis">
        <option value="semua">Semua</option>
        <option value="masuk" ${f.jenis === 'masuk' ? 'selected' : ''}>Pemasukan</option>
        <option value="keluar" ${f.jenis === 'keluar' ? 'selected' : ''}>Pengeluaran</option>
      </select></div>
      <button class="btn" id="l-bulan">📅 Bulan Ini</button>
      <button class="btn" id="l-tahun">📆 Tahun Ini</button>
      <button class="btn" id="l-ke-cetak" title="Sebelas jenis laporan resmi siap cetak — berkop &amp; tanda tangan">🖨️ Laporan Cetak…</button>
      <button class="btn" onclick="window.print()">🖨️ Cetak / PDF</button>
      <button class="btn" id="l-csv">⬇ CSV</button>
    </div>

    <div class="grid grid-4">
      <div class="stat masuk"><div class="stat-ico">📈</div><div class="stat-label">Pemasukan</div><div class="stat-value">${fmt(lap.ringkas.masuk)}</div></div>
      <div class="stat keluar"><div class="stat-ico">📉</div><div class="stat-label">Pengeluaran</div><div class="stat-value">${fmt(lap.ringkas.keluar)}</div></div>
      <div class="stat saldo"><div class="stat-ico">💰</div><div class="stat-label">Selisih (Arus Kas)</div><div class="stat-value ${lap.ringkas.selisih >= 0 ? 'pos' : 'neg'}">${fmt(lap.ringkas.selisih)}</div></div>
      <div class="stat"><div class="stat-ico">🧮</div><div class="stat-label">Jumlah Transaksi</div><div class="stat-value">${lap.ringkas.jumlah_transaksi}</div></div>
    </div>

    <div class="grid grid-2 mt">
      <div class="card">
        <div class="card-head"><h3>📈 Rekap Pemasukan per Kategori</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Kategori</th><th class="num">Item</th><th class="num">Jumlah</th></tr></thead>
          <tbody>${masukKat.length ? masukKat.map(rowKat).join('') : '<tr><td colspan="3" class="muted">—</td></tr>'}</tbody>
          <tfoot><tr style="background:var(--surface-2)"><td><strong>Total</strong></td><td></td><td class="num pos"><strong>${fmt(masukKat.reduce((a, k) => a + k.jumlah, 0))}</strong></td></tr></tfoot>
        </table></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>📉 Rekap Pengeluaran per Kategori</h3></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Kategori</th><th class="num">Item</th><th class="num">Jumlah</th></tr></thead>
          <tbody>${keluarKat.length ? keluarKat.map(rowKat).join('') : '<tr><td colspan="3" class="muted">—</td></tr>'}</tbody>
          <tfoot><tr style="background:var(--surface-2)"><td><strong>Total</strong></td><td></td><td class="num neg"><strong>${fmt(keluarKat.reduce((a, k) => a + k.jumlah, 0))}</strong></td></tr></tfoot>
        </table></div>
      </div>
    </div>

    <div class="card mt">
      <div class="card-head"><h3>Rincian Transaksi (${lap.transaksi.length})</h3></div>
      <div class="table-wrap">
        ${lap.transaksi.length ? `<table>
          <thead><tr><th>Tanggal</th><th>Keterangan</th><th>Kategori</th><th class="num">Masuk</th><th class="num">Keluar</th></tr></thead>
          <tbody>${lap.transaksi.map(t => `<tr>
            <td class="nowrap">${tglLabel(t.tanggal)}</td>
            <td>${esc(t.keterangan || '-')}</td>
            <td><span class="kat-dot" style="background:${t.warna}"></span>${esc(t.kategori)}</td>
            <td class="num pos">${t.jenis === 'masuk' ? fmt(t.jumlah) : ''}</td>
            <td class="num neg">${t.jenis === 'keluar' ? fmt(t.jumlah) : ''}</td>
          </tr>`).join('')}</tbody>
          <tfoot><tr style="background:var(--surface-2)"><td colspan="3"><strong>Selisih Periode</strong></td>
            <td class="num pos"><strong>${fmt(lap.ringkas.masuk)}</strong></td>
            <td class="num neg"><strong>${fmt(lap.ringkas.keluar)}</strong></td></tr></tfoot>
        </table>` : `<div class="empty"><div class="empty-ico">📊</div><p>Tidak ada transaksi pada periode ini.</p></div>`}
      </div>
    </div>

    <div class="card mt">
      <div class="card-head"><h3>🧾 Rekap Iuran per Periode</h3></div>
      <div class="table-wrap" id="iuranRekap"></div>
    </div>`;

  $('#iuranRekap').innerHTML = rekap.length ? `<table>
    <thead><tr><th>Periode</th><th class="num">Tagihan</th><th class="num">Terkumpul</th><th class="num">Sisa</th><th>Progress</th><th>Lunas</th></tr></thead>
    <tbody>${rekap.map(r => {
      const p = r.total ? Math.round(r.terkumpul / r.total * 100) : 0;
      return `<tr><td><strong>${periodeLabel(r.periode)}</strong></td>
        <td class="num">${fmt(r.total)}</td><td class="num pos">${fmt(r.terkumpul)}</td><td class="num neg">${fmt(r.sisa)}</td>
        <td style="min-width:120px"><div class="progress"><span style="width:${p}%"></span></div></td>
        <td><span class="badge ${p === 100 ? 'lunas' : p > 0 ? 'sebagian' : 'belum'}">${r.lunas}/${r.jumlah_tagihan}</span></td></tr>`;
    }).join('')}</tbody></table>` : `<div class="empty"><p>Belum ada data iuran.</p></div>`;

  const apply = () => {
    STATE.laporan = { dari: $('#l-dari').value, sampai: $('#l-sampai').value, jenis: $('#l-jenis').value };
    pageLaporan();
  };
  ['l-dari', 'l-sampai', 'l-jenis'].forEach(id => $('#' + id).onchange = apply);
  $('#l-bulan').onclick = () => { STATE.laporan = { dari: awal, sampai: today(), jenis: 'semua' }; pageLaporan(); };
  $('#l-tahun').onclick = () => { STATE.laporan = { dari: `${tahunAktif()}-01-01`, sampai: today(), jenis: 'semua' }; pageLaporan(); };
  $('#l-ke-cetak').onclick = () => { location.hash = '#/laporan-cetak'; };
  $('#l-csv').onclick = () => exportCsv(lap.transaksi);
}

/* =========================================================
   CETAK LAPORAN — 11 jenis laporan siap cetak
   format resmi: kop pesantren, judul periode, tabel, tanda tangan
   ========================================================= */
const lp2 = (n) => angkaKw(n);                                    /* 1.234.500,00 */
const lp0 = (n) => (Number(n) || 0).toLocaleString('id-ID');       /* 1.234.500 */
const lpZ = (n) => (Number(n) ? angkaKw(n) : '–');                 /* nol → strip */
const absUrl = (u) => { try { return new URL(String(u), location.href).href; } catch (e) { return String(u || ''); } };
const tglSebelum = (d) => { const x = new Date(String(d) + 'T00:00:00'); x.setDate(x.getDate() - 1); return x.toISOString().slice(0, 10); };

/** label periode: satu bulan penuh → "BULAN OKTOBER 2026", selainnya rentang tanggal */
function lpPeriodeTeks(dari, sampai) {
  const d = String(dari), s = String(sampai);
  if (d.slice(0, 7) === s.slice(0, 7)) {
    const akhirBulan = new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)), 0).getDate();
    if (d.slice(8) === '01' && Number(s.slice(8)) === akhirBulan) {
      return 'BULAN ' + BLN[Number(d.slice(5, 7)) - 1].toUpperCase() + ' ' + d.slice(0, 4);
    }
  }
  return 'PERIODE ' + tglPanjang(d) + ' – ' + tglPanjang(s);
}

/** keterangan transaksi format laporan cetak (Jurnal Umum & Buku Besar):
 *  masuk  → "Pemasukan  {label_tagihan|keterangan|akun} {nama}"
 *  keluar → "Pengeluaran {akun}  dari saldo {sumber_dana} ( {dibayarkan|label|keterangan} )" */
function lpKetTransaksi(x) {
  if (x.arah === 'keluar') {
    const iso = String(x.dibayarkan || x.label_tagihan || x.keterangan || '').trim();
    return 'Pengeluaran' + (x.akun ? ' ' + x.akun : '')
      + (x.sumber_dana ? '  dari saldo ' + x.sumber_dana : '')
      + (iso ? ' ( ' + iso + ' )' : '');
  }
  const kp = String(x.label_tagihan || x.keterangan || x.akun || '').trim();
  const parts = [kp, String(x.nama || '').trim()].filter(Boolean);
  return 'Pemasukan  ' + (parts.join(' ') || '–');
}

/** blok tanda tangan Mudir & Bendahara (kanan: kota + tanggal) */
function lapTtd(set, tglTtd) {
  const kotaTgl = [set.kota, tglPanjang(tglTtd)].filter(Boolean).join(', ');
  return `
  <div class="ttd">
    <div class="kiri">
      <div>Mengetahui,</div>
      <div class="jab">Mudir</div>
      <div class="ruang"></div>
      <div class="nama">${esc(set.nama_mudir || '-')}</div>
    </div>
    <div class="kanan">
      <div class="tgl">${esc(kotaTgl)}</div>
      <div class="jab">Bendahara,</div>
      <div class="ruang"></div>
      <div class="nama">${esc(set.nama_bendahara || '-')}</div>
    </div>
  </div>`;
}

/** CSS laporan cetak (TANPA @page — ukuran kertas diatur pemanggil: cetak single = F4 landscape
    default, cetak semua = halaman bernama pada CSS_KITAB). Zebra: baris ganjil putih, genap hijau
    cream — diletakkan SEBELUM aturan baris khusus (buka/tot/grp/selisih) karena spesifisitas sama
    sehingga urutan menentukan: baris khusus yang datang sesudahnya tetap menang & memakai warnanya. */
const CSS_LP = `
*, *::before, *::after { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
* { box-sizing: border-box; }
html, body { margin:0; padding:0; background:#fff; color:#111827; }
body { font-family: Arial, Helvetica, sans-serif; font-size:10.5px; line-height:1.45; }
.kop { display:flex; align-items:center; gap:14px; border-bottom:3px double #111827; padding-bottom:6px; }
.kop-side { width:66px; flex:none; display:flex; align-items:center; justify-content:center; }
.kop-side img { max-width:66px; max-height:66px; object-fit:contain; }
.kop-side span { font-weight:800; font-size:19px; letter-spacing:1px; }
.kop-txt { flex:1; text-align:center; }
.kop-txt h1 { margin:0; font-size:16px; text-transform:uppercase; letter-spacing:.5px; }
.kop-txt p { margin:2px 0 0; font-size:11px; }
h2.judul { text-align:center; font-size:14px; margin:13px 0 2px; text-transform:uppercase; letter-spacing:.7px; }
p.periode { text-align:center; margin:0 0 9px; font-size:11.5px; font-weight:700; text-transform:uppercase; }
h3.bab { font-size:11.5px; margin:13px 0 3px; text-transform:uppercase; letter-spacing:.4px; border-bottom:1.5px solid #334155; padding-bottom:2px; }
table { width:100%; border-collapse:collapse; margin-top:3px; }
thead { display: table-header-group; }
th, td { border:1px solid #64748b; padding:3px 6px; vertical-align:top; }
th { background:#eef2f7; font-size:9.3px; text-transform:uppercase; letter-spacing:.25px; text-align:center; }
td.n, th.n { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
td.c, th.c { text-align:center; }
td.wrap, th.wrap { white-space:normal; }
tr:nth-child(odd) > td { background:#ffffff; }
tr:nth-child(even) > td { background:#f1f8e9; }
tr.grp td { background:#e2e8f0; font-weight:700; }
tr.tot td { background:#f1f5f9; font-weight:700; }
tr.buka td { background:#f8fafc; font-style:italic; }
tr.selisih td { font-weight:700; }
tr.selisih.ok td { background:#ecfdf5; color:#047857; }
tr.selisih.bad td { background:#fef2f2; color:#b91c1c; }
.kosong { text-align:center; color:#94a3b8; padding:16px !important; }
table.ringkas { width:auto; min-width:60%; margin:0 auto 7px; }
table.ringkas th, table.ringkas td { padding:3px 9px; }
.sec { page-break-before: always; break-before: page; }
.sec-head { display:flex; justify-content:space-between; gap:10px; font-size:11px; margin:0 0 3px; font-weight:700; text-transform:uppercase; }
.ttd { display:flex; justify-content:space-between; margin-top:22px; page-break-inside: avoid; }
.ttd .kiri, .ttd .kanan { width:240px; text-align:center; font-size:11px; }
.ttd .tgl { text-align:right; margin-bottom:4px; }
.ttd .ruang { height:50px; }
.ttd .nama { font-weight:700; text-decoration:underline; }
.catatan { margin-top:7px; font-size:9.5px; color:#475569; font-style:italic; }
/* Jangan pisahkan Total (tfoot) dari tanda tangan: bila ttd tak muat di sisa halaman,
   seluruh ekor (TOTAL + catatan + ttd) pindah bersama ke halaman baru — bukan ttd menyendiri.
   Rantai avoid: break sebelum ttd → sebelum catatan → jatuh di peluang sebelum tfoot (auto). */
tfoot { break-after: avoid; page-break-after: avoid; }
tr.tot { break-after: avoid; page-break-after: avoid; }
.catatan { break-before: avoid; page-break-before: avoid; }
.ttd { break-before: avoid; page-break-before: avoid; }
`;

/** Isi satu laporan (kop + judul + periode + body + catatan + ttd) — dipakai cetak single & cetak semua.
    o.polos = isi saja tanpa kop/judul (kwitansi & slip sudah berkop sendiri);
    o.sembunyikanJudul = judul/periode tingkat laporan disembunyikan (Buku Besar: judulnya per akun). */
function isiLaporanHtml(o) {
  const set = o.set || {};
  if (o.polos) { return o.body || ''; }
  const logo = set.logo ? absUrl(set.logo) : '';
  const judul = o.sembunyikanJudul ? '' : `<h2 class="judul">${esc(o.judul || '')}</h2>
<p class="periode">${esc(o.periodeTeks || '')}</p>`;
  return `
<div class="kop">
  <div class="kop-side">${logo ? `<img src="${esc(logo)}" alt="Logo">` : `<span>${esc((set.logo_teks || 'PP').toUpperCase().slice(0, 3))}</span>`}</div>
  <div class="kop-txt">
    <h1>${esc(set.nama_pesantren || '')}</h1>
    <p>${esc(set.alamat || '')}</p>
    ${(set.web || set.telp) ? `<p>${[set.web, set.telp].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
  </div>
  <div class="kop-side"></div>
</div>
${judul}
${o.body || ''}
${o.catatan ? `<p class="catatan">${esc(o.catatan)}</p>` : ''}
${o.ttd === false ? '' : lapTtd(set, o.tglTtd)}`;
}

/** Dokumen HTML lengkap utk cetak single — F4 landscape margin 0,5 cm, warna tetap tercetak */
function htmlCetakLaporan(o) {
  const set = o.set || {};
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>${esc(o.judul || 'Laporan')} — ${esc(set.nama_pesantren || '')}</title>
<style>
@page { size: 330mm 215mm; margin: 0.5cm; }
</style>
<style>${CSS_LP}</style></head><body>
${isiLaporanHtml(o)}
</body></html>`;
}

/** buka jendela cetak berkop — o: {set, judul, periodeTeks, body, tglTtd, catatan, ttd, polos, sembunyikanJudul} */
function bukaCetakLaporan(o) {
  const w = window.open('', '_blank');
  if (!w) { toast('Jendela cetak diblokir browser — izinkan pop-up lalu coba lagi', 'error'); return; }
  const doc = w.document;
  doc.open();
  doc.write(htmlCetakLaporan(o));
  doc.close();
  w.focus();
  setTimeout(() => { try { w.print(); } catch (e) {} }, 400);
  toast('Membuka ' + (o.judul || 'laporan') + ' — pilih printer atau "Simpan sebagai PDF"');
}

/* ---------- 1. LAPORAN KEUANGAN — pemasukan & pengeluaran per akun ---------- */
async function lapKeuangan(dari, sampai, set, kumpul) {
  const [sa, jk, ak] = await Promise.all([
    API.get('/api/saldo-akun?' + new URLSearchParams({ dari, sampai })),
    API.get('/api/jurnal?' + new URLSearchParams({ dari, sampai, arah: 'keluar' })),
    API.get('/api/akun'),
  ]);
  const barisA = (sa.list || []).map((r, i) => `<tr>
    <td class="c">${i + 1}</td><td>${esc(r.nama)}</td>
    <td class="n">${lpZ(r.masuk)}</td><td class="n">${lpZ(r.keluar)}</td><td class="n">${lpZ(r.saldo_akhir)}</td></tr>`).join('');
  const perKel = {};
  (jk || []).forEach(x => { const a = String(x.akun || ''); perKel[a] = (perKel[a] || 0) + (Number(x.nominal) || 0); });
  let runB = 0;
  /* hanya akun pengeluaran dengan mutasi periode — akun nol membanjiri tabel dengan
     baris Saldo berjalan berulang yang tidak bermakna (beda dengan bagian A yang
     otomatis menyaring akun tanpa mutasi) */
  const barisB = (ak.pengeluaran || []).filter(nm => (perKel[nm] || 0) !== 0).map((nm, i) => {
    const v = perKel[nm] || 0;
    runB += v;
    return `<tr><td class="c">${i + 1}</td><td>${esc(nm)}</td><td class="n">${lpZ(v)}</td><td class="n">–</td><td class="n">${lpZ(runB)}</td></tr>`;
  }).join('');
  const tA = { masuk: 0, keluar: 0, akhir: 0 };
  (sa.list || []).forEach(r => { tA.masuk += Number(r.masuk) || 0; tA.keluar += Number(r.keluar) || 0; tA.akhir += Number(r.saldo_akhir) || 0; });
  const kolom = `<thead><tr><th class="c" style="width:34px">No</th><th>Keterangan</th><th class="n" style="width:120px">Debet</th><th class="n" style="width:120px">Kredit</th><th class="n" style="width:130px">Saldo</th></tr></thead>`;
  /* bagian B bukan saldo per akun (akun pengeluaran tidak punya saldo awal) —
     kolom terakhir = akumulasi pengeluaran berjalan, jadi judulnya Akumulasi */
  const kolomB = `<thead><tr><th class="c" style="width:34px">No</th><th>Keterangan</th><th class="n" style="width:120px">Debet</th><th class="n" style="width:120px">Kredit</th><th class="n" style="width:130px">Akumulasi</th></tr></thead>`;
  const body = `
    <h3 class="bab">A. Pemasukan</h3>
    <table>${kolom}
      <tbody>${barisA || `<tr><td colspan="5" class="kosong">Tidak ada data pemasukan pada periode ini.</td></tr>`}</tbody>
      <tfoot><tr class="tot"><td></td><td>Total Pemasukan</td><td class="n">${lp2(tA.masuk)}</td><td class="n">${lp2(tA.keluar)}</td><td class="n">${lp2(tA.akhir)}</td></tr></tfoot></table>
    <h3 class="bab">B. Pengeluaran</h3>
    <table>${kolomB}
      <tbody>${barisB || `<tr><td colspan="5" class="kosong">Tidak ada data pengeluaran pada periode ini.</td></tr>`}</tbody>
      <tfoot><tr class="tot"><td></td><td>Total Pengeluaran</td><td class="n">${lp2(runB)}</td><td class="n">–</td><td class="n">${lp2(runB)}</td></tr></tfoot></table>`;
  const o = { set, judul: 'LAPORAN KEUANGAN', periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai,
    catatan: 'Saldo pada bagian A = saldo akhir tiap akun pemasukan (termasuk saldo awal periode) · bagian B menampilkan akun pengeluaran dengan mutasi pada periode — Debet = pengeluaran periode, Akumulasi = jumlah berjalan pengeluaran tersebut.' };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 2. LAPORAN SALDO KEUANGAN — saldo awal/akhir + rincian per kanal ---------- */
async function lapSaldo(dari, sampai, set, kumpul) {
  const [sa, jr] = await Promise.all([
    API.get('/api/saldo-akun?' + new URLSearchParams({ dari, sampai })),
    API.get('/api/jurnal?' + new URLSearchParams({ sampai })),
  ]);
  const chan = {};
  (jr || []).forEach(x => {
    const arah = x.arah === 'keluar' ? 'keluar' : 'masuk';
    const nm = arah === 'masuk' ? String(x.akun || '') : String(x.sumber_dana || '');
    const jt = String(x.jenis_transaksi || '');
    if (!nm || ['BRI', 'BSI', 'BPD'].indexOf(jt) < 0) return;
    if (!chan[nm]) chan[nm] = { BRI: 0, BSI: 0, BPD: 0 };
    chan[nm][jt] += (arah === 'masuk' ? 1 : -1) * (Number(x.nominal) || 0);
  });
  const z = (v) => (Number(v) ? lp0(v) : '0');
  /* dua bagian seperti format laporan:
     atas  = akun biasa (pondok)                        → baris Total
     bawah = kas khusus (uang saku / tabungan / tagihan lain — uang santri, BUKAN kas fisik)
                                                       → baris Saldo = gabungan kedua bagian
     kolom Cash = Total − tiga bank untuk SEMUA baris (kas khusus tidak punya kolom sendiri) */
  const KK_NAMA = ['Uang Saku', 'Tabungan', 'Tagihan Lain-lain'];
  const mkT = () => ({ sa: 0, d: 0, k: 0, tot: 0, bri: 0, bsi: 0, bpd: 0, cash: 0 });
  const tA = mkT(), tB = mkT();
  const barisA = [], barisB = [];
  let no = 0;
  (sa.list || []).forEach(r => {
    const c = chan[r.nama] || { BRI: 0, BSI: 0, BPD: 0 };
    const tot = Number(r.saldo_akhir) || 0;
    const bank = c.BRI + c.BSI + c.BPD;
    const cash = tot - bank;
    const isKK = KK_NAMA.indexOf(String(r.nama)) >= 0;
    const t = isKK ? tB : tA;
    t.sa += Number(r.saldo_awal) || 0; t.d += Number(r.masuk) || 0; t.k += Number(r.keluar) || 0;
    t.tot += tot; t.bri += c.BRI; t.bsi += c.BSI; t.bpd += c.BPD; t.cash += cash;
    no++;
    (isKK ? barisB : barisA).push(`<tr><td class="c">${no}</td><td>${esc(r.nama)}</td>
      <td class="n">${z(r.saldo_awal)}</td><td class="n">${z(r.masuk)}</td><td class="n">${z(r.keluar)}</td><td class="n"><strong>${z(tot)}</strong></td>
      <td class="n">${z(c.BRI)}</td><td class="n">${z(c.BSI)}</td><td class="n">${z(c.BPD)}</td><td class="n">${z(cash)}</td><td class="n">${z(tot)}</td></tr>`);
  });
  const rowTot = (label, t) => `<tr class="tot"><td></td><td>${label}</td>
      <td class="n">${z(t.sa)}</td><td class="n">${z(t.d)}</td><td class="n">${z(t.k)}</td><td class="n"><strong>${z(t.tot)}</strong></td>
      <td class="n">${z(t.bri)}</td><td class="n">${z(t.bsi)}</td><td class="n">${z(t.bpd)}</td><td class="n">${z(t.cash)}</td><td class="n">${z(t.tot)}</td></tr>`;
  const isi = [];
  if (barisA.length) { isi.push(barisA.join(''), rowTot('Total', tA)); }
  if (barisB.length) {
    isi.push(barisB.join(''));
    const tG = mkT();
    Object.keys(tG).forEach(k => { tG[k] = tA[k] + tB[k]; });
    isi.push(rowTot('Saldo', tG));
  }
  const body = `
    <table><thead><tr>
      <th class="c" style="width:30px">No</th><th>Keterangan</th>
      <th class="n">Saldo Awal</th><th class="n">Debet</th><th class="n">Kredit</th><th class="n">Total</th>
      <th class="n">BRI</th><th class="n">BSI</th><th class="n">BPD</th><th class="n">Cash</th><th class="n">Total</th>
    </tr></thead>
    <tbody>${isi.join('') || `<tr><td colspan="11" class="kosong">Tidak ada data saldo pada periode ini.</td></tr>`}</tbody></table>`;
  const o = { set, judul: 'LAPORAN SALDO KEUANGAN', periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai,
    catatan: 'Dua bagian: atas = akun biasa (pondok) diakhiri baris Total; bawah = kas khusus (uang saku, tabungan & tagihan lain — uang santri, bukan kas fisik) diakhiri baris Saldo (gabungan kedua bagian) · kolom Cash = Total − tiga bank · dihitung dari seluruh transaksi s/d tanggal akhir periode.' };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 3. LAPORAN SALDO HUTANG — per kreditur ---------- */
async function lapHutang(dari, sampai, set, kumpul) {
  const [rNow, rAwal] = await Promise.all([
    API.get('/api/kreditur?' + new URLSearchParams({ dari, sampai })),
    API.get('/api/kreditur?' + new URLSearchParams({ sampai: tglSebelum(dari) })),
  ]);
  const awalMap = {};
  (rAwal.list || []).forEach(k => { awalMap[String(k.id).toLowerCase() + '|' + String(k.nama).toLowerCase()] = Number(k.sisa) || 0; });
  const awalTanpa = {};
  (rAwal.tanpa || []).forEach(k => { awalTanpa[String(k.nama).toLowerCase()] = (Number(k.masuk) || 0) - (Number(k.keluar) || 0); });
  const riwayat = rNow.riwayat || [];
  const baris = [];
  const tot = { awal: 0, d: 0, k: 0, akhir: 0 };
  const push = (nama, awal, d, k, jmlKel) => {
    const akhir = awal - d + k;
    tot.awal += awal; tot.d += d; tot.k += k; tot.akhir += akhir;
    const angs = jmlKel > 0 ? d / jmlKel : 0;
    baris.push(`<tr><td class="c">${baris.length + 1}</td><td>${esc(nama)}</td>
      <td class="n">${angs ? lp2(angs) : '–'}</td>
      <td class="n">${lpZ(awal)}</td><td class="n">${lpZ(d)}</td><td class="n">${lpZ(k)}</td><td class="n">${lpZ(akhir)}</td></tr>`);
  };
  (rNow.list || []).forEach(k => {
    const awal = awalMap[String(k.id).toLowerCase() + '|' + String(k.nama).toLowerCase()] || 0;
    const jmlKel = riwayat.filter(r => r.arah === 'keluar' && String(r.kreditur_id) === String(k.id)).length;
    push(k.nama, awal, Number(k.total_keluar) || 0, Number(k.total_masuk) || 0, jmlKel);
  });
  (rNow.tanpa || []).forEach(k => {
    const kn = String(k.nama).toLowerCase();
    const jmlKel = riwayat.filter(r => r.arah === 'keluar' && String(r.kreditur || '').toLowerCase() === kn).length;
    push(k.nama, awalTanpa[kn] || 0, Number(k.keluar) || 0, Number(k.masuk) || 0, jmlKel);
  });
  const body = `
    <table><thead><tr>
      <th class="c" style="width:40px">No</th><th>Jenis Hutang</th><th class="n">Besaran Angsuran</th>
      <th class="n">Saldo Awal</th><th class="n">Debet (Rp)</th><th class="n">Kredit (Rp)</th><th class="n">Saldo Akhir (Rp)</th>
    </tr></thead>
    <tbody>${baris.join('') || `<tr><td colspan="7" class="kosong">Tidak ada data hutang pada periode ini.</td></tr>`}</tbody>
    <tfoot><tr class="tot"><td></td><td>Total</td><td></td>
      <td class="n">${lp2(tot.awal)}</td><td class="n">${lp2(tot.d)}</td><td class="n">${lp2(tot.k)}</td><td class="n">${lp2(tot.akhir)}</td></tr></tfoot></table>`;
  const o = { set, judul: 'LAPORAN SALDO HUTANG', periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai,
    catatan: 'Debet = angsuran/hutang yang dibayar pada periode · Kredit = penambahan hutang baru · Saldo Akhir = Saldo Awal − Debet + Kredit · Besaran Angsuran = rata-rata angsuran per transaksi.' };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 4. JURNAL UMUM — DUA MENU: Kas Pondok & Kas Khusus ----------
   sisi 'pondok' = transaksi di luar kas khusus · sisi 'khusus' = transaksi uang santri
   saldo awal per sisi dari p=saldo-akun · ringkas kanal = JUMLAH PEMASUKAN per kanal ·
   transaksi keluar: kolom kanal & Debet dikosongkan — nominal hanya di Kredit */
async function lapJurnalUmum(dari, sampai, set, sisi, kumpul) {
  sisi = (sisi === 'khusus') ? 'khusus' : 'pondok';
  const [jr, sa] = await Promise.all([
    API.get('/api/jurnal?' + new URLSearchParams({ sampai })),
    API.get('/api/saldo-akun?' + new URLSearchParams({ dari, sampai })),
  ]);
  /* nama akun kas khusus — pola kanonis sama dgn Laporan Saldo & saldo-akun server */
  const KK = Object.values(MUTASI_CFG).map(c => String(c.akun).toLowerCase());
  const isKK = (nama) => KK.indexOf(String(nama || '').trim().toLowerCase()) >= 0;
  /* saldo awal sisi ini = Σ saldo_awal akun pemasukan pada sisi tsb (riwayat sebelum dari +
     saldo awal manual + saldo awal kas khusus per santri — sudah dihitung server) */
  const listSa = (sa && sa.list) || [];
  const saldoAwal = listSa.reduce((a, r) =>
    a + ((isKK(r.nama) === (sisi === 'khusus')) ? (Number(r.saldo_awal) || 0) : 0), 0);
  /* baris periode — klasifikasi identik dgn saldo-akun: masuk → akun, keluar → sumber dana;
     baris tanpa akun/sumber juga dilewati server (tidak masuk saldo-akun) */
  const periode = (jr || []).filter(x => String(x.tanggal) >= dari).reverse().filter(x => {
    const akunX = (x.arah === 'keluar') ? x.sumber_dana : x.akun;
    if (!String(akunX || '').trim()) { return false; }
    return (sisi === 'khusus') === isKK(akunX);
  });
  const chM = { BRI: 0, BSI: 0, BPD: 0 };
  let tMasuk = 0, tKeluar = 0;
  periode.forEach(x => {
    const n = Number(x.nominal) || 0;
    if (x.arah === 'keluar') { tKeluar += n; return; }
    tMasuk += n;
    const jt = String(x.jenis_transaksi || '');
    /* ringkas kanal = jumlah PEMASUKAN tiap kanal → BRI + BSI + BPD + Cash = Pemasukan */
    if (chM[jt] !== undefined) { chM[jt] += n; }
  });
  const cashM = tMasuk - (chM.BRI + chM.BSI + chM.BPD);
  const saldoAkhir = saldoAwal + tMasuk - tKeluar;
  let run = saldoAwal;
  const baris = periode.map(x => {
    const n = Number(x.nominal) || 0;
    const keluar = x.arah === 'keluar';
    run += keluar ? -n : n;
    const kol = { BRI: '', BSI: '', BPD: '', Cas: '' };
    if (!keluar) {
      const jt = String(x.jenis_transaksi || '');
      const kanal = (jt === 'BRI' || jt === 'BSI' || jt === 'BPD') ? jt : 'Cas';
      kol[kanal] = lp2(n);
    }
    const no = keluar ? (x.no_bkk || '') : (x.no_bkm || '');
    const ket = lpKetTransaksi(x);
    return `<tr>
      <td class="c nowrap">${tglLabel(x.tanggal)}</td>
      <td class="c">${esc(no || '–')}</td>
      <td>${esc(ket)}</td>
      <td class="n">${kol.BRI}</td><td class="n">${kol.BSI}</td><td class="n">${kol.BPD}</td><td class="n">${kol.Cas}</td>
      <td class="n">${keluar ? '' : lp2(n)}</td>
      <td class="n">${keluar ? lp2(n) : ''}</td>
      <td class="n">${lp2(run)}</td></tr>`;
  }).join('');
  const judul = sisi === 'khusus' ? 'JURNAL UMUM KAS KHUSUS' : 'JURNAL UMUM KAS PONDOK';
  const body = `
<style>
.jum thead th { background:#4CAF50; color:#fff; border-color:#3d8b40; }
.jum tbody tr:nth-child(even) td { background:#F1F8E9; }
.jum tr.buka td { background:#E8F5E9; }
.jum tfoot tr.tot td { background:#DDEFD8; }
</style>
<div class="jum">
    <table class="ringkas"><thead><tr><th>BRI</th><th>BSI</th><th>BPD</th><th>Cash</th><th>Pemasukan</th><th>Pengeluaran</th><th>Saldo Awal</th><th>Saldo Akhir</th></tr></thead>
    <tbody><tr>
      <td class="n">${lp2(chM.BRI)}</td><td class="n">${lp2(chM.BSI)}</td><td class="n">${lp2(chM.BPD)}</td><td class="n">${lp2(cashM)}</td>
      <td class="n">${lp2(tMasuk)}</td><td class="n">${lp2(tKeluar)}</td><td class="n">${lp2(saldoAwal)}</td><td class="n">${lp2(saldoAkhir)}</td>
    </tr></tbody></table>
    <table><thead>
      <tr><th rowspan="2" class="c">Tanggal</th><th rowspan="2" class="c">NK</th><th rowspan="2">Keterangan Transaksi</th>
        <th colspan="5" class="c">Debet (Rp)</th><th rowspan="2" class="n">Kredit (Rp)</th><th rowspan="2" class="n">Saldo (Rp)</th></tr>
      <tr><th class="n">BRI</th><th class="n">BSI</th><th class="n">BPD</th><th class="n">Cash</th><th class="n">Total</th></tr>
    </thead>
    <tbody><tr class="buka"><td colspan="9">Saldo Awal Periode</td><td class="n">${lp2(saldoAwal)}</td></tr>
    ${baris || `<tr><td colspan="10" class="kosong">Tidak ada transaksi pada periode ini.</td></tr>`}</tbody>
    <tfoot><tr class="tot"><td colspan="7">Total Periode</td><td class="n">${lp2(tMasuk)}</td><td class="n">${lp2(tKeluar)}</td><td class="n">${lp2(saldoAkhir)}</td></tr></tfoot></table>
</div>`;
  const o = { set, judul, periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 5. REKAP PEMBAYARAN SANTRI — santri × jenis iuran ---------- */
async function lapRekapSantri(dari, sampai, set, kumpul) {
  const [santri, jenis, tags] = await Promise.all([
    API.get('/api/santri'),
    API.get('/api/jenis-tagihan'),
    API.get('/api/tagihan'),
  ]);
  const pAwal = String(dari).slice(0, 7), pAkhir = String(sampai).slice(0, 7);
  let tf = (tags || []).filter(t => String(t.periode) >= pAwal && String(t.periode) <= pAkhir);
  let catatan = '';
  if (!tf.length) { tf = tags || []; catatan = 'Tidak ada tagihan pada periode terpilih — menampilkan seluruh tagihan (kumulatif).'; }
  const agg = {}, colTot = {}, sIds = {};
  tf.forEach(t => {
    const k = t.santri_id + '|' + t.jenis_id;
    const byr = Number(t.total_bayar) || 0;
    agg[k] = (agg[k] || 0) + byr;
    colTot[t.jenis_id] = (colTot[t.jenis_id] || 0) + byr;
    sIds[t.santri_id] = 1;
  });
  const cols = (jenis || []).filter(j => colTot[j.id] !== undefined);
  const useCols = cols.length ? cols : (jenis || []);
  const rows = (santri || []).filter(s => sIds[s.id])
    .sort((a, b) => String(a.kelas).localeCompare(String(b.kelas)) || String(a.nama).localeCompare(String(b.nama)));
  const baris = rows.map((s, i) => `
    <tr><td class="c">${i + 1}</td><td class="c">${esc(s.nis || '')}</td><td>${esc(s.nama)}</td>
    ${useCols.map(j => `<td class="n">${lp0(agg[s.id + '|' + j.id] || 0)}</td>`).join('')}</tr>`).join('');
  const body = `
    <table><thead><tr><th class="c" style="width:30px">No</th><th class="c" style="width:70px">Kode</th><th class="wrap">Nama</th>
    ${useCols.map(j => `<th class="n wrap">${esc(j.nama)}</th>`).join('')}</tr></thead>
    <tbody>${baris || `<tr><td colspan="${3 + useCols.length}" class="kosong">Tidak ada data tagihan santri pada periode ini.</td></tr>`}</tbody>
    <tfoot><tr class="tot"><td></td><td></td><td>Total</td>${useCols.map(j => `<td class="n">${lp0(colTot[j.id] || 0)}</td>`).join('')}</tr></tfoot></table>`;
  const o = { set, judul: 'REKAP PEMBAYARAN SANTRI', periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai, catatan };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 6. BUKU BESAR — per akun pemasukan & pengeluaran ---------- */
async function lapBukuBesar(dari, sampai, set, kumpul) {
  const [jr, sa, ak] = await Promise.all([
    API.get('/api/jurnal?' + new URLSearchParams({ sampai })),
    API.get('/api/saldo-akun?' + new URLSearchParams({ dari, sampai })),
    API.get('/api/akun'),
  ]);
  const semua = jr || [];
  const sebelum = semua.filter(x => String(x.tanggal) < dari);
  const periode = semua.filter(x => String(x.tanggal) >= dari);
  const urut = (arr) => arr.slice().sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || String(a.id || '').localeCompare(String(b.id || '')));
  const sec = [];

  /* bagian akun pemasukan (dari saldo-akun) — mutasi = masuk(Debet) & tarik(Kredit) */
  const daftarMasuk = (sa.list || []).filter(r => Number(r.masuk) || Number(r.keluar) || Number(r.saldo_awal));
  daftarMasuk.forEach(r => {
    const nm = String(r.nama);
    const eD = urut(periode.filter(x => x.arah !== 'keluar' && String(x.akun || '') === nm)).map(x => ({ x, t: 'd' }));
    const eK = urut(periode.filter(x => x.arah === 'keluar' && String(x.sumber_dana || '') === nm)).map(x => ({ x, t: 'k' }));
    const gabung = eD.concat(eK).sort((a, b) => String(a.x.tanggal).localeCompare(String(b.x.tanggal)));
    let run = Number(r.saldo_awal) || 0;
    let tD = 0, tK = 0;
    const baris = [`<tr class="buka"><td colspan="3">Saldo Awal</td><td></td><td></td><td class="n">${lp2(run)}</td></tr>`];
    gabung.forEach(({ x, t }) => {
      const n = Number(x.nominal) || 0;
      const no = x.arah === 'keluar' ? (x.no_bkk || '') : (x.no_bkm || '');
      const ket = lpKetTransaksi(x);
      if (t === 'd') { run += n; tD += n; } else { run -= n; tK += n; }
      baris.push(`<tr><td class="c nowrap">${tglLabel(x.tanggal)}</td><td class="c">${esc(no || '–')}</td><td>${esc(ket)}</td>
        <td class="n">${t === 'd' ? lp2(n) : ''}</td><td class="n">${t === 'k' ? lp2(n) : ''}</td><td class="n">${lp2(run)}</td></tr>`);
    });
    if (!gabung.length && !Number(r.saldo_awal)) return;
    sec.push({ nm, baris, tD, tK, run });
  });

  /* bagian akun pengeluaran — mutasi = keluar(Debet) terhadap akun biaya */
  const perKel = {}, perKelAwal = {};
  periode.forEach(x => { if (x.arah === 'keluar') { const a = String(x.akun || ''); perKel[a] = (perKel[a] || 0) + (Number(x.nominal) || 0); } });
  sebelum.forEach(x => { if (x.arah === 'keluar') { const a = String(x.akun || ''); perKelAwal[a] = (perKelAwal[a] || 0) + (Number(x.nominal) || 0); } });
  (ak.pengeluaran || []).forEach(nm => {
    if (!perKel[nm] && !perKelAwal[nm]) return;
    const eD = urut(periode.filter(x => x.arah === 'keluar' && String(x.akun || '') === nm));
    let run = Number(perKelAwal[nm]) || 0;
    let tD = 0;
    const baris = [`<tr class="buka"><td colspan="3">Saldo Awal</td><td></td><td></td><td class="n">${lp2(run)}</td></tr>`];
    eD.forEach(x => {
      const n = Number(x.nominal) || 0;
      run += n; tD += n;
      const ket = lpKetTransaksi(x);
      baris.push(`<tr><td class="c nowrap">${tglLabel(x.tanggal)}</td><td class="c">${esc(x.no_bkk || '–')}</td><td>${esc(ket)}</td>
        <td class="n">${lp2(n)}</td><td></td><td class="n">${lp2(run)}</td></tr>`);
    });
    sec.push({ nm, baris, tD, tK: 0, run });
  });

  /* judul & periode per akun — tiap lembar akun berdiri sendiri (kop hanya di halaman pertama) */
  const periodeTeks = lpPeriodeTeks(dari, sampai);
  const lembar = sec.map((s, i) => `
    <div${i ? ' class="sec"' : ''}>
      <h2 class="judul">BUKU BESAR — ${esc(s.nm)}</h2>
      <p class="periode">${esc(periodeTeks)}</p>
      <div class="sec-head"><span>No Akun : ${i + 1}</span><span>Nama Akun : ${esc(s.nm)}</span></div>
      <table><thead><tr><th class="c">Tanggal</th><th class="c">No Kwitansi</th><th>Jenis Transaksi</th><th class="n">Debet (Rp)</th><th class="n">Kredit (Rp)</th><th class="n">Saldo (Rp)</th></tr></thead>
      <tbody>${s.baris.join('')}</tbody>
      <tfoot><tr class="tot"><td colspan="3">TOTAL</td><td class="n">${lp2(s.tD)}</td><td class="n">${lp2(s.tK)}</td><td class="n">${lp2(s.run)}</td></tr></tfoot></table>
      ${lapTtd(set, sampai)}
    </div>`).join('');
  const body = lembar || `<p class="catatan">Tidak ada mutasi akun pada periode ini.</p>`;
  const o = { set, judul: 'BUKU BESAR', periodeTeks, body, tglTtd: sampai, ttd: false,
    sembunyikanJudul: sec.length > 0,
    catatan: 'Bagian akun pemasukan: Debet = pemasukan, Kredit = pengeluaran dari akun tersebut · bagian akun pengeluaran: Debet = beban periode.' };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- 7/9. JURNAL KAS MASUK & KELUAR ---------- */
async function lapJurnalKas(dari, sampai, set, arah, kumpul) {
  const jr = await API.get('/api/jurnal?' + new URLSearchParams({ sampai }));
  const sebelum = (jr || []).filter(x => String(x.tanggal) < dari);
  const saldoAwal = sebelum.reduce((a, x) => a + (x.arah === 'keluar' ? -1 : 1) * (Number(x.nominal) || 0), 0);
  /* kolom Saldo = saldo awal + akumulasi PEMASUKAN saja (uang keluar TIDAK mengurangi) —
     tidak pernah minus walau saldo kas riil negatif (dasar pemilihan user: hanya uang masuk);
     baris yang ditampilkan tetap hanya transaksi arah laporan ini */
  const periode = (jr || []).filter(x => String(x.tanggal) >= dari).reverse();
  const run0 = Math.max(0, saldoAwal);
  let run = run0, total = 0;
  const baris = [];
  periode.forEach(x => {
    const n = Number(x.nominal) || 0;
    if (x.arah !== 'keluar') { run += n; }
    if ((x.arah === 'keluar') !== (arah === 'keluar')) return;
    total += n;
    const no = arah === 'keluar' ? (x.no_bkk || '') : (x.no_bkm || '');
    const ket = x.label_tagihan || x.keterangan || [x.nama, x.akun].filter(Boolean).join(' — ') || '–';
    baris.push(`<tr><td class="c nowrap">${tglLabel(x.tanggal)}</td><td class="c">${esc(no || '–')}</td><td>${esc(ket)}</td>
      <td class="c">${esc(x.jenis_transaksi || '-')}</td><td class="n">${lp2(n)}</td><td class="n">${lp2(run)}</td></tr>`);
  });
  const judul = arah === 'keluar' ? 'JURNAL KAS KELUAR' : 'JURNAL KAS MASUK';
  const body = `
    <table><thead><tr>
      <th class="c">Tanggal</th><th class="c">${arah === 'keluar' ? 'No. BKK' : 'No. BKM'}</th><th>Keterangan</th><th class="c">Jenis</th>
      <th class="n">${arah === 'keluar' ? 'Kredit (Rp)' : 'Debet (Rp)'}</th><th class="n">Saldo (Rp)</th>
    </tr></thead>
    <tbody><tr class="buka"><td colspan="5">Saldo Awal Periode</td><td class="n">${lp2(run0)}</td></tr>
    ${baris.length ? baris.join('') : `<tr><td colspan="6" class="kosong">Tidak ada transaksi kas ${arah} pada periode ini.</td></tr>`}</tbody>
    <tfoot><tr class="tot"><td colspan="4">Total Kas ${arah === 'keluar' ? 'Keluar' : 'Masuk'} Periode</td><td class="n">${lp2(total)}</td><td class="n">${lp2(run)}</td></tr></tfoot></table>`;
  const o = { set, judul, periodeTeks: lpPeriodeTeks(dari, sampai), body, tglTtd: sampai,
    catatan: 'Kolom Saldo = saldo awal periode (dibulatkan tidak kurang dari 0) + akumulasi PEMASUKAN s/d tanggal transaksi — pengeluaran tidak mengurangi sehingga tidak pernah minus · baris hanya memuat transaksi arah laporan ini · Total = total transaksi arah ini.' };
  return kumpul ? o : bukaCetakLaporan(o);
}

/* ---------- KWITANSI KAS — kumpulan dokumen kwitansi per halaman (arah: masuk = BKM, keluar = BKK) ---------- */
/** Layout 3 kwitansi per halaman (TANPA @page — ukuran kertas ditentukan pemanggil: single =
    KW3_CSS potrait, cetak semua = halaman bernama kit-dok pada CSS_KITAB) */
const KW3_LAYOUT = `
*, *::before, *::after { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
html, body { margin:0; padding:0; background:#fff; }
.kw3-hal { display:flex; flex-direction:column; height:319mm; width:205mm; margin:0 auto; page-break-after: always; break-after: page;
  page-break-inside: avoid; break-inside: avoid; }
.kw3-hal:last-child { page-break-after: auto; break-after: auto; }
.kw3-slot { flex:1 1 0; min-height:0; overflow:hidden; position:relative; }
.kw3-slot .kw-receipt, .kw3-slot .kw-doc { transform-origin: top left; border-radius:0; margin:0; }
`;

/** CSS cetak 3 kwitansi per halaman — F4 potrait margin 0,5 cm, warna tetap; 1 lembar = tepat 3 kwitansi */
const KW3_CSS = `
@page { size: 215mm 330mm; margin: 0.5cm; }
${KW3_LAYOUT}`;

/** Cari lebar tata letak W terbaik agar tinggi visual h(W)·(sw/W) mendekati tinggi slot sh.
    Tinggi content berpangkat langkah (reflow baris) sehingga titik-tetap bisa berayun tanpa
    pernah menyentuh target — pemindaian kasar lalu halus memilih galat terkecil; saat galat
    positif (lebih tinggi = terpotong) & negatif (celah) sama besarnya, pilih celah — jangan
    memotong konten. Mengembalikan { w, s } dengan s = sw/w agar LEBAR VISUAL persis sw. */
function fitScan(el, sw, sh) {
  el.style.maxWidth = 'none';
  const wMin = Math.max(40, sw * 0.35), wMax = sw * 2.6;
  const kasar = (wMax - wMin) / 240;
  let best = { w: Math.round(sw), err: Infinity };
  const uji = (w) => {
    const wr = Math.round(w);
    el.style.width = wr + 'px';
    const h = el.offsetHeight;
    if (!h) return;
    const err = h * sw / wr - sh;
    const ambil = Math.abs(err) < Math.abs(best.err)
      || (Math.abs(Math.abs(err) - Math.abs(best.err)) < 0.01 && err < 0 && best.err > 0);
    if (ambil) best = { w: wr, err };
  };
  for (let w = wMin; w <= wMax; w += kasar) uji(w);
  const a = Math.max(wMin, best.w - kasar), b = Math.min(wMax, best.w + kasar);
  for (let w = a; w <= b; w += 0.5) uji(w);
  el.style.width = best.w + 'px';
  return { w: best.w, s: sw / best.w };
}

/** Paksa muat 3 kwitansi tiap halaman: skala tiap kwitansi (transform) agar pas memenuhi slot-nya */
function fitKwitansi3(doc) {
  try {
    const root = doc || document;
    root.querySelectorAll('.kw3-slot').forEach(slot => {
      const rc = slot.querySelector('.kw-doc') || slot.querySelector('.kw-receipt');
      if (!rc) return;
      const sw = slot.clientWidth, sh = slot.clientHeight;
      if (!sw || !sh) return;
      rc.style.transform = 'none';
      rc.style.width = sw + 'px';
      const f = fitScan(rc, sw, sh);
      rc.style.transform = 'scale(' + f.s + ')';
    });
  } catch (e) {}
}

async function lapKwitansi(dari, sampai, set, arah, mode, kumpul) {
  let masuk = [];
  let keluar = [];

  if (arah === 'masuk') {
    /* dokumen BKM: persis tampilan kwitansi penerimaan (kop hijau + rincian + tanda tangan) */
    const kw = await API.get('/api/kwitansi?' + new URLSearchParams({ dari, sampai, limit: 500 }));
    masuk = ((kw && kw.list) || []).slice()
      .sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || String(a.no_bkm).localeCompare(String(b.no_bkm)));
  } else {
    /* dokumen BKK: grup jurnal kas keluar per nomor BKK (1 kwitansi = 1 nomor) —
       pengeluaran kas khusus (sumber Uang Saku / Tabungan / Tagihan Lain) dikecualikan:
       tidak memakai kwitansi kas keluar */
    const jr = await API.get('/api/jurnal?' + new URLSearchParams({ dari, sampai, arah: 'keluar' }));
    const grp = {};
    (jr || []).filter(x => !jurnalKasKhusus(x)).forEach(x => {
      const no = String(x.no_bkk || '(tanpa nomor)');
      if (!grp[no]) grp[no] = { no_bkk: no, tanggal: String(x.tanggal), nominal: 0, akun: '', sumber_dana: '', keterangan: '', dibayarkan: '', buki_nota: '', ttd_penerima: '' };
      const g = grp[no];
      if (String(x.tanggal) < g.tanggal) { g.tanggal = String(x.tanggal); }
      g.nominal += Number(x.nominal) || 0;
      if (!g.akun && x.akun) { g.akun = String(x.akun); }
      if (!g.sumber_dana && x.sumber_dana) { g.sumber_dana = String(x.sumber_dana); }
      if (!g.keterangan && x.keterangan) { g.keterangan = String(x.keterangan); }
      if (!g.dibayarkan) { g.dibayarkan = String(x.dibayarkan || x.nama || ''); }
      if (!g.buki_nota && x.bukti_nota) { g.buki_nota = String(x.bukti_nota); }
      if (!g.ttd_penerima && x.ttd_penerima) { g.ttd_penerima = String(x.ttd_penerima); }
    });
    keluar = Object.keys(grp).map(k => grp[k])
      .sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.no_bkk.localeCompare(b.no_bkk));
  }

  const dok = arah === 'masuk'
    ? masuk.map(x => kwReceiptHTML(x, set))
    : keluar.map(j => kwBkkHTML(j, set));
  if (!dok.length) { if (kumpul) { return null; } return toast('Tidak ada kwitansi kas ' + arah + ' pada periode ini', 'error'); }

  /* mode '3': paksakan 3 kwitansi per halaman F4 potrait, sisanya halaman terakhir */
  const mode3 = mode === '3';
  let hal;
  if (mode3) {
    hal = [];
    for (let i = 0; i < dok.length; i += 3) {
      hal.push('<div class="kw3-hal">' + dok.slice(i, i + 3).map(h => `<div class="kw3-slot">${h}</div>`).join('') + '</div>');
    }
  } else {
    hal = dok.map(h => `<div class="kw-hal">${h}</div>`);
  }

  /* mode kumpul (cetak semua): serahkan fragmen — kop/judul laporan tingkat atas & kertas
     diatur pemanggil; kwitansi sudah berkop sendiri jadi polos */
  if (kumpul) {
    return { polos: true, set, judul: arah === 'keluar' ? 'KWITANSI KAS KELUAR' : 'KWITANSI KAS MASUK',
      periodeTeks: lpPeriodeTeks(dari, sampai), body: hal.join('\n'), tglTtd: sampai, ttd: false, kertas: 'dok' };
  }

  let css = '';
  try { css = await cssUntukRender(); } catch (e) {}
  const w = window.open('', '_blank');
  if (!w) { return toast('Jendela cetak diblokir browser — izinkan pop-up lalu coba lagi', 'error'); }
  const doc = w.document;
  doc.open();
  doc.write(`<!doctype html><html lang="id"><head><meta charset="utf-8">
<title>Kwitansi Kas ${arah === 'masuk' ? 'Masuk' : 'Keluar'}${mode3 ? ' — 3/Halaman' : ''} ${esc(lpPeriodeTeks(dari, sampai))}</title>
<style>${css}</style>
<style>${mode3 ? KW3_CSS : `
@page { size: 330mm 215mm; margin: 0.5cm; }
*, *::before, *::after { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
html, body { margin:0; padding:0; background:#fff; }
.kw-hal { page-break-after: always; break-after: page; page-break-inside: avoid; break-inside: avoid; margin:0 auto 6mm; }
.kw-hal:last-child { page-break-after: auto; break-after: auto; margin-bottom:0; }
.kw-receipt, .kw-doc { width:100%; max-width:none; border-radius:0; }`}</style></head><body>
${hal.join('\n')}
</body></html>`);
  doc.close();
  w.focus();
  if (mode3) {
    /* skala setelah SEMUA gambar (logo/TTD/cap) termuat agar 1 lembar F4 tepat berisi 3 kwitansi */
    let selesai = false;
    const go = () => {
      if (selesai) return;
      selesai = true;
      try { fitKwitansi3(w.document); } catch (e) {}
      setTimeout(() => { try { w.print(); } catch (e) {} }, 200);
    };
    try { w.addEventListener('load', go); } catch (e) {}
    setTimeout(go, 1500);   /* jaring pengaman bila load tak datang */
  } else {
    setTimeout(() => { try { w.print(); } catch (e) {} }, 500);
  }
  toast(mode3
    ? `Membuka ${dok.length} kwitansi kas ${arah} — 1 lembar F4 berisi 3 kwitansi`
    : `Membuka ${hal.length} kwitansi kas ${arah} — pilih printer atau "Simpan sebagai PDF"`);
}

/* =========================================================
   CETAK SEMUA — satu buku laporan: cover depan → cover samping →
   (pemisah + laporan) × 12 → cover belakang.
   Kertas campur lewat CSS named page (sudah teruji di browser ini):
   laporan utama F4 landscape, kwitansi 3/halaman & slip F4 potrait,
   cover/pemisah full-bleed sesuai gambar.
   ========================================================= */

/** CSS kitab cetak semua — dimuat SETELAH style.css + CSS_LP; @page bernama per jenis halaman.
    kit-dok = 215 mm agar muat kw3-hal (205 mm) maupun .surat (200 mm) selebar isi halaman. */
const CSS_KITAB = `
@page { size: 330mm 215mm; margin: 0.5cm; }
@page kit-cover { size: 210mm 330mm; margin: 0; }
@page kit-pem { size: 210mm 330mm; margin: 0; }
@page kit-lp { size: 330mm 215mm; margin: 0.5cm; }
@page kit-dok { size: 215mm 330mm; margin: 0.5cm; }
*, *::before, *::after { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
html, body { margin:0; padding:0; background:#fff; color:#111827; }
body > *:last-child { page-break-after: auto !important; break-after: auto !important; }
.hal-cover { page: kit-cover; width:210mm; height:330mm; box-sizing:border-box;
  page-break-after: always; break-after: page;
  background-size: cover; background-position: center; background-repeat: no-repeat; }
.hal-samping { page: kit-cover; width:210mm; height:330mm; box-sizing:border-box;
  page-break-after: always; break-after: page;
  background:#fff; display:flex; align-items:center; justify-content:center; }
.hal-samping .strip { height:330mm; background-size:100% 100%; background-repeat:no-repeat; }
.hal-pemisah { display:flex; align-items:center; justify-content:center; text-align:center;
  box-sizing:border-box; page-break-after: always; break-after: page;
  page: kit-pem; width:210mm; height:330mm;
  background-size: cover; background-position: center; background-repeat: no-repeat; }
.hal-pemisah h1 { font-family:Arial,Helvetica,sans-serif; font-size:30px; font-weight:800;
  text-transform:uppercase; letter-spacing:1px; margin:0 0 10px; }
.hal-pemisah p { font-family:Arial,Helvetica,sans-serif; font-size:17px; font-weight:700;
  text-transform:uppercase; margin:0; }
.hal-pemisah.gelap h1, .hal-pemisah.gelap p { color:#0f172a; }
.hal-pemisah.terang h1, .hal-pemisah.terang p { color:#fff; text-shadow:0 2px 12px rgba(0,0,0,.65); }
/* cover depan TANPA gambar: kop pesantren persis surat (teks = pengaturan) */
.hal-cover-gen { background:#fff; padding:12mm 12mm 0; display:block; }
.kop-gen { display:flex; align-items:center; gap:6mm; text-align:center;
  position:relative; padding-bottom:5mm; border-bottom:2.5px solid #111827; }
.kop-gen-logo { width:28mm; flex:none; display:flex; align-items:center; justify-content:center; }
.kop-gen-logo img { width:100%; height:auto; display:block; }
.kop-gen-logo .kop-gen-putri { width:24mm; height:24mm; border-radius:50%; overflow:hidden;
  display:flex; align-items:center; justify-content:center; background:#1565c0; color:#fff;
  font-weight:700; font-size:26px; font-family:'Segoe UI',Arial,sans-serif; }
.kop-gen-spasi { width:28mm; flex:none; }
.kop-gen-txt { flex:1; min-width:0; }
.kop-gen-txt h2 { font-family:'Segoe UI',Arial,sans-serif; font-size:30px; font-weight:800;
  text-transform:uppercase; letter-spacing:.5px; margin:0 0 4px; color:#111827; }
.kop-gen-txt p { font-family:'Segoe UI',Arial,sans-serif; font-size:17px; margin:2px 0;
  color:#111827; }
.kop-gen-lembaga { font-weight:700; text-transform:uppercase; }
.hal-lp { page: kit-lp; page-break-after: always; break-after: page; }
.hal-dok { page: kit-dok; page-break-after: always; break-after: page; }
.hal-lp > *:last-child, .hal-dok > *:last-child { page-break-after: auto; break-after: auto; }
.surat { page-break-after: always; break-after: page; box-shadow:none; border:0; border-radius:0;
  width:200mm; max-width:200mm; margin:0 auto; }
.surat:last-child { page-break-after: auto; break-after: auto; }
`;

/** Satu halaman cover full-bleed potrait (210×330) — TANPA teks bila ada gambar.
    Tanpa gambar cover: kop pesantren otomatis persis foto surat (logo kiri + 4 baris
    pengaturan + garis) — teks judul laporan & periode tetap hanya di halaman pemisah */
function halCover(bg, s) {
  if (bg) { return `<div class="hal-cover" style="background-image:url('${esc(bg)}')"></div>`; }
  s = s || {};
  const lembaga = s.nama_lembaga || 'LEMBAGA SOSIAL, PENDIDIKAN DAN DAKWAH';
  const sekret = s.alamat ? 'Sekretariat: ' + s.alamat : '';
  const kontak = [s.web ? 'Web:' + s.web : '', s.telp ? 'Telp/Hp. ' + s.telp : ''].filter(Boolean).join('. ');
  const logo = s.logo
    ? `<img src="${esc(absUrl(s.logo))}" alt="Logo">`
    : `<span class="kop-gen-putri">${esc((s.logo_teks || 'PP').toUpperCase().slice(0, 3))}</span>`;
  return `<div class="hal-cover hal-cover-gen">
  <header class="kop-gen">
    <div class="kop-gen-logo">${logo}</div>
    <div class="kop-gen-txt">
      <h2>${esc(s.nama_pesantren || '')}</h2>
      <p class="kop-gen-lembaga">${esc(lembaga)}</p>
      ${sekret ? `<p>${esc(sekret)}</p>` : ''}
      ${kontak ? `<p>${esc(kontak)}</p>` : ''}
    </div>
    <div class="kop-gen-spasi" aria-hidden="true"></div>
  </header>
</div>`;
}

/** Cover samping (punggung buku): strip vertikal di tengah halaman potrait —
    lebar strip dihitung dari rasio asli gambar supaya proporsional (bila gagal muat: 55 mm) */
async function halSamping(bg) {
  let lebar = 55;
  try {
    const dim = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res([im.naturalWidth, im.naturalHeight]);
      im.onerror = () => res(null);
      im.src = bg;
    });
    if (dim && dim[1] > 0) {
      lebar = Math.min(200, Math.max(10, Math.round(330 * dim[0] / dim[1] * 10) / 10));
    }
  } catch (e) {}
  return `<div class="hal-samping"><div class="strip" style="background-image:url('${esc(bg)}');width:${lebar}mm"></div></div>`;
}

/** Kecerahan rata-rata gambar → 'terang' | 'gelap' (dipakai memilih warna teks pemisah) */
async function terangAtauGelap(url) {
  try {
    const im = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('gambar gagal'));
      i.src = url;
    });
    const cv = document.createElement('canvas');
    cv.width = 24; cv.height = 24;
    const g = cv.getContext('2d');
    g.drawImage(im, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    let sum = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++;
    }
    return (sum / n) < 130 ? 'terang' : 'gelap';
  } catch (e) { return 'gelap'; }
}

/** Halaman pemisah: judul laporan + periode (terisi otomatis) di atas latar — per laporan
    boleh beda (bg dari cover_pemisah_<id>), tanpa latar = halaman putih teks gelap;
    latar gelap → teks putih, terang → teks gelap. Semua pemisah potrait 210×330 */
async function halPemisah(judul, periodeTeks, bg) {
  let mode = 'gelap';
  if (bg) { mode = await terangAtauGelap(bg); }
  const gaya = bg ? ` style="background-image:url('${esc(bg)}')"` : '';
  return `<div class="hal-pemisah ${mode}"${gaya}><div><h1>${esc(judul || '')}</h1><p>${esc(periodeTeks || '')}</p></div></div>`;
}

/** Peta id laporan → pembuatnya (arg ke-4 = kumpul: kembalikan objek laporan alih-alih mencetak) —
    urut = urutan halaman pada DAFTAR halaman cetak; slip ditambahkan terpisah oleh pemanggil */
const PETA_LAP = {
  keuangan: (a, b, s, k) => lapKeuangan(a, b, s, k),
  saldo: (a, b, s, k) => lapSaldo(a, b, s, k),
  hutang: (a, b, s, k) => lapHutang(a, b, s, k),
  jpondok: (a, b, s, k) => lapJurnalUmum(a, b, s, 'pondok', k),
  jkhusus: (a, b, s, k) => lapJurnalUmum(a, b, s, 'khusus', k),
  rekap: (a, b, s, k) => lapRekapSantri(a, b, s, k),
  besar: (a, b, s, k) => lapBukuBesar(a, b, s, k),
  jmasuk: (a, b, s, k) => lapJurnalKas(a, b, s, 'masuk', k),
  kmasuk: (a, b, s, k) => lapKwitansi(a, b, s, 'masuk', '3', k),
  jkeluar: (a, b, s, k) => lapJurnalKas(a, b, s, 'keluar', k),
  kkeluar: (a, b, s, k) => lapKwitansi(a, b, s, 'keluar', '3', k),
};

/** Cetak SEMUA laporan jadi SATU buku: cover depan (gambar ATAU kop otomatis) → cover samping →
    (pemisah + laporan) × N → cover belakang. Pemisah otomatis membawa judul + periode, latar boleh
    beda tiap laporan (cover_pemisah_<id>) dengan cadangan latar global. Slip gaji & kwitansi tetap
    potrait lewat halaman bernama kit-dok. */
async function cetakSemuaLaporan(dari, sampai, set, bidSlip) {
  const s = set || {};
  const cvD = s.cover_depan ? absUrl(s.cover_depan) : '';
  const cvS = s.cover_samping ? absUrl(s.cover_samping) : '';
  const cvB = s.cover_belakang ? absUrl(s.cover_belakang) : '';
  const cvP = s.cover_pemisah ? absUrl(s.cover_pemisah) : '';
  /* latar pemisah per laporan: cover_pemisah_<id> → cadangan latar global → kosong */
  const idsLap = Object.keys(PETA_LAP).concat(bidSlip ? ['slip'] : []);
  const bgPemisah = {};
  for (const id of idsLap) {
    const f = 'cover_pemisah_' + id;
    if (s[f]) { bgPemisah[id] = absUrl(s[f]); }
  }
  /* preload seluruh gambar latar dulu — background-image tidak terlihat doc.images */
  await Promise.all([cvD, cvS, cvB, cvP, ...Object.values(bgPemisah), (!cvD && s.logo) ? absUrl(s.logo) : '']
    .filter(Boolean).map(u => new Promise(res => {
      const im = new Image(); im.onload = () => res(); im.onerror = () => res(); im.src = u;
    })));
  let css = '';
  try { css = await cssUntukRender(); } catch (e) {}

  /* kumpulkan seluruh laporan (slip terakhir) — gagal sementara (API error) diulang sekali
     supaya satu laporan tidak hilang diam-diam dari buku */
  const kumpulDenganUlang = async (fn) => {
    for (let coba = 0; ; coba++) {
      try { return { o: await fn() }; }
      catch (e) {
        if (coba >= 1) { return { gagal: e }; }
        await new Promise(r => setTimeout(r, 700));
      }
    }
  };
  const specs = [];
  for (const id of Object.keys(PETA_LAP)) {
    const r = await kumpulDenganUlang(() => PETA_LAP[id](dari, sampai, s, true));
    if (r.gagal) { console.warn('Laporan dilewati: ' + id, r.gagal); }
    else if (r.o) { r.o.idLap = id; specs.push(r.o); }
  }
  if (bidSlip) {
    const r = await kumpulDenganUlang(() => cetakSlipSemua({ id: bidSlip }, true));
    if (r.gagal) { console.warn('Slip dilewati', r.gagal); }
    else if (r.o) { r.o.idLap = 'slip'; specs.push(r.o); }
  }
  if (!specs.length) { throw new Error('Tidak ada laporan yang bisa dicetak pada periode ini'); }

  /* susun halaman buku — cover depan SELALU ada (gambar unggahan ATAU kop otomatis) */
  const bagian = [];
  bagian.push(halCover(cvD, s));
  if (cvS) { bagian.push(await halSamping(cvS)); }
  for (const o of specs) {
    bagian.push(await halPemisah(o.judul, o.periodeTeks, bgPemisah[o.idLap] || cvP));
    bagian.push(`<div class="${o.kertas === 'dok' ? 'hal-dok' : 'hal-lp'}">${isiLaporanHtml(o)}</div>`);
  }
  if (cvB) { bagian.push(halCover(cvB, s)); }

  const w = window.open('', '_blank');
  if (!w) { throw new Error('Jendela cetak diblokir browser — izinkan pop-up lalu coba lagi'); }
  const doc = w.document;
  doc.open();
  doc.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Buku Laporan Keuangan — ${esc(s.nama_pesantren || '')}</title>
<style>${css}</style>
<style>${CSS_LP}</style>
<style>${KW3_LAYOUT}</style>
<style>${CSS_KITAB}</style></head><body>
${bagian.join('\n')}
</body></html>`);
  doc.close();
  w.focus();
  const siap = () => {
    try { fitKwitansi3(doc); } catch (e) {}
    if (specs.some(o => o.zoomSlip)) { try { pasangZoomSlip(doc); } catch (e) {} }
  };
  try { w.addEventListener('beforeprint', siap); } catch (e) {}
  (async () => {
    try { await tungguGambar(doc, 8000); } catch (e) {}
    try { if (doc.fonts && doc.fonts.ready) { await doc.fonts.ready; } } catch (e) {}
    siap();
    setTimeout(() => { try { w.print(); } catch (e) {} }, 300);
  })();
  toast(`Membuka buku ${specs.length} laporan + cover`
    + `${cvD ? '' : ' (cover depan otomatis memakai kop pesantren — unggah 🖼️ untuk gambar penuh)'}`
    + `${cvB ? '' : ' — cover belakang belum diunggah'}`
    + ' — pilih printer atau "Simpan sebagai PDF"');
  return true;
}

/* ---------- halaman pemilih: 12 jenis laporan ---------- */
async function pageLaporanCetak() {
  const awal = thisMonth() + '-01';
  if (!STATE.lapCetak) STATE.lapCetak = { dari: awal, sampai: today() };
  const f = STATE.lapCetak;
  const [set, gj] = await Promise.all([
    API.get('/api/pengaturan'),
    API.get('/api/gaji').catch(() => ({ list: [] })),
  ]);
  if (STATE.page !== 'laporan-cetak') { return; }
  GJ.profil = set;   /* slip gaji cetak dari sini ikut berkop pesantren */
  const batches = (gj && gj.list) || [];
  const DAFTAR = [
    { id: 'keuangan', no: 1, ico: '📗', nama: 'Laporan Keuangan', desc: 'Pemasukan & pengeluaran per akun — Debet, Kredit, Saldo + total' },
    { id: 'saldo', no: 2, ico: '📙', nama: 'Laporan Saldo', desc: 'Dua bagian — akun biasa + baris Total, kas khusus + baris Saldo — saldo awal/debet/kredit/akhir + rincian BRI/BSI/BPD/Cash' },
    { id: 'hutang', no: 3, ico: '📘', nama: 'Laporan Saldo Hutang', desc: 'Saldo awal, angsuran, penambahan & saldo akhir tiap kreditur' },
    { id: 'jpondok', no: 4, ico: '📔', nama: 'Jurnal Umum Kas Pondok', desc: 'Transaksi kas pondok (di luar kas khusus) — kolom kanal bank + Debet/Kredit/Saldo, ringkas pemasukan per kanal' },
    { id: 'jkhusus', no: 5, ico: '💰', nama: 'Jurnal Umum Kas Khusus', desc: 'Transaksi uang santri (uang saku/tabungan/tagihan lain) — kas keluar hanya di Kredit, saldo langsung berkurangi' },
    { id: 'rekap', no: 6, ico: '📋', nama: 'Rekap Pembayaran Santri', desc: 'Matriks santri × jenis iuran — nominal yang sudah dibayar' },
    { id: 'besar', no: 7, ico: '📓', nama: 'Buku Besar Akun', desc: 'Buku besar per akun pemasukan & pengeluaran — saldo awal, mutasi, TOTAL' },
    { id: 'jmasuk', no: 8, ico: '📥', nama: 'Jurnal Kas Masuk', desc: 'Daftar penerimaan kas (BKM) — Debet & saldo berjalan' },
    { id: 'kmasuk', no: 9, ico: '🧾', nama: 'Kwitansi Kas Masuk', desc: 'Kumpulan dokumen kwitansi penerimaan (BKM) — 1 lembar F4 potrait berisi 3 kwitansi (opsi: 1/halaman F4 landscape)' },
    { id: 'jkeluar', no: 10, ico: '📤', nama: 'Jurnal Kas Keluar', desc: 'Daftar pengeluaran kas (BKK) — Kredit & saldo berjalan' },
    { id: 'kkeluar', no: 11, ico: '📑', nama: 'Kwitansi Kas Keluar', desc: 'Kumpulan dokumen kwitansi pengeluaran (BKK) — pengeluaran kas khusus dikecualikan — 1 lembar F4 potrait berisi 3 kwitansi (opsi: 1/halaman F4 landscape)' },
    { id: 'slip', no: 12, ico: '💼', nama: 'Slip Gaji', desc: 'Slip BUKTI PENGELUARAN KAS per periode — pilih periode lalu cetak semua slip' },
  ];
  /* slot unggah satu cover — pilih → kompres → PUT pengaturan LANGSUNG (bukan dataset:
     halaman render ulang saat tanggal berubah sehingga b64 di memori akan hilang) */
  const slotCover = (f, lbl, hint) => `
    <div style="min-width:235px;flex:1">
      <strong style="font-size:13px">${lbl}</strong>
      <div class="upload-row" style="margin-top:6px;align-items:center">
        <img class="up-prev" id="cv-${f}-prev" src="${set[f] ? esc(absUrl(set[f])) : ''}" ${set[f] ? '' : 'hidden'} alt="${esc(lbl)}" style="height:64px;width:auto;object-fit:cover;border:1px solid var(--border);border-radius:6px">
        <input type="file" id="cv-${f}-file" accept="image/*" hidden>
        <button type="button" class="btn btn-sm" id="cv-${f}-pick">Pilih gambar</button>
        <button type="button" class="btn btn-sm btn-danger" id="cv-${f}-del" ${set[f] ? '' : 'hidden'}>Hapus</button>
      </div>
      <div class="hint">${hint}</div>
    </div>`;

  /* slot unggah latar pemisah SATU laporan (id kartu) — dipasang di dalam kartu laporan;
     bila kosong memakai latar global cover_pemisah (cadangan) */
  const slotPemisah = (id) => { const f = 'cover_pemisah_' + id; return `
    <div class="upload-row" style="margin-top:8px;align-items:center;gap:6px;flex-wrap:wrap">
      <span class="muted" style="font-size:11px" title="Latar halaman pemisah laporan ini — bila kosong memakai latar global">📑 pemisah</span>
      <img class="up-prev" id="cv-${f}-prev" src="${set[f] ? esc(absUrl(set[f])) : ''}" ${set[f] ? '' : 'hidden'} alt="" style="height:24px;width:auto;object-fit:cover;border:1px solid var(--border);border-radius:4px">
      <input type="file" id="cv-${f}-file" accept="image/*" hidden>
      <button type="button" class="btn btn-sm" id="cv-${f}-pick" style="padding:1px 8px;font-size:11px">Pilih</button>
      <button type="button" class="btn btn-sm btn-danger" id="cv-${f}-del" ${set[f] ? '' : 'hidden'} style="padding:1px 8px;font-size:11px">✕</button>
    </div>`; };

  $('#content').innerHTML = `
    <div class="print-head">
      <h2>${esc(set.nama_pesantren)}</h2>
      <p>${esc(set.alamat)}</p>
      <p><strong>CETAK LAPORAN KEUANGAN</strong> — 12 jenis laporan resmi berkop &amp; tanda tangan Mudir/Bendahara · kertas F4 margin 0,5 cm (laporan utama landscape, slip gaji &amp; kwitansi 3/halaman potrait), warna tetap tercetak</p>
    </div>

    <div class="filters card card-pad no-print">
      <div class="field"><label>Dari</label><input type="date" id="lc-dari" value="${esc(f.dari)}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="lc-sampai" value="${esc(f.sampai)}"></div>
      <button class="btn" id="lc-bulan">📅 Bulan Ini</button>
      <button class="btn btn-primary" id="lc-semua">📚 Cetak Semua + Cover</button>
      <button class="btn" id="lc-kembali">← Laporan Keuangan</button>
      <span class="grow"></span>
      <span class="muted" style="font-size:12px">Periode berlaku untuk seluruh laporan · Slip Gaji memakai periode pada kartunya</span>
    </div>

    <div class="grid grid-3 mt no-print">
      ${DAFTAR.map(x => `
      <div class="card">
        <div class="card-pad">
          <div class="flex" style="gap:10px;align-items:center;margin-bottom:6px">
            <span style="font-size:24px;line-height:1">${x.ico}</span>
            <strong style="font-size:14.5px">${x.no}. ${x.nama}</strong>
          </div>
          <p class="muted" style="font-size:12px;margin:0 0 12px;min-height:34px">${x.desc}</p>
          ${x.id === 'slip' ? `
          <div class="field" style="margin-bottom:8px"><label>Periode Slip</label>
            <select id="lc-slip">${batches.length
              ? batches.map(b => `<option value="${esc(b.id)}">${esc(periodeLabel(b.periode))}${b.status === 'draf' ? ' (draf)' : ''}</option>`).join('')
              : '<option value="">— belum ada periode gaji —</option>'}</select></div>` : ''}
          <button class="btn btn-primary" style="width:100%" data-lc="${x.id}"${(x.id === 'kmasuk' || x.id === 'kkeluar') ? ' title="1 lembar F4 potrait = 3 kwitansi"' : ''}>🖨️ Cetak</button>
          ${(x.id === 'kmasuk' || x.id === 'kkeluar') ? `
          <button class="btn" style="width:100%;margin-top:6px" data-lc3="${x.id}" title="1 kwitansi per halaman F4 landscape">🖨️ 1/Halaman (F4 Landscape)</button>` : ''}
          ${slotPemisah(x.id)}
        </div>
      </div>`).join('')}
    </div>

    <div class="card no-print mt">
      <div class="card-head"><h3>🖼️ Cover &amp; Pemisah Buku Laporan</h3>
        <span class="muted" style="font-size:12px">dipakai tombol <strong>📚 Cetak Semua + Cover</strong> — cover depan tanpa gambar otomatis memakai kop pesantren; pemisah potrait membawa nama laporan + periode, latarnya boleh beda tiap laporan (📑 pemisah pada kartu)</span></div>
      <div class="card-pad flex" style="gap:16px;flex-wrap:wrap;align-items:flex-start">
        ${slotCover('cover_depan', '🖼️ Cover Depan', 'halaman pembuka full-bleed — kosong = kop pesantren otomatis')}
        ${slotCover('cover_samping', '📐 Cover Samping (punggung)', 'strip vertikal di tengah halaman potrait')}
        ${slotCover('cover_belakang', '🖼️ Cover Belakang', 'halaman penutup full-bleed')}
        ${slotCover('cover_pemisah', '📑 Latar Pemisah Global (cadangan)', 'dipakai bila laporan tidak punya latar sendiri — latar per laporan: 📑 pemisah di tiap kartu')}
      </div>
    </div>`;

  const apply = () => {
    STATE.lapCetak = { dari: $('#lc-dari').value || f.dari, sampai: $('#lc-sampai').value || f.sampai };
    pageLaporanCetak();
  };
  $('#lc-dari').onchange = apply;
  $('#lc-sampai').onchange = apply;
  $('#lc-bulan').onclick = () => { STATE.lapCetak = { dari: awal, sampai: today() }; pageLaporanCetak(); };
  $('#lc-kembali').onclick = () => { location.hash = '#/laporan'; };

  $$('[data-lc]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.lc;
      const dari = f.dari, sampai = f.sampai;
      if (id === 'slip') {
        const bid = $('#lc-slip') ? $('#lc-slip').value : '';
        if (!bid) { return toast('Belum ada periode slip gaji untuk dicetak', 'error'); }
        btn.disabled = true;
        try { await cetakSlipSemua({ id: bid }); }
        catch (e) { toast(e.message || 'Gagal memuat slip gaji', 'error'); }
        finally { btn.disabled = false; }
        return;
      }
      const fn = PETA_LAP[id];
      if (!fn) { return; }
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '⏳ Menyiapkan…';
      try { await fn(dari, sampai, set); }
      catch (e) { toast(e.message || 'Gagal menyiapkan laporan', 'error'); }
      finally { btn.disabled = false; btn.textContent = label; }
    };
  });

  /* opsi kwitansi: 1 kwitansi per halaman F4 landscape (utama = 3/halaman F4 potrait) */
  $$('[data-lc3]').forEach(btn => {
    btn.onclick = async () => {
      const arah = btn.dataset.lc3 === 'kkeluar' ? 'keluar' : 'masuk';
      btn.disabled = true;
      try { await lapKwitansi(f.dari, f.sampai, set, arah); }
      catch (e) { toast(e.message || 'Gagal menyiapkan kwitansi', 'error'); }
      finally { btn.disabled = false; }
    };
  });

  /* --- cover & pemisah: pilih → kompres → PUT pengaturan langsung --- */
  const pasangCover = (f) => {
    const bPick = $('#cv-' + f + '-pick'), bFile = $('#cv-' + f + '-file'),
      bPrev = $('#cv-' + f + '-prev'), bDel = $('#cv-' + f + '-del');
    if (!bPick || !bFile) return;
    bPick.onclick = () => bFile.click();
    bFile.onchange = async () => {
      const file = bFile.files[0];
      bFile.value = '';
      if (!file) return;
      if (!/^image\//i.test(file.type || '')) return toast('File harus berupa gambar', 'error');
      if (file.size > 12 * 1024 * 1024) return toast('Ukuran gambar maks 12 MB', 'error');
      const label = bPick.textContent;
      bPick.disabled = true; bPick.textContent = 'Memproses…';
      try {
        /* sisi maks 2000 px (F4 ~1950 px @150 dpi), body b64 dibatasi ~1,8 MB */
        const b64 = await gambarKeDataUri(file, 2000, 1800);
        const r = await API.put('/api/pengaturan', { [f + '_b64']: b64 });
        if (!r || !r[f]) throw new Error('Server menolak gambar — coba gambar lain');
        set[f] = r[f];
        bPrev.src = r[f]; bPrev.hidden = false;
        if (bDel) bDel.hidden = false;
        toast('Cover tersimpan — siap dipakai Cetak Semua');
      } catch (e) { toast(e.message || 'Gagal mengunggah cover', 'error'); }
      finally { bPick.disabled = false; bPick.textContent = label; }
    };
    if (bDel) bDel.onclick = async () => {
      bDel.disabled = true;
      try {
        await API.put('/api/pengaturan', { [f]: '' });
        delete set[f];
        bPrev.removeAttribute('src'); bPrev.hidden = true; bDel.hidden = true;
        toast('Cover dihapus');
      } catch (e) { toast(e.message || 'Gagal menghapus cover', 'error'); }
      finally { if (bDel.isConnected) bDel.disabled = false; }
    };
  };
  ['cover_depan', 'cover_samping', 'cover_belakang', 'cover_pemisah',
    ...DAFTAR.map(x => 'cover_pemisah_' + x.id)].forEach(pasangCover);

  /* --- Cetak Semua: satu buku berisi cover + seluruh laporan + slip --- */
  const bSemua = $('#lc-semua');
  if (bSemua) bSemua.onclick = async () => {
    const bid = $('#lc-slip') ? $('#lc-slip').value : '';
    const label = bSemua.textContent;
    bSemua.disabled = true;
    bSemua.textContent = '⏳ Menyiapkan buku…';
    try { await cetakSemuaLaporan(f.dari, f.sampai, set, bid); }
    catch (e) { toast(e.message || 'Gagal menyiapkan cetak semua', 'error'); }
    finally { bSemua.disabled = false; bSemua.textContent = label; }
  };
}

/* =========================================================
   KWITANSI PENERIMAAN (BKM) + KIRIM WHATSAPP
   ========================================================= */
function kwReceiptHTML(x, set) {
  if (!x) return `<div class="empty"><div class="empty-ico">🧾</div><p>Pilih salah satu BKM pada daftar di samping — kwitansi penerimaan akan tampil di sini.</p></div>`;
  const items = Array.isArray(x.items) && x.items.length ? x.items
    : [{ label_tagihan: x.label_tagihan || x.keterangan || x.akun || 'Pembayaran iuran', nominal: x.nominal }];
  const kek = Array.isArray(x.kekurangan) ? x.kekurangan : [];
  const [namaAtas, namaBawah] = namaSplit(set.nama_pesantren);
  const ket = x.keterangan || '';                // dari keterangan entry — kosong bila tidak diisi
  const via = x.jenis_transaksi || 'Cas';
  const foto = urlAset(x.bukti_transfer || '');
  const isi = (t) => `<span class="lw"><span class="t">${esc(t || '')}</span><i class="ld"></i></span>`;
  const rowRinci = (lbl, n) => `<tr><td class="k">${isi(lbl)}</td><td class="c">:</td><td class="c rp">Rp</td><td class="n">${angkaKw(n)}</td></tr>`;
  const totalKek = Number(x.kekurangan_total) || kek.reduce((a, b) => a + (Number(b.nominal) || 0), 0);
  return `
  <div class="kw-doc">
  <div class="kw-receipt kw2 kw-bkm kw-klasik${foto ? ' kw-ada-side' : ''}">
    <div class="kw2-wm" aria-hidden="true"></div>
    <i class="kw2-orn tl" aria-hidden="true"></i><i class="kw2-orn tr" aria-hidden="true"></i>
    <i class="kw2-orn bl" aria-hidden="true"></i><i class="kw2-orn br" aria-hidden="true"></i>
    <div class="kw2-head">
      <div class="kw2-logo">${set.logo ? `<img src="${esc(set.logo)}" alt="Logo">` : esc((set.logo_teks || 'PP').toUpperCase().slice(0, 3))}</div>
      <div class="kw2-kop"><span>${esc(namaAtas)}</span><strong>${esc(namaBawah)}</strong>${set.alamat ? `<small>${esc(set.alamat)}</small>` : ''}</div>
      <div class="kw2-no"><span>Nomor Bukti Kas Masuk :</span><strong>${esc(x.no_bkm)}</strong></div>
    </div>
    <div class="kw2-main">
      <div class="kw2-judul">
        <span class="kw2-judul-line l"></span>
        <span class="kw2-judul-txt">KWITANSI</span>
        <span class="kw2-judul-line r"></span>
      </div>
      <div class="kw2-judul-sub">PENERIMAAN</div>
      <div class="kw2-sec">Keterangan dan Rincian</div>
      <table class="kw2-info"><tbody>
        <tr>
          <td class="k">Nama</td><td class="c">:</td><td class="v">${isi(x.nama || '-')}</td>
          <td class="k k2">Kelas</td><td class="c">:</td><td class="v v2">${isi(x.kelas || '-')}</td>
        </tr>
        <tr>
          <td class="k">Ket</td><td class="c">:</td><td class="v">${isi(ket)}</td>
          <td class="k k2">Via</td><td class="c">:</td><td class="v v2">${isi(via)}</td>
        </tr>
      </tbody></table>
      <table class="kw2-rinci"><tbody>
        ${items.map(i => rowRinci(i.label_tagihan || i.akun || 'Transaksi', i.nominal)).join('')}
        <tr class="kw2-jumlah"><td class="k">${isi('Jumlah')}</td><td class="c">:</td><td class="c rp">Rp</td><td class="n">${angkaKw(x.nominal)}</td></tr>
      </tbody></table>
      <div class="kw2-terbilang"><span>Terbilang</span><span class="c">:</span><em>${esc(terbilangRapi(x.nominal))}</em></div>
      ${kek.length ? `
      <div class="kw2-band">Kekurangan Biaya Pendidikan</div>
      <div class="kw2-band2">Keterangan dan Rincian</div>
      <table class="kw2-rinci"><tbody>
        ${kek.map(k => rowRinci(k.nama, k.nominal)).join('')}
        <tr class="kw2-jumlah"><td class="k">${isi('Total Kekurangan Biaya Pendidikan')}</td><td class="c">:</td><td class="c rp">Rp</td><td class="n">${angkaKw(totalKek)}</td></tr>
      </tbody></table>` : ''}
      <div class="kw2-foot">
        <div class="kw2-quote">
          <div class="kw2-ar1">جزاك الله خيرًا</div>
          <div class="kw2-ar2">Jazakallahu Khairan</div>
          <div class="kw2-ar3">الْمَالُ وَالْبَنُونَ زِينَةُ الْحَيَاةِ الدُّنْيَا وَالْبَاقِيَاتُ الصَّالِحَاتُ خَيْرٌ عِنْدَ رَبِّكَ ثَوَابًا وَخَيْرٌ أَمَلًا</div>
          <div class="kw2-id">"Harta dan anak-anak adalah perhiasan kehidupan dunia tetapi amalan-amalan yang kekal lagi saleh adalah lebih baik pahalanya di sisi Tuhanmu serta lebih baik untuk menjadi harapan." (QS. Al-Kahf: 46)</div>
        </div>
        <div class="kw2-sign">
          <div class="kw2-tgl">${esc([set.kota, tglPanjang(x.tanggal)].filter(Boolean).join(', '))}</div>
          <div class="kw2-jab">Bendahara,</div>
          <div class="kw2-ttdrow">
            ${set.cap ? `<img class="kw2-cap" src="${esc(set.cap)}" alt="Cap pesantren">` : ''}
            <div class="kw2-ttdcol">
              <div class="kw2-ttdline">${set.ttd_bendahara ? `<img class="kw2-ttd" src="${esc(set.ttd_bendahara)}" alt="Tanda tangan bendahara">` : ''}</div>
              <strong>${esc(set.nama_bendahara || set.nama_pesantren)}</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
    ${foto ? `<div class="kw2-side">
      <div class="kw2-side-title">Bukti Transfer</div>
      <div class="kw2-side-body"><img src="${esc(foto)}" alt="Bukti transfer"></div>
    </div>` : ''}
  </div>
  <div class="kw2-footbar">
    <div class="kw2-fb-brand">
      ${set.logo ? `<img src="${esc(set.logo)}" alt="">` : ''}
      <span class="fb-t"><b>${esc(set.nama_pesantren)}</b></span>
    </div>
    <div class="kw2-fb-no">Pondok Bukti Kas Masuk: <b>${esc(x.no_bkm)}</b></div>
  </div>
  </div>`;
}

/* Gambar PNG kwitansi BKM — format baru: kop hijau, rincian, kekurangan, footer */
async function kwitansiCanvas(x, set, _W, _imgs, _k) {
  const items = Array.isArray(x.items) && x.items.length ? x.items
    : [{ label_tagihan: x.label_tagihan || x.keterangan || x.akun || 'Pembayaran iuran', nominal: x.nominal }];
  const kek = Array.isArray(x.kekurangan) ? x.kekurangan : [];
  const ketStr = x.keterangan || '';             // dari keterangan entry — kosong bila tidak diisi
  const via    = x.jenis_transaksi || 'Cas';
  const totalKek = Number(x.kekurangan_total) || kek.reduce((a, b) => a + (Number(b.nominal) || 0), 0);

  /* muat gambar logo, TTD, cap, bukti transfer, ornamen & watermark */
  const muatImg = (src) => new Promise(res => {
    if (!src) return res(null);
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
  const ORN_SVG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 64 64'><g fill='none' stroke='%23111' stroke-linecap='square'><path d='M6 62V24C6 14 14 6 24 6h34' stroke-width='2.6'/><path d='M14 62V28c0-7.7 6.3-14 14-14h32' stroke-width='1.2'/><path d='M6 44l12-12M6 55l23-23M29 6l12 12' stroke-width='1'/><path d='M24 24c6.6 0 12 5.4 12 12' stroke-width='1.1'/><path d='M40 6v10M6 40h10' stroke-width='1'/></g><path d='M24 15.5l4.5 4.5L24 24.5 19.5 20z' fill='%23111'/><path d='M15.5 24l4.5 4.5L15.5 33 11 28.5z' fill='%23111'/><circle cx='36' cy='36' r='3.2' fill='none' stroke='%23111' stroke-width='1.3'/></svg>";
  const WM_SVG = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120' viewBox='0 0 120 120'><g fill='none' stroke='%23000' stroke-width='2.4'><path d='M60 5 L79 24 L98 43 L117 60 L98 77 L79 96 L60 115 L41 96 L22 77 L3 60 L22 43 L41 24 Z'/><path d='M60 24 L77 41 L94 60 L77 79 L60 96 L43 79 L26 60 L43 41 Z'/><rect x='34' y='34' width='52' height='52' transform='rotate(45 60 60)'/><circle cx='60' cy='60' r='16'/></g></svg>";
  const [imLogo, imTtd, imCap, imBukti, imOrn, imWm] = _imgs || await Promise.all([
    muatImg(set.logo), muatImg(set.ttd_bendahara), muatImg(set.cap), muatImg(urlAset(x.bukti_transfer)),
    muatImg(ORN_SVG), muatImg(WM_SVG)]);

  /* ---------- geometri (gaya klasik monokrom — sama dengan pratinjau HTML) ---------- */
  const INK = '#111', INK2 = '#333', PAPER = '#ffffff';
  const S = 2;
  /* Lebar kanvas diturunkan dari ukuran font cetak: badan teks 13,5 px harus tercetak
     10 pt pada lebar isi A4 186 mm (margin @page 12 mm) → 13,5 × 186 / (10 × 0,352778)
     ≈ 712 px. Karena tinggi isi ikut membesar saat kanvas sempit, tinggi cetak dijaga
     ≤ 273 mm (tinggi isi A4) — kalau meluber, lebar dinaikkan sehingga font menyusut
     sedikit di bawah 10 pt (tak pernah sebaliknya). */
  const MM_PT = 0.352778, LEBAR_CETAK = 186, TINGGI_CETAK = 273;
  const FON_BADAN = 13.5, PT_CETAK = 10;
  const W = _W !== undefined ? _W
    : Math.round(FON_BADAN * LEBAR_CETAK / (PT_CETAK * MM_PT));
  const PAD = 10, INL = 52;                     // tepi isi & jarak kiri (ruang ornamen)
  const SIDEW = imBukti ? 210 : 0;              // lebar kolom foto bukti transfer
  const cx0 = PAD, cx1 = W - PAD;
  const mainR = cx1 - SIDEW;
  const INR = SIDEW ? 26 : 52;
  const L = cx0 + INL, R = mainR - INR;         // batas teks kolom utama
  const headL = cx0 + INL, headR = cx1 - 56;
  const ORN = 40, ORN_IN = 12;
  const FOOTBAR_H = 38;
  /* Tinggi kanvas sementara — harus selalu ≥ Htot, kalau tidak strip footer di
     bawah ikut terpotong saat gambar temp dipindah ke kanvas akhir. Cadangan 48 px
     per baris menutup kasus daftar rincian panjang pada lebar awal yang sempit. */
  const HMAX = Math.round(W * 1.8) + 48 * (items.length + kek.length) + 120;
  const [nAtas, nBawah] = namaSplit(set.nama_pesantren);
  const ARABIC = "'Scheherazade New', 'Traditional Arabic', 'Arabic Typesetting', serif";

  const cv = document.createElement('canvas');
  cv.width = W * S; cv.height = HMAX * S;
  const g = cv.getContext('2d');
  g.scale(S, S);

  const setFont = (o) => {
    o = o || {};
    g.font = `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${o.size || 14}px ${o.font || "'Segoe UI', Arial, sans-serif"}`;
    g.fillStyle = o.color || INK;
    g.textAlign = o.align || 'left';
    g.textBaseline = o.base || 'alphabetic';
  };
  const txt = (s, px, py, o) => { setFont(o); g.fillText(String(s ?? ''), px, py); };
  const tw = (s, o) => { setFont(o); return g.measureText(String(s ?? '')).width; };
  const kotak = (px, py, w2, hh, col) => { g.fillStyle = col; g.fillRect(px, py, w2, hh); };
  const garis = (ax, ay, bx, by, w2, col) => {
    g.beginPath(); g.lineWidth = w2 || 1; g.strokeStyle = col || INK;
    g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  };
  const garisTitik = (ax, ay, bx, w2) => {
    g.save(); g.setLineDash([1.6, 3]); g.beginPath();
    g.lineWidth = w2 || 2; g.strokeStyle = INK;
    g.moveTo(ax, ay); g.lineTo(bx, ay); g.stroke(); g.restore();
  };
  const belahKetupat = (dx, dy, s) => {
    g.save(); g.translate(dx, dy); g.rotate(Math.PI / 4);
    g.fillStyle = INK; g.fillRect(-s / 2, -s / 2, s, s); g.restore();
  };
  const bungkus = (s, maxW, o) => {
    setFont(o);
    const words = String(s ?? '').split(/\s+/);
    const out = []; let ln = '';
    for (const wd of words) {
      const t = ln ? ln + ' ' + wd : wd;
      if (g.measureText(t).width > maxW && ln) { out.push(ln); ln = wd; } else { ln = t; }
    }
    if (ln) out.push(ln);
    return out;
  };
  const potong = (s, maxW, o) => {
    setFont(o);
    let t = String(s ?? '');
    if (maxW <= 8) return '';
    if (g.measureText(t).width <= maxW) return t;
    while (t.length > 1 && g.measureText(t + '…').width > maxW) { t = t.slice(0, -1); }
    return t + '…';
  };
  const kotakGaris = (px, py, w2, hh) => {
    g.fillStyle = PAPER; g.fillRect(px, py, w2, hh);
    g.lineWidth = 2.5; g.strokeStyle = INK; g.strokeRect(px + 1.25, py + 1.25, w2 - 2.5, hh - 2.5);
  };

  /* ---------- kepala ---------- */
  const headTop = PAD;
  const kopH = 15 + 27 + 3 + 15;
  const headH = 16 + Math.max(52, kopH) + 16;
  const headBot = headTop + headH;
  kotak(cx0, headTop, cx1 - cx0, headH, PAPER);

  const lgx = headL + 26, lgy = headTop + 16 + 26;
  g.save();
  g.beginPath(); g.arc(lgx, lgy, 26, 0, Math.PI * 2); g.closePath();
  g.fillStyle = PAPER; g.fill(); g.lineWidth = 1.5; g.strokeStyle = INK; g.stroke();
  g.clip();
  if (imLogo) {
    const r = Math.min(52 / imLogo.width, 52 / imLogo.height);
    g.drawImage(imLogo, lgx - imLogo.width * r / 2, lgy - imLogo.height * r / 2, imLogo.width * r, imLogo.height * r);
  } else {
    txt((set.logo_teks || 'PP').toUpperCase().slice(0, 3), lgx, lgy, { bold: true, size: 14, align: 'center', base: 'middle', color: INK });
  }
  g.restore();

  const kx = headL + 52 + 13;
  txt(nAtas, kx, headTop + 16 + 12, { size: 13, color: INK });
  txt(String(nBawah).toUpperCase(), kx, headTop + 16 + 15 + 22, { bold: true, size: 23, color: INK });
  if (set.alamat) txt(set.alamat, kx, headTop + 16 + 15 + 27 + 3 + 11, { size: 10.5, color: '#333' });

  const noA = 'Nomor Bukti Kas Masuk :', noB = String(x.no_bkm);
  const nbW = Math.max(tw(noA, { size: 12 }), tw(noB, { bold: true, size: 18 })) + 29;
  const nbH = 51;
  const nbx = headR - nbW, nby = headTop + (headH - nbH) / 2;
  g.lineWidth = 1.5; g.strokeStyle = INK; g.strokeRect(nbx + 0.75, nby + 0.75, nbW - 1.5, nbH - 1.5);
  txt(noA, nbx + 13, nby + 6 + 11, { size: 12, color: INK });
  txt(noB, nbx + 13, nby + 6 + 14 + 17, { bold: true, size: 18, color: INK });

  kotak(cx0, headBot - 2, cx1 - cx0, 2, INK);
  let y = headBot;

  /* ---------- judul KWITANSI ---------- */
  const cxC = (cx0 + mainR) / 2;
  {
    const judul = 'KWITANSI', spJ = 7;
    const fJ = { bold: true, size: 25, font: "Georgia, 'Times New Roman', Times, serif" };
    setFont(fJ);
    let wJ = 0;
    for (const c of judul) wJ += g.measureText(c).width + spJ;
    wJ -= spJ;
    const lineY = y + 16 + 13;
    const dL = cxC - wJ / 2 - 16, dR = cxC + wJ / 2 + 16;
    garis(L, lineY, dL - 6, lineY, 2, INK);
    garis(dR + 6, lineY, R, lineY, 2, INK);
    belahKetupat(dL, lineY, 7);
    belahKetupat(dR, lineY, 7);
    setFont({ ...fJ, align: 'left', color: INK });
    let tx = cxC - wJ / 2;
    for (const c of judul) { g.fillText(c, tx, lineY + 9); tx += g.measureText(c).width + spJ; }
    y += 16 + 25;
    txt('P E N E R I M A A N', cxC, y + 3 + 10, { bold: true, size: 10.5, align: 'center', color: INK });
    y += 3 + 13;
  }

  /* ---------- judul section ---------- */
  {
    const sec = 'Keterangan dan Rincian', fSec = { bold: true, size: 14.5, color: INK };
    const lnY = y + 10 + 14 + 7;
    txt(sec, cxC, y + 10 + 14, { ...fSec, align: 'center' });
    garis(L, lnY, R, lnY, 1, INK);
    y += 10 + 17 + 15;
  }

  /* ---------- blok info (Nama/Kelas · Ket/Via) ---------- */
  const tblW = R - L;
  const v1W = tblW * 0.38;
  const c1k = L, c1c = L + 78, c1v = L + 90;
  const c2k = L + 78 + 12 + v1W + 14, c2c = c2k + 78, c2v = c2k + 90;
  const rowH = 26;
  {
    const infoTop = y + 2;
    const infoH = 5 + rowH * 2 + 5;
    kotak(L, infoTop, tblW, infoH, PAPER);
    const infoRow = (lbl, val, lx, colonX, vx, vW, base) => {
      txt(lbl, lx, base, { bold: true, size: 13.5, color: INK });
      txt(':', colonX, base, { size: 13.5, color: INK });
      const o = { size: 13.5, color: INK };
      txt(potong(val, Math.max(20, vW - 24), o), vx, base, o);
    };
    const b1 = infoTop + 5 + 12.5, b2 = b1 + rowH;
    const v2W = R - 14 - c2v;
    infoRow('Nama', x.nama || '-', c1k, c1c, c1v, v1W, b1);
    infoRow('Kelas', x.kelas || '-', c2k, c2c, c2v, v2W, b1);
    /* garis pengisi tak lagi menyamping nilai — turun jadi pemisah baris melintang */
    garis(L, b1 + 9, R, b1 + 9, 1, INK);
    infoRow('Ket', ketStr, c1k, c1c, c1v, v1W, b2);
    infoRow('Via', via, c2k, c2c, c2v, v2W, b2);
    garis(L, b2 + 9, R, b2 + 9, 1, INK);
    y = infoTop + infoH;
  }

  /* ---------- rincian + baris jumlah ---------- */
  const colN = 132, colRp = 46, colC = 12;
  const cN = R, cRp = R - colN, cC = R - colN - colRp;
  const colonX = cC + 6;
  const rowRinci = (lbl, n, base, bold) => {
    const o = { size: 13.5, bold: !!bold, color: INK };
    const s = potong(lbl, Math.max(40, cC - 6 - L - 14), o);
    txt(s, L, base, o);
    txt(':', colonX, base, o);
    txt('Rp', cRp - 4, base, { ...o, align: 'right' });
    txt(angkaKw(n), cN - 4, base, { ...o, align: 'right' });
  };
  /* titik-titik penghubung tak lagi menyamping label — turun jadi garis pemisah
     melintang di bawah tiap baris */
  const barisRinci = (lbl, n) => {
    rowRinci(lbl, n, y + 13, false);
    garisTitik(L, y + rowH - 4, R, 2);
    y += rowH;
  };
  y += 12;
  items.forEach(i => barisRinci(i.label_tagihan || i.akun || 'Transaksi', i.nominal));

  const jmlH = 38;
  kotakGaris(L, y, R - L, jmlH);
  {
    const b = y + 23;
    txt('Jumlah', L + 7, b, { bold: true, size: 14.5, color: INK });
    txt(':', colonX, b, { bold: true, size: 14.5, color: INK });
    txt('Rp', cRp - 4, b, { bold: true, size: 14.5, align: 'right', color: INK });
    txt(angkaKw(x.nominal), cN - 7, b, { bold: true, size: 15, align: 'right', color: INK });
  }
  y += jmlH + 8;

  /* ---------- terbilang ---------- */
  txt('Terbilang', L, y + 13, { bold: true, size: 13.5, color: INK });
  txt(':', L + 80, y + 13, { size: 13.5, color: INK });
  txt(terbilangRapi(x.nominal), L + 94, y + 13, { italic: true, size: 13.5, color: INK2 });
  y += 22;

  /* ---------- kekurangan biaya pendidikan ---------- */
  if (kek.length) {
    y += 16;
    kotak(cx0, y, mainR - cx0, 31, INK);
    txt('Kekurangan Biaya Pendidikan', (cx0 + mainR) / 2, y + 21, { bold: true, size: 14.5, align: 'center', color: PAPER });
    y += 31;
    kotak(cx0, y, mainR - cx0, 26, PAPER);
    g.lineWidth = 1.5; g.strokeStyle = INK;
    g.strokeRect(cx0 + 0.75, y + 0.75, mainR - cx0 - 1.5, 26 - 1.5);
    txt('Keterangan dan Rincian', (cx0 + mainR) / 2, y + 17, { bold: true, size: 12.5, align: 'center', color: INK });
    y += 27;
    kek.forEach(k => barisRinci(k.nama, k.nominal));
    kotakGaris(L, y, R - L, jmlH);
    const b = y + 23;
    txt('Total Kekurangan Biaya Pendidikan', L + 7, b, { bold: true, size: 13.5, color: INK });
    txt(':', colonX, b, { bold: true, size: 13.5, color: INK });
    txt('Rp', cRp - 4, b, { bold: true, size: 13.5, align: 'right', color: INK });
    txt(angkaKw(totalKek), cN - 7, b, { bold: true, size: 15, align: 'right', color: INK });
    y += jmlH + 8;
  }

  /* ---------- footer: kutipan kiri | tanda tangan kanan ---------- */
  y += 20;
  const footTop = y;
  const signW = 234, signR = R, signL = R - signW;
  const quoteR = signL - 20, quoteW = Math.max(160, quoteR - L);

  /* tanda tangan */
  const ttdC = signL + signW / 2;
  const tgl = [set.kota, tglPanjang(x.tanggal)].filter(Boolean).join(', ');
  txt(tgl, ttdC, footTop + 14, { bold: true, size: 13.5, align: 'center', color: INK });
  txt('Bendahara,', ttdC, footTop + 37, { size: 13.5, align: 'center', color: INK });
  const lineY2 = footTop + 14 + 8 + 15 + 4 + 36 + 62;
  garis(ttdC - 93, lineY2, ttdC + 93, lineY2, 1.5, INK);
  if (imTtd) {
    const tw2 = 170, th2 = Math.min(60, tw2 * imTtd.height / imTtd.width);
    g.drawImage(imTtd, ttdC - tw2 / 2, lineY2 - 4 - th2, tw2, th2);
  }
  const nameBase = lineY2 + 24;
  /* nama tanda tangan dibungkus ke kolom tanda tangan — pada kanvas sempit nama
     pesantren yang panjang meleset menabrak ornamen sudut kanan bawah bila dipaksa
     satu baris */
  const namaTtd = set.nama_bendahara || set.nama_pesantren || '';
  const oNama = { bold: true, size: 13.5, align: 'center', color: INK };
  let namaBaris = bungkus(namaTtd, signW, oNama);
  if (namaBaris.length === 1) {
    setFont(oNama);
    if (g.measureText(namaBaris[0]).width > signW) namaBaris = [potong(namaBaris[0], signW, oNama)];
  }
  namaBaris.forEach((ln, i) => txt(ln, ttdC, nameBase + i * 17, oNama));
  const nameAkhir = nameBase + (namaBaris.length - 1) * 17;
  /* cap ditumpuk di atas tanda tangan, digeser sedikit ke kiri */
  if (imCap) {
    const cw = 126, ch = Math.min(126, cw * imCap.height / imCap.width);
    const capCx = ttdC - 16, capBottom = lineY2 + 11;
    g.save(); g.globalAlpha = 0.92;
    g.drawImage(imCap, capCx - cw / 2, capBottom - ch, cw, ch);
    g.restore();
  }

  /* kutipan (rata kiri) */
  let qy = footTop;
  txt('جزاك الله خيرًا', L, qy + 30, { font: ARABIC, size: 30, color: INK });
  qy += 37;
  txt('Jazakallahu Khairan', L, qy + 11, { size: 11, color: INK2 });
  qy += 15;
  const AYAT = 'الْمَالُ وَالْبَنُونَ زِينَةُ الْحَيَاةِ الدُّنْيَا وَالْبَاقِيَاتُ الصَّالِحَاتُ خَيْرٌ عِنْدَ رَبِّكَ ثَوَابًا وَخَيْرٌ أَمَلًا';
  let szA = 18;
  setFont({ font: ARABIC, size: szA });
  while (szA > 11 && g.measureText(AYAT).width > quoteW) { szA -= 1; setFont({ font: ARABIC, size: szA }); }
  const barisAyat = bungkus(AYAT, quoteW, { font: ARABIC, size: szA });
  qy += 8;
  barisAyat.forEach((ln, i) => txt(ln, L, qy + 18 + i * 30, { font: ARABIC, size: szA, color: INK }));
  qy += 18 + barisAyat.length * 30;
  const TRAD = '"Harta dan anak-anak adalah perhiasan kehidupan dunia tetapi amalan-amalan yang kekal lagi saleh adalah lebih baik pahalanya di sisi Tuhanmu serta lebih baik untuk menjadi harapan." (QS. Al-Kahf: 46)';
  const barisTr = bungkus(TRAD, quoteW, { size: 12.5 });
  qy += 6;
  barisTr.forEach((ln, i) => txt(ln, L, qy + 12 + i * 19, { size: 12.5, color: INK2 }));
  qy += 12 + barisTr.length * 19 + 4;

  const footH = Math.max(qy - footTop, nameAkhir + 4 - footTop);
  /* padding-bottom ruang ornamen sudut bawah — dipangkas dari 46 ke 16 supaya
     tinggi cetak menyusut tanpa menyentuh ukuran font */
  y = footTop + footH + 16;
  const Hrec = y + PAD;

  /* ---------- kolom bukti transfer (kanan) ---------- */
  if (SIDEW) {
    kotak(mainR, headBot, SIDEW, Hrec - headBot, PAPER);
    garis(mainR, headBot, mainR, Hrec, 1.5, INK);
    const tH = 13 + 17 + 9;
    txt('Bukti Transfer', mainR + SIDEW / 2, headBot + 13 + 13, { bold: true, size: 14, align: 'center', color: INK });
    kotak(mainR, headBot + tH - 1.5, SIDEW, 1.5, INK);
    const bx = mainR + 14, bw = SIDEW - 28;
    const by = headBot + tH + 12, bh = Hrec - 46 - by;
    if (imBukti && bw > 10 && bh > 10) {
      const r = Math.min(bw / imBukti.width, bh / imBukti.height);
      const iw = imBukti.width * r, ih = imBukti.height * r;
      const ix = bx + (bw - iw) / 2, iy = by + (bh - ih) / 2;
      g.lineWidth = 1; g.strokeStyle = INK;
      g.strokeRect(ix - 4.5, iy - 4.5, iw + 9, ih + 9);
      g.drawImage(imBukti, ix, iy, iw, ih);
    }
  }

  /* ---------- ornamen sudut ---------- */
  if (imOrn) {
    const put = (px, py, fx, fy) => {
      g.save(); g.translate(px, py); g.scale(fx ? -1 : 1, fy ? -1 : 1);
      g.drawImage(imOrn, 0, 0, ORN, ORN); g.restore();
    };
    put(ORN_IN, ORN_IN, false, false);
    put(W - ORN_IN - ORN, ORN_IN, true, false);
    put(ORN_IN, Hrec - ORN_IN - ORN, false, true);
    put(W - ORN_IN - ORN, Hrec - ORN_IN - ORN, true, true);
  }

  /* ---------- bingkai ganda ---------- */
  g.setTransform(S, 0, 0, S, 0, 0);
  g.lineWidth = 3; g.strokeStyle = INK; g.strokeRect(1.5, 1.5, W - 3, Hrec - 3);
  g.lineWidth = 1; g.strokeStyle = INK; g.strokeRect(6.5, 6.5, W - 13, Hrec - 13);

  /* ---------- strip bawah (di luar bingkai) ---------- */
  const fbY = Hrec + 9 + 19;
  if (imLogo) g.drawImage(imLogo, cx0, Hrec + 9, 28, 28);
  else kotak(cx0, Hrec + 9, 28, 28, '#eee');
  txt(set.nama_pesantren, cx0 + 36, fbY, { bold: true, size: 12.5, color: INK });
  const s2 = String(x.no_bkm);
  const wS2 = tw(s2, { bold: true, size: 12.5 }) + 5;
  txt(s2, cx1, fbY, { bold: true, size: 12.5, align: 'right', color: INK });
  txt('Pondok Bukti Kas Masuk:', cx1 - wS2, fbY, { size: 12.5, align: 'right', color: INK });

  /* ---------- rakit kanvas akhir: putih + watermark + isi ---------- */
  const Htot = Hrec + FOOTBAR_H;
  const out = document.createElement('canvas');
  out.width = W * S; out.height = Htot * S;
  const og = out.getContext('2d');
  og.scale(S, S);
  og.fillStyle = PAPER; og.fillRect(0, 0, W, Htot);
  if (imWm) {
    og.save(); og.globalAlpha = 0.05;
    og.drawImage(imWm, (W - 260) / 2, headBot + (Hrec - headBot) * 0.48 - 130, 260, 260);
    og.restore();
  }
  og.drawImage(cv, 0, 0, W * S, Htot * S, 0, 0, W, Htot);
  /* jaga tinggi cetak muat satu halaman A4 (273 mm). Kalau meluber, gambar ulang
     dengan lebar lebih besar sehingga font menyusut sedikit di bawah 10 pt —
     maksimal 3 langkah supaya tak berputar. Lebar yang dipaksa lewat _W (uji)
     tidak dikoreksi. */
  if ((_W === undefined || _k > 0) && (_k || 0) < 3) {
    const tinggiCetak = Htot / W * LEBAR_CETAK;
    if (tinggiCetak > TINGGI_CETAK) {
      const Wbaru = Math.max(W + 8, Math.ceil(Htot * LEBAR_CETAK / TINGGI_CETAK));
      if (Wbaru <= 2600) {
        return kwitansiCanvas(x, set, Wbaru,
          [imLogo, imTtd, imCap, imBukti, imOrn, imWm], (_k || 0) + 1);
      }
    }
  }
  return out;
}

/* Cetak = gambar dokumen (JPG/PNG) lewat #kw-print-img — sama dgn tampilan pratinjau */
function cetakDokumenGambar(src, alt) {
  return new Promise((resolve) => {
    let box = document.getElementById('kw-print-img');
    if (!box) {
      box = document.createElement('div');
      box.id = 'kw-print-img';
      document.body.appendChild(box);
    }
    box.innerHTML = '';
    const img = document.createElement('img');
    img.alt = alt || 'Dokumen';
    img.src = src;
    box.appendChild(img);
    document.body.classList.add('print-kwitansi-img');
    let sudah = false;
    const selesai = () => { if (sudah) return; sudah = true; resolve(); };
    const bersih = () => {
      document.body.classList.remove('print-kwitansi-img');
      box.remove();
      window.removeEventListener('afterprint', bersih);
      selesai();
    };
    window.addEventListener('afterprint', bersih);
    const mulai = () => {
      try { window.print(); } catch (e) {}
      selesai();
      /* fallback bila afterprint tidak terpicu */
      setTimeout(() => { if (document.body.classList.contains('print-kwitansi-img')) bersih(); }, 8000);
    };
    if (img.complete) { img.naturalWidth ? mulai() : bersih(); }
    else { img.onload = mulai; img.onerror = () => bersih(); }
  });
}

/* Cetak kwitansi = PNG yang sama dengan tombol Simpan PNG (gambar canvas penuh) */
async function cetakKwitansiCanvas(buatCanvas) {
  let cv;
  try { cv = await buatCanvas(); }
  catch (e) { return toast('Gagal membuat gambar kwitansi: ' + e.message, 'error'); }
  return cetakDokumenGambar(cv.toDataURL('image/png'), 'Kwitansi');
}

/* =========================================================
   RENDER SURAT TAGIHAN → JPG
   Clone DOM #surat-body (input → teks), gambar → data URL,
   CSS halaman di-embed tanpa blok @media → SVG foreignObject
   → canvas skala 2 → JPEG. Dipakai utk cetak, unduh JPG & lampiran WA.
   ========================================================= */
/* File → data URL terkompresi — dipakai unggah gambar pengaturan (default 900 px / 600 KB)
   & cover laporan (2000 px / 1800 KB). PNG/WebP/GIF/SVG boleh transparan → latar putih
   hanya utk JPEG; PNG yang membengkak diturunkan dimensinya sampai muat batas KB. */
function gambarKeDataUri(file, maks = 900, batasKb = 600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const skala = Math.min(1, maks / Math.max(im.naturalWidth, im.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.naturalWidth * skala));
        cv.height = Math.max(1, Math.round(im.naturalHeight * skala));
        const g = cv.getContext('2d');
        const pakaiPng = !/^image\/jpe?g$/i.test(file.type || '');
        if (!pakaiPng) { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); }
        g.drawImage(im, 0, 0, cv.width, cv.height);
        let out = cv.toDataURL(pakaiPng ? 'image/png' : 'image/jpeg', 0.85);
        for (let i = 0; i < 6 && out.length > batasKb * 1024; i++) {
          cv.width = Math.max(1, Math.round(cv.width * 0.65));
          cv.height = Math.max(1, Math.round(cv.height * 0.65));
          g.drawImage(im, 0, 0, cv.width, cv.height);
          out = cv.toDataURL(pakaiPng ? 'image/png' : 'image/jpeg', 0.85);
        }
        if (out.length > 4 * 1024 * 1024) return reject(new Error('Gambar terlalu besar — pilih gambar lain'));
        resolve(out);
      } catch (e) { reject(new Error('Gagal memproses gambar: ' + (e.message || e))); }
    };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('File bukan gambar yang bisa dibaca')); };
    im.src = url;
  });
}

let cssRenderCache = '';
async function cssUntukRender() {
  if (cssRenderCache) return cssRenderCache;
  let css = '';
  try { css = await fetch('assets/style.css').then(r => (r.ok ? r.text() : '')); } catch (e) {}
  /* buang semua blok @media (print & layar) — render JPG selalu gaya layar */
  let out = '';
  for (let i = 0; i < css.length;) {
    const at = css.indexOf('@media', i);
    if (at < 0) { out += css.slice(i); break; }
    out += css.slice(i, at);
    let j = css.indexOf('{', at);
    if (j < 0) { break; }
    let depth = 0, k = j;
    for (; k < css.length; k++) {
      if (css[k] === '{') depth++;
      else if (css[k] === '}') { depth--; if (!depth) { k++; break; } }
    }
    i = k;
  }
  cssRenderCache = out;
  return cssRenderCache;
}

/* src → data URL tanpa navigasi (aman dari CORS); SVG dikonversi ke PNG
   supaya selalu bisa dirender di dalam SVG foreignObject */
async function imgKeDataURL(src) {
  if (!src) return '';
  if (/^data:image\/(png|jpe?g|webp|gif);/i.test(src)) return src;
  if (/^data:image\/svg/i.test(src)) return svgKePNG(src);
  try {
    const b = await fetch(src).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); });
    const url = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.onerror = () => rej(new Error('gagal baca gambar'));
      fr.readAsDataURL(b);
    });
    if (/^data:image\/svg/i.test(url)) return svgKePNG(url);
    return url;
  } catch (e) { return ''; }
}

async function svgKePNG(url) {
  try {
    const im = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('svg gagal dimuat'));
      i.src = url;
    });
    const w = im.naturalWidth || 200, h = im.naturalHeight || 200;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(im, 0, 0, w, h);
    return c.toDataURL('image/png');
  } catch (e) { return ''; }
}

async function domJPG(elId, label, bg) {
  const asli = document.getElementById(elId);
  if (!asli) { throw new Error(label + ' belum dipilih'); }
  /* offsetWidth/Height = satuan internal (tidak ikut zoom halaman) — getBoundingClientRect
     menghasilkan satuan visual yang akan menyusut JPG sebesar zoom */
  const W = Math.max(320, Math.round(asli.offsetWidth));

  const clone = asli.cloneNode(true);
  /* input → teks biasa supaya nilai ikut terekam */
  clone.querySelectorAll('input, textarea').forEach(inp => {
    const sp = document.createElement('span');
    sp.className = inp.className;
    sp.textContent = inp.value != null ? inp.value : '';
    inp.replaceWith(sp);
  });
  /* gambar → data URL; gagal → hilangkan (cegah canvas tainted) */
  const imgsAsli = [...asli.querySelectorAll('img')];
  const imgsClone = [...clone.querySelectorAll('img')];
  await Promise.all(imgsClone.map(async (im, i) => {
    const s = await imgKeDataURL(imgsAsli[i] ? (imgsAsli[i].currentSrc || imgsAsli[i].src) : im.src);
    if (s) im.src = s; else im.remove();
  }));

  const css  = await cssUntukRender();
  const sb   = getComputedStyle(document.body);
  const rs   = getComputedStyle(document.documentElement);
  let vars = '';
  try {
    for (const p of rs) { if (p.startsWith('--')) vars += p + ':' + rs.getPropertyValue(p).trim() + ';'; }
  } catch (e) {}
  const wrapStyle = vars
    + 'box-sizing:border-box;margin:0;padding:0;background:' + (bg || '#fff') + ';color:#0f2440'
    + ';font-family:' + sb.fontFamily + ';font-size:' + sb.fontSize + ';line-height:' + sb.lineHeight + ';';

  /* ukur tinggi clone pada container offscreen (lebar eksplisit) */
  const box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-10000px;top:0;width:' + W + 'px;visibility:hidden;';
  const root = document.createElement('div');
  root.setAttribute('style', wrapStyle);
  root.appendChild(clone);
  box.appendChild(root);
  document.body.appendChild(box);
  const H = Math.max(40, Math.ceil(clone.offsetHeight));
  box.remove();

  const isi = new XMLSerializer().serializeToString(clone);
  const svg = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '">'
    + '<style>' + css.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</style>'
    + '<foreignObject width="' + W + '" height="' + H + '">'
    + '<div xmlns="http://www.w3.org/1999/xhtml" style="' + wrapStyle.replace(/"/g, '&quot;') + '">' + isi + '</div>'
    + '</foreignObject></svg>';

  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const im = await new Promise((res, rej) => {
    const i2 = new Image();
    i2.onload = () => res(i2);
    i2.onerror = () => rej(new Error('render SVG ke gambar gagal'));
    i2.src = url;
  });
  const S = 2;
  const cv = document.createElement('canvas');
  cv.width = W * S; cv.height = H * S;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(im, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.92);
}

/* JPG elemen #surat-body (surat tagihan) & #slip-body (slip gaji) — pipeline render sama */
async function suratJPG() { return domJPG('surat-body', 'Surat tagihan'); }
function slipJPG() { return domJPG('slip-body', 'Slip gaji'); }

/* Cetak surat tagihan = JPG yang sama persis dgn pratinjau */
async function cetakSuratTagihan() {
  const jpg = await suratJPG();
  return cetakDokumenGambar(jpg, 'Surat Tagihan');
}

/* =========================================================
   KWITANSI BKK (KAS KELUAR) — foto nota atau tanda tangan penerima
   ========================================================= */
function kwBkkHTML(j, set) {
  if (!j) return '';
  const foto = urlAset(j.bukti_nota || '');
  const ttdP = urlAset(j.ttd_penerima || '');
  const sisi = foto;                                // kolom kanan: hanya foto nota
  const judulSisi = 'BUKTI TRANSFER / NOTA';
  const penerima = j.dibayarkan || j.nama || '';   // "Dibayarkan kepada" — input manual di Jurnal Kas
  const ket = j.keterangan || '-';
  return `
  <div class="kw-receipt kw2 kw-bkk${sisi ? ' kw-ada-side' : ''}">
    <div class="kw2-head">
      <div class="kw2-logo">${set.logo ? `<img src="${esc(set.logo)}" alt="Logo">` : esc((set.logo_teks || 'PP').toUpperCase().slice(0, 3))}</div>
      <div class="kw2-head-txt">
        <strong>${esc(set.nama_pesantren)}</strong>
        <span>LEMBAGA SOSIAL, PENDIDIKAN, DAN DAKWAH</span>
        <span>${esc(set.alamat)}</span>
      </div>
    </div>
    ${sisi ? `<div class="kw2-head-side">${esc(judulSisi)}</div>` : ''}
    <div class="kw2-main">
      <div class="kw2-bandrow"><strong>BUKTI PENGELUARAN KAS</strong><span>${esc(j.no_bkk || '-')}</span></div>
      <div class="kw2-bandrow sub"><span>${esc(set.nama_pesantren)}</span><span>No Nota : ${esc(j.no_bkk || '-')}</span></div>
      <table class="kw2-info bkk"><tbody>
        <tr><td class="k">Jumlah</td><td class="c">:</td><td class="v"><span class="hl">Rp ${angkaKw(j.nominal)}</span></td></tr>
        <tr><td class="k">Terbilang</td><td class="c">:</td><td class="v"><span class="hl">${esc(terbilangRapi(j.nominal))}</span></td></tr>
        <tr><td class="k">Tanggal</td><td class="c">:</td><td class="v">${esc(tglPanjang(j.tanggal))}</td></tr>
        <tr><td class="k">Dibayarkan kepada</td><td class="c">:</td><td class="v">${penerima ? esc(penerima) : '<span class="muted">—</span>'}</td></tr>
      </tbody></table>
      <table class="kw2-tbl"><thead>
        <tr><th>Jenis Pengeluaran</th><th>Saldo Dari</th><th class="num">Jumlah</th><th>Ket</th></tr>
      </thead><tbody>
        <tr><td>${esc(j.akun || '-')}</td><td>${esc(j.sumber_dana || '-')}</td><td class="num">Rp ${angkaKw(j.nominal)}</td><td>${esc(ket)}</td></tr>
      </tbody><tfoot>
        <tr><td><strong>Total</strong></td><td></td><td class="num"><strong>Rp ${angkaKw(j.nominal)}</strong></td><td></td></tr>
      </tfoot></table>
      <div class="kw2-foot bkk">
        <div class="kw2-sign c1">
          <div class="kw2-jab">Mudir</div>
          <div class="kw2-ttdrow one">
            <div class="kw2-ttdcol">
              <div class="kw2-ttdline">${set.ttd_mudir ? `<img class="kw2-ttd" src="${esc(set.ttd_mudir)}" alt="Tanda tangan mudir">` : ''}</div>
              <strong>${esc(set.nama_mudir || '-')}</strong>
            </div>
          </div>
        </div>
        <div class="kw2-sign c2">
          <div class="kw2-jab">Dikeluarkan</div>
          <div class="kw2-ttdrow one">
            ${set.cap ? `<img class="kw2-cap" src="${esc(set.cap)}" alt="Cap pesantren">` : ''}
            <div class="kw2-ttdcol">
              <div class="kw2-ttdline">${set.ttd_bendahara ? `<img class="kw2-ttd" src="${esc(set.ttd_bendahara)}" alt="Tanda tangan bendahara">` : ''}</div>
              <strong>${esc(set.nama_bendahara || set.nama_pesantren)}</strong>
            </div>
          </div>
        </div>
        ${ttdP ? `
        <div class="kw2-sign c3 kw-sign-penerima">
          <div class="kw2-jab">Penerima</div>
          <div class="kw2-ttdrow one">
            <div class="kw2-ttdcol">
              <div class="kw2-ttdline"><img class="kw2-ttd" src="${esc(ttdP)}" alt="Tanda tangan penerima"></div>
              <strong>${esc(penerima || '-')}</strong>
            </div>
          </div>
        </div>` : ''}
      </div>
    </div>
    ${sisi ? `<div class="kw2-side"><div class="kw2-side-body"><img src="${esc(sisi)}" alt="Bukti"></div></div>` : ''}
  </div>`;
}

/* Gambar PNG kwitansi BKK — identik dengan pratinjau HTML kwBkkHTML */
async function kwitansiBkkCanvas(j, set) {
  const foto = urlAset(j.bukti_nota || '');
  const ttdP = urlAset(j.ttd_penerima || '');
  const sisi = foto;                                // kolom kanan: hanya foto nota
  const judulSisi = 'BUKTI TRANSFER / NOTA';
  const penerima = j.dibayarkan || j.nama || '';
  const ket = j.keterangan || '-';

  const muatImg = (src) => new Promise(res => {
    if (!src) return res(null);
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
  const [imLogo, imTtdB, imTtdM, imCap, imSisi, imTtdP] = await Promise.all([
    muatImg(set.logo), muatImg(set.ttd_bendahara), muatImg(set.ttd_mudir), muatImg(set.cap), muatImg(sisi), muatImg(ttdP)
  ]);

  const HIJAU = '#1565c0', HIJAU2 = '#0d47a1', HL = '#e3f0fd';
  const TEKS = '#0f2440', TEKS2 = '#5b7290', GARIS = '#d3e2f5';
  const DARK = '#ffffff', KERTAS = '#ffffff', EMAS_T = '#0d47a1';
  const S = 2;
  const M = 20;
  const SIDE = imSisi ? 240 : 0;

  /* tinggi isi (dihitung dulu) */
  let h = 78;                                   // kop
  if (SIDE) { h += 0; }                         // head-side sejajar kop (grid)
  h += 30 + 28;                                 // bandrow + sub
  h += 28 * 4 + 16;                             // info 4 baris
  h += 30 + 32 + 32 + 30;                       // tabel: header + baris + total + margin
  h += 170 + 16;                                // footer tanda tangan
  const natH = h;

  /* Lebar digambar dari tinggi supaya rasio tinggi/lebar persis sama dengan slot
     kwitansi di Cetak Laporan (205,1 × 106,4 mm = 0,519) — kanvas BKK ikut
     lebar-pendek sehingga cetak A4 muat lebar penuh tanpa tinggi meluber. */
  const RASIO_KW = 106.4 / 205.1;
  const W = Math.max(1000, Math.min(2600, Math.round(natH / RASIO_KW)));
  const CW = W - SIDE;
  const x0 = M, wid = CW - M * 2, xEnd = x0 + wid;

  const MIN_H = Math.round(W * 99 / 210);
  const MAX_H = Math.round(W * 148.5 / 210);
  const LH = Math.max(natH, MIN_H);
  const H  = Math.min(LH, MAX_H);
  const sk = natH > MAX_H ? MAX_H / natH : 1;

  const cv = document.createElement('canvas');
  cv.width = W * S; cv.height = H * S;
  const g = cv.getContext('2d');
  g.scale(S, S);
  g.fillStyle = KERTAS; g.fillRect(0, 0, W, H);
  if (sk < 1) { g.translate((W - W * sk) / 2, 0); g.scale(sk, sk); }

  const setFont = (o) => {
    o = o || {};
    g.font = `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${o.size || 14}px ${o.font || "'Segoe UI', Arial, sans-serif"}`;
    g.fillStyle = o.color || TEKS;
    g.textAlign = o.align || 'left';
    g.textBaseline = o.base || 'alphabetic';
  };
  const txt = (s, px, py, o) => { setFont(o); g.fillText(String(s ?? ''), px, py); };
  const kotak = (px, py, w2, hh, col) => { g.fillStyle = col; g.fillRect(px, py, w2, hh); };
  const garis = (ax, ay, bx, by, w2, col) => {
    g.beginPath(); g.lineWidth = w2 || 1; g.strokeStyle = col || TEKS;
    g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  };
  const potong = (s, maxW, o) => {
    setFont(o);
    let t = String(s ?? '');
    if (g.measureText(t).width <= maxW) return t;
    while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  };
  const bungkus = (s, maxW, o) => {
    setFont(o);
    const words = String(s ?? '').split(/\s+/);
    const out = []; let ln = '';
    for (const wd of words) {
      const t = ln ? ln + ' ' + wd : wd;
      if (g.measureText(t).width > maxW && ln) { out.push(ln); ln = wd; } else { ln = t; }
    }
    if (ln) out.push(ln);
    return out;
  };

  /* ---------- kop (kiri, lebar CW) + judul sisi (kanan) ---------- */
  kotak(0, 0, CW, 78, HIJAU);
  if (imLogo) {
    g.drawImage(imLogo, 16, 17, 44, 44);
  } else {
    kotak(16, 17, 44, 44, '#ffffff');
    txt((set.logo_teks || 'PP').toUpperCase().slice(0, 3), 38, 39, { bold: true, size: 15, align: 'center', base: 'middle', color: '#0d47a1' });
  }
  txt(set.nama_pesantren || '-', CW / 2 + 30, 32, { bold: true, size: 17, align: 'center', color: DARK });
  txt('LEMBAGA SOSIAL, PENDIDIKAN, DAN DAKWAH', CW / 2 + 30, 50, { size: 12, align: 'center', color: '#e3f0fd' });
  txt(set.alamat || '-', CW / 2 + 30, 66, { size: 12, align: 'center', color: '#e3f0fd' });
  kotak(0, 75, CW, 3, HIJAU2);            /* aksen tipis di bawah kop */

  if (SIDE) {
    kotak(CW, 0, SIDE, 78, HL);
    /* bungkus judul sisi bila panjang */
    setFont({ bold: true, size: 13, color: EMAS_T });
    const jsLines = bungkus(judulSisi, SIDE - 20, { bold: true, size: 13, color: EMAS_T });
    jsLines.forEach((ln, i) => txt(ln, CW + SIDE / 2, 34 + i * 16, { bold: true, size: 13, align: 'center', color: EMAS_T }));
  }

  let y = 78;

  /* ---------- bandrow: BUKTI PENGELUARAN KAS + No Nota ---------- */
  kotak(0, y, CW, 30, HIJAU2);
  txt('BUKTI PENGELUARAN KAS', x0 + 4, y + 20, { bold: true, size: 15, color: '#ffffff' });
  txt(j.no_bkk || '-', xEnd, y + 20, { bold: true, size: 14, align: 'right', color: '#ffffff' });
  y += 30;
  kotak(0, y, CW, 28, HIJAU);
  txt(set.nama_pesantren || '-', x0 + 4, y + 18, { size: 13, color: DARK });
  txt('No Nota : ' + (j.no_bkk || '-'), xEnd, y + 18, { size: 13, align: 'right', color: DARK });
  y += 28 + 14;

  /* ---------- info: Jumlah / Terbilang / Tanggal / Dibayarkan ---------- */
  const barisInfo = (lbl, val, hl) => {
    txt(lbl, x0, y + 18, { size: 13.5, color: TEKS });
    txt(':', x0 + 158, y + 18, { size: 13.5, color: TEKS });
    if (hl) {
      setFont({ size: 13.5, bold: true, color: EMAS_T });
      const tw = g.measureText(val).width;
      kotak(x0 + 170, y + 4, tw + 16, 22, HL);
      txt(val, x0 + 178, y + 19, { size: 13.5, bold: true, color: EMAS_T });
    } else {
      txt(potong(val, wid - 180, { size: 13.5 }), x0 + 170, y + 18, { size: 13.5, color: TEKS });
    }
    y += 28;
  };
  barisInfo('Jumlah', 'Rp ' + angkaKw(j.nominal), true);
  barisInfo('Terbilang', terbilangRapi(j.nominal), true);
  barisInfo('Tanggal', tglPanjang(j.tanggal), false);
  barisInfo('Dibayarkan kepada', penerima || '—', false);
  y += 6;

  /* ---------- tabel pengeluaran (tanpa garis vertikal — lebih bersih) ---------- */
  const colJ = x0, colS = x0 + Math.round(wid * 0.28), colU = x0 + Math.round(wid * 0.55), colK = x0 + Math.round(wid * 0.70);
  const hT = 30;
  kotak(x0, y, wid, hT, HIJAU);
  txt('Jenis Pengeluaran', colJ + 8, y + 20, { bold: true, size: 12.5, color: DARK });
  txt('Saldo Dari', colS + 8, y + 20, { bold: true, size: 12.5, color: DARK });
  txt('Jumlah', colU + 8, y + 20, { bold: true, size: 12.5, color: DARK });
  txt('Ket', colK + 8, y + 20, { bold: true, size: 12.5, color: DARK });
  y += hT;
  const hB = 32;
  kotak(x0, y, wid, hB, '#ffffff');
  txt(potong(j.akun || '-', colS - colJ - 12, { size: 12.5 }), colJ + 8, y + 20, { size: 12.5 });
  txt(potong(j.sumber_dana || '-', colU - colS - 12, { size: 12.5 }), colS + 8, y + 20, { size: 12.5 });
  txt('Rp ' + angkaKw(j.nominal), colU + 8, y + 20, { size: 12.5 });
  txt(potong(ket, xEnd - colK - 12, { size: 12.5 }), colK + 8, y + 20, { size: 12.5 });
  y += hB;
  const hF = 30;
  kotak(x0, y, wid, hF, HIJAU);
  txt('Total', colJ + 8, y + 20, { bold: true, size: 13, color: DARK });
  txt('Rp ' + angkaKw(j.nominal), colU + 8, y + 20, { bold: true, size: 13, color: DARK });
  y += hF + 26;

  /* ---------- tanda tangan: Mudir | Dikeluarkan | Penerima ---------- */
  const kolomTtd = (cx, lebar, jab, nama, imT, withCap) => {
    const cxx = cx;
    txt(jab, cxx, y + 16, { size: 13.5, align: 'center' });
    const lineY = y + 118;
    if (withCap && imCap) {
      const cw = 136, ch = Math.min(136, cw * imCap.height / imCap.width);
      g.globalAlpha = 0.9;
      g.drawImage(imCap, cxx - lebar / 2 - cw + 34, y + 26, cw, ch);
      g.globalAlpha = 1;
    }
    if (imT) {
      const tw = 156, th = Math.min(68, tw * imT.height / imT.width);
      g.drawImage(imT, cxx - tw / 2, lineY - th - 8, tw, th);
    }
    garis(cxx - lebar / 2, lineY, cxx + lebar / 2, lineY, 1.5, TEKS);
    txt(nama || '-', cxx, lineY + 24, { bold: true, size: 13.5, align: 'center' });
  };
  const adaPenerima = !!imTtdP;
  const kiriCx = x0 + wid * (adaPenerima ? 0.18 : 0.28);
  const kananCx = x0 + wid * (adaPenerima ? 0.54 : 0.72);
  kolomTtd(kiriCx, 170, 'Mudir', set.nama_mudir || '-', imTtdM, false);
  kolomTtd(kananCx, 170, 'Dikeluarkan', set.nama_bendahara || set.nama_pesantren || '-', imTtdB, true);
  if (adaPenerima) {
    const ttdPCx = x0 + wid * 0.88;
    txt('Penerima', ttdPCx, y + 16, { size: 13.5, align: 'center' });
    const lineY = y + 118;
    const tw = 150, th = Math.min(64, tw * imTtdP.height / imTtdP.width);
    g.drawImage(imTtdP, ttdPCx - tw / 2, lineY - th - 8, tw, th);
    garis(ttdPCx - 85, lineY, ttdPCx + 85, lineY, 1.5, TEKS);
    txt(penerima || '-', ttdPCx, lineY + 24, { bold: true, size: 13.5, align: 'center' });
  }

  /* ---------- kolom sisi (foto nota) ---------- */
  if (SIDE) {
    garis(CW, 78, CW, LH, 1.5, GARIS);
    const bx = CW + 16, bw = SIDE - 32, by = 78 + 16, bh = LH - by - 16;
    const r = Math.min(bw / imSisi.width, bh / imSisi.height);
    const iw = imSisi.width * r, ih = imSisi.height * r;
    g.drawImage(imSisi, bx + (bw - iw) / 2, by + (bh - ih) / 2, iw, ih);
  }

  /* garis tepi kwitansi (tanpa skala) */
  g.setTransform(S, 0, 0, S, 0, 0);
  g.strokeStyle = HIJAU; g.lineWidth = 3; g.strokeRect(1.5, 1.5, W - 3, H - 3);

  return cv;
}

/** Buka pratinjau kwitansi BKK dari baris Jurnal Kas Keluar (cetak: hanya kwitansi) */
async function bukaKwitansiBKK(id) {
  const j = JLIST.find(x => x.id === id);
  if (!j) return toast('Jurnal tidak ditemukan', 'error');
  if (jurnalKasKhusus(j)) return toast('Pengeluaran kas khusus tidak memakai kwitansi kas keluar', 'error');
  let set;
  try { set = await API.get('/api/pengaturan'); }
  catch (e) { return toast('Gagal memuat pengaturan: ' + e.message, 'error'); }
  openModal('🧾 Kwitansi BKK ' + (j.no_bkk || ''), `
    <div class="kw-print-area"><div class="kw-prev" id="kw-prev-bkk"><p class="muted">Membuat pratinjau…</p></div></div>`,
    `<button class="btn" onclick="closeModal()">Tutup</button>
     <button class="btn btn-primary" id="kw-bkk-print">🖨️ Cetak Kwitansi</button>
     <button class="btn btn-gold" id="kw-bkk-png">⬇ Simpan PNG</button>`, 720);
  document.body.classList.add('print-modal');
  isiPratinjauKwitansi(j, set, () => kwitansiBkkCanvas(j, set), '#kw-prev-bkk');
  $('#kw-bkk-print').onclick = () => cetakKwitansiCanvas(() => kwitansiBkkCanvas(j, set));
  $('#kw-bkk-png').onclick = async () => {
    let cv;
    try { cv = await kwitansiBkkCanvas(j, set); }
    catch (e) { return toast('Gagal membuat gambar kwitansi: ' + e.message, 'error'); }
    cv.toBlob(b => {
      if (!b) return toast('Gagal membuat gambar kwitansi', 'error');
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url; a.download = 'Kwitansi_' + (j.no_bkk || 'BKK') + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Kwitansi PNG diunduh');
    }, 'image/png');
  };
}

/* =========================================================
   SKALA CETAK KWITANSI — sepertiga halaman s/d maksimal setengah halaman
   ========================================================= */
/* elemen yang diskalakan: pembungkus .kw-doc bila ada (strip bawah ikut), else .kw-receipt */
function kwElemenCetak() {
  const out = [];
  $$('.kw-receipt').forEach(el => {
    const d = el.closest('.kw-doc');
    if (d) { if (!out.includes(d)) out.push(d); } else out.push(el);
  });
  return out;
}
function kwSkalaCetak() {
  const MM = 96 / 25.4;
  const tinggiHalaman = (297 - 24) * MM;      // A4 (297 mm) − margin @page 12 mm atas+bawah
  const minH = tinggiHalaman / 3, maxH = tinggiHalaman / 2;
  kwElemenCetak().forEach(el => {
    el.style.zoom = ''; el.style.transform = ''; el.style.width = ''; el.style.marginBottom = '';
    if (!el.getClientRects().length) return;
    const h = el.offsetHeight;
    if (!h) return;
    let s = 1;
    if (h > maxH) { s = maxH / h; } else if (h < minH) { s = minH / h; }
    if (Math.abs(s - 1) < 0.03) return;
    if (window.CSS && CSS.supports && CSS.supports('zoom', '1')) {
      el.style.zoom = s;                       // zoom ikut mengatur tinggi tata letak (pembagian halaman benar)
    } else {
      el.style.transform = 'scale(' + s + ')';
      el.style.transformOrigin = 'top left';
      el.style.marginBottom = (h * (s - 1)) + 'px';
    }
    el.style.width = (100 / s) + '%';
  });
}
window.addEventListener('beforeprint', kwSkalaCetak);
window.addEventListener('afterprint', () => kwElemenCetak().forEach(el => {
  el.style.zoom = ''; el.style.transform = ''; el.style.width = ''; el.style.marginBottom = '';
}));

/* Pratinjau = gambar kanvas yang SAMA PERSIS dengan Cetak / Simpan PNG / WhatsApp
   (WYSIWYG) — user tidak melihat satu tata letak lalu mencetak tata letak lain. */
async function isiPratinjauKwitansi(it, set, buatCanvas, boxSel) {
  const box = $(boxSel || '#kw-prev');
  if (!box || !it) return;
  const no = it.no_bkm || it.no_bkk || '';
  try {
    const cv = await buatCanvas();
    if (!box.isConnected) return;
    const img = document.createElement('img');
    img.alt = 'Kwitansi ' + no;
    img.src = cv.toDataURL('image/png');
    box.innerHTML = '';
    box.appendChild(img);
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="muted">Gagal membuat pratinjau: ${esc(e.message)}</p>`;
  }
}

async function pageKwitansi() {
  const f = STATE.kwitansi = Object.assign({ q: '', dari: '', sampai: '', pilih: '', lihat: false }, STATE.kwitansi);
  const qs = new URLSearchParams({ limit: '300' });
  if (f.q) qs.set('q', f.q);
  if (f.dari) qs.set('dari', f.dari);
  if (f.sampai) qs.set('sampai', f.sampai);

  const [data, set] = await Promise.all([
    API.get('/api/kwitansi?' + qs),
    API.get('/api/pengaturan')
  ]);
  const list = Array.isArray(data.list) ? data.list : [];
  const it = list.find(x => x.no_bkm === f.pilih) || list[0] || null;
  f.pilih = it ? it.no_bkm : '';

  cariSebelum('k-q');
  $('#content').innerHTML = `
    <div class="filters card card-pad">
      <div class="field grow"><label>Cari</label><input id="k-q" value="${esc(f.q)}" placeholder="No BKM, nama, kelas, akun, atau tagihan…"></div>
      <div class="field"><label>Dari</label><input type="date" id="k-dari" value="${f.dari}"></div>
      <div class="field"><label>Sampai</label><input type="date" id="k-sampai" value="${f.sampai}"></div>
      <button class="btn" id="k-reset">Reset</button>
      <button class="btn" id="k-refresh">🔄 Muat Ulang</button>
      <button class="btn btn-gold" id="k-cetak-top">🖨️ Cetak Kwitansi</button>
    </div>

    <div class="grid kw-grid">
      <div class="card no-print">
        <div class="card-head"><h3>📒 Daftar Penerimaan / BKM (${list.length})</h3><span class="muted">Klik baris utk pilih kwitansi</span></div>
        <div class="table-wrap kw-list">
          ${list.length ? `<table>
            <thead><tr><th>Tanggal</th><th>No BKM</th><th>Nama</th><th>No WA Wali</th><th>Untuk</th><th class="num">Nominal</th></tr></thead>
            <tbody>${list.map(x => `<tr class="kw-row ${it && x.no_bkm === it.no_bkm ? 'on' : ''}" data-kw="${esc(x.no_bkm)}">
              <td class="nowrap">${tglLabel(x.tanggal)}</td>
              <td class="nowrap"><strong>${esc(x.no_bkm)}</strong></td>
              <td>${esc(x.nama)}${x.kelas ? ` <span class="muted">· ${esc(x.kelas)}</span>` : ''}</td>
              <td class="nowrap muted">${esc(x.no_wa || x.no_wa_santri || '—')}</td>
              <td>${esc(x.label_tagihan || x.keterangan || x.akun || '-')}${x.jumlah_item > 1 ? ` <span class="badge sebagian">${x.jumlah_item} trx</span>` : ''}${x.bukti_transfer ? ' <span class="bukti-mark" title="Ada foto bukti transfer">📷</span>' : ''}</td>
              <td class="num pos">${fmt(x.nominal)}</td>
            </tr>`).join('')}</tbody>
          </table>` : `<div class="empty"><div class="empty-ico">🧾</div><p>Belum ada penerimaan (BKM) pada filter ini.<br>Entry kas masuk dulu di <strong>Jurnal Kas</strong>.</p></div>`}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="flex" style="gap:8px;flex-wrap:wrap;min-width:0">
            <h3>🧾 Pratinjau Kwitansi</h3>
            <span class="muted">${it ? esc(it.no_bkm) + ' — ' + esc(it.nama) + (f.lihat ? '' : ' · tersembunyi') : 'belum dipilih'}</span>
          </div>
          <div class="flex no-print" style="gap:2px">
            <button class="btn-icon" id="k-lihat" ${it ? '' : 'disabled'} title="${it ? (f.lihat ? 'Sembunyikan pratinjau' : 'Lihat pratinjau ' + esc(it.no_bkm)) : 'Pilih dulu salah satu BKM'}">${f.lihat ? '🙈' : '👁️'}</button>
            <button class="btn-icon" id="k-cetak" ${it ? '' : 'disabled'} title="Cetak kwitansi">🖨️</button>
            <button class="btn-icon" id="k-wa" ${it ? '' : 'disabled'} title="Kirim WhatsApp ke wali">📱</button>
            <button class="btn-icon" id="k-png" ${it ? '' : 'disabled'} title="Simpan PNG">⬇️</button>
            <button class="btn-icon" id="k-riwayat" title="Riwayat kirim WhatsApp">🕓</button>
          </div>
        </div>
        ${it ? (f.lihat ? `<div class="card-pad"><div class="kw-prev" id="kw-prev"><p class="muted">Membuat pratinjau…</p></div></div>` : '')
            : `<div class="card-pad">${kwReceiptHTML(null, set)}</div>`}
      </div>
    </div>

    <div class="card mt no-print" id="kw-riwayat" hidden>
      <div class="card-head"><h3>🕓 Riwayat Kirim WhatsApp</h3><button class="btn btn-sm" id="k-riwayat-close">Tutup</button></div>
      <div class="table-wrap" id="k-riwayat-body"></div>
    </div>`;

  /* --- filter --- */
  pasangCari('k-q', () => STATE.kwitansi, () => pageKwitansi());
  ['k-dari', 'k-sampai'].forEach(id => $('#' + id).onchange = () => { f.dari = $('#k-dari').value; f.sampai = $('#k-sampai').value; pageKwitansi(); });
  $('#k-reset').onclick = () => { STATE.kwitansi = { pilih: f.pilih }; pageKwitansi(); };
  $('#k-refresh').onclick = () => pageKwitansi();
  $$('[data-kw]').forEach(r => r.onclick = () => { f.pilih = r.dataset.kw; f.lihat = false; pageKwitansi(); });

  /* --- riwayat --- */
  const muatRiwayat = async () => {
    const box = $('#k-riwayat-body');
    try {
      const r = await API.get('/api/kwitansi?act=riwayat');
      const rl = Array.isArray(r.list) ? r.list : [];
      box.innerHTML = rl.length ? `<table>
        <thead><tr><th>Dibuat</th><th>Dokumen</th><th>Nama</th><th>No HP</th><th>Status</th><th>Catatan</th><th></th></tr></thead>
        <tbody>${rl.map(a => `<tr>
          <td class="nowrap">${a.dibuat ? tglLabel(String(a.dibuat).slice(0, 10)) : '-'} <span class="muted">${String(a.dibuat || '').slice(11, 16)}</span></td>
          <td class="nowrap"><span class="badge ${a.tipe === 'surat' ? 'sebagian' : 'lunas'}">${a.tipe === 'surat' ? 'Surat' : a.tipe === 'akun' ? 'Akun' : 'Kwitansi'}</span><br><strong>${esc(a.ref || a.no_bkm || '-')}</strong></td>
          <td>${esc(a.nama)}</td>
          <td class="nowrap">${esc(a.no_hp)}</td>
          <td><span class="badge ${a.status === 'terkirim' ? 'lunas' : a.status === 'gagal' ? 'belum' : 'sebagian'}">${esc(a.status || '-')}</span></td>
          <td class="muted">${esc(a.catatan || '')}</td>
          <td class="actions">${a.status === 'gagal' || a.status === 'batal' ? `<button class="btn btn-sm" data-kwulang="${esc(a.id)}" title="Masukkan kembali ke antrean kirim">🔁 Kirim ulang</button>` : ''}</td>
        </tr>`).join('')}</tbody></table>` : `<div class="empty"><div class="empty-ico">🕓</div><p>Belum ada riwayat kirim.</p></div>`;
      $$('[data-kwulang]').forEach(b => b.onclick = async () => {
        b.disabled = true;
        try {
          await API.post('/api/kwitansi', { act: 'kirim-ulang', id: b.dataset.kwulang });
          toast('Masuk antrean kirim lagi — tunggu beberapa detik lalu muat ulang riwayat');
          muatRiwayat();
        } catch (e) { toast(e.message, 'error'); b.disabled = false; }
      });
    } catch (e) { box.innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; }
  };
  $('#k-riwayat').onclick = () => { $('#kw-riwayat').hidden = false; muatRiwayat(); $('#kw-riwayat').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  $('#k-riwayat-close').onclick = () => { $('#kw-riwayat').hidden = true; };

  /* --- cetak: sama persis dengan PNG unduhan (gambar canvas) --- */
  const cetakIni = () => {
    if (!it) return toast('Pilih dulu salah satu BKM', 'error');
    return cetakKwitansiCanvas(() => kwitansiCanvas(it, set));
  };
  const btnCetak = $('#k-cetak');
  if (btnCetak) btnCetak.onclick = cetakIni;
  const btnCetakTop = $('#k-cetak-top');
  if (btnCetakTop) btnCetakTop.onclick = cetakIni;

  /* --- lihat / sembunyikan pratinjau --- */
  const btnLihat = $('#k-lihat');
  if (btnLihat && it) btnLihat.onclick = () => { f.lihat = !f.lihat; pageKwitansi(); };
  if (it && f.lihat) isiPratinjauKwitansi(it, set, () => kwitansiCanvas(it, set));

  /* --- simpan PNG --- */
  const btnPng = $('#k-png');
  if (btnPng && it) btnPng.onclick = async () => {
    let cv;
    try { cv = await kwitansiCanvas(it, set); }
    catch (e) { return toast('Gagal membuat gambar kwitansi: ' + e.message, 'error'); }
    cv.toBlob(b => {
      if (!b) return toast('Gagal membuat gambar kwitansi', 'error');
      const url = URL.createObjectURL(b);
      const a = document.createElement('a');
      a.href = url; a.download = 'Kwitansi_' + it.no_bkm + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast('Kwitansi PNG diunduh');
    }, 'image/png');
  };

  /* --- kirim WhatsApp: langsung antre + gambar kwitansi, tanpa dialog pilihan --- */
  const btnWa = $('#k-wa');
  if (btnWa && it) btnWa.onclick = async () => {
    const hp = String(it.no_wa || it.no_wa_santri || '').trim();
    if (!hp) return toast('Tidak ada No WA wali untuk BKM ini — isi dulu di Data Santri', 'error');
    btnWa.disabled = true;
    try {
      const pesan = `Assalamualaikum.${it.nama ? ' ' + it.nama : ''}\nTerlampir kwitansi penerimaan No. ${it.no_bkm} sebesar ${fmt(it.nominal)}${it.label_tagihan ? ' untuk ' + it.label_tagihan : ''}.\n- ${set.nama_pesantren}`;
    const gambar = (await kwitansiCanvas(it, set)).toDataURL('image/png');
      await API.post('/api/kwitansi', {
        act: 'kirim-wa', no_bkm: it.no_bkm,
        nama: it.nama || '', no_hp: hp,
        pesan, gambar
      });
      toast('Kwitansi masuk antrean kirim WhatsApp');
      await pageKwitansi();
      const rw = $('#kw-riwayat');
      if (rw) { rw.hidden = false; muatRiwayat(); }
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btnWa.isConnected) btnWa.disabled = false; }
  };
}

/* =========================================================
   PENGATURAN
   ========================================================= */
async function pagePengaturan() {
  const p = await API.get('/api/pengaturan');
  $('#content').innerHTML = `
    <div class="tabs set-nav no-print" id="set-nav">
      <button type="button" class="tab on" data-sec="sec-profil">🕌 Profil</button>
      <button type="button" class="tab" data-sec="sec-kategori">🗂️ Kategori</button>
      <button type="button" class="tab" data-sec="sec-akun">📚 Akun Kas</button>
      <button type="button" class="tab" data-sec="akun-login">🔐 Akun Login</button>
      <button type="button" class="tab" data-sec="sec-backup">💾 Backup</button>
      <button type="button" class="tab" data-sec="sec-wa">🔗 WA Bridge</button>
      <button type="button" class="tab" data-sec="sec-drive">☁️ Google Drive</button>
      <button type="button" class="tab" data-sec="sec-zona">⚠️ Zona Berbahaya</button>
    </div>
    <div class="grid grid-2">
      <div class="card" id="sec-profil">
        <div class="card-head"><h3>🕌 Profil Pesantren</h3></div>
        <div class="card-pad">
          <div class="form-grid">
            <div class="field full"><label>Nama Pesantren</label><input id="p-nama" value="${esc(p.nama_pesantren)}"></div>
            <div class="field full"><label>Alamat / Sekretariat</label><textarea id="p-alamat">${esc(p.alamat)}</textarea></div>
            <div class="field"><label>Web (kop surat)</label><input id="p-web" value="${esc(p.web || '')}" placeholder="ponpesashshidiq.com"></div>
            <div class="field"><label>Telp/Hp (kop surat)</label><input id="p-telp" value="${esc(p.telp || '')}" placeholder="085642010902"></div>
            <div class="field"><label>Tahun Ajaran</label><input id="p-ta" value="${esc(p.tahun_ajaran)}" placeholder="2025/2026"><span class="hint">Berlaku untuk tahun aktif saja — tiap tahun (2026, 2027, …) menyimpan Tahun Ajaran sendiri untuk kop cetak/PDF.</span></div>
            <div class="field"><label>📅 Tanggal Kepulangan</label><input type="date" id="p-kepulangan" value="${esc(p.tanggal_kepulangan || '')}"><span class="hint">Acuan Kartu Kepulangan: rencana bayar/angsur wali wajib setelah tanggal ini; santri belum lunas setelah tanggal ini kartunya terkunci sampai lunas.</span></div>
            <div class="field"><label>Logo Teks (2-3 huruf)</label><input id="p-logo" value="${esc(p.logo_teks)}" maxlength="3" placeholder="PP"></div>
            <div class="field"><label>Kota (footer kwitansi)</label><input id="p-kota" value="${esc(p.kota || '')}" placeholder="Ngawen"><span class="hint">Dipakai utk "Kota, tanggal" pada kwitansi.</span></div>
            <div class="field"><label>Saldo Awal Kas (Rp)</label><input type="number" id="p-saldo" value="${p.saldo_awal}" step="1000"><span class="hint">Saldo kas tunai/cash sebelum transaksi dicatat — saldo awal tiap bank diatur lewat tombol ⚙ Saldo Awal di Saldo Akun Pemasukan.</span></div>

            <div class="field full"><label>🖼️ Logo Pesantren (gambar)</label>
              <div class="upload-row">
                <img class="up-prev" id="p-logo-prev" src="${esc(p.logo || '')}" ${p.logo ? '' : 'hidden'} alt="logo">
                <input type="file" id="p-logo-file" accept="image/*" hidden>
                <button type="button" class="btn btn-sm" id="p-logo-pick">Pilih gambar logo</button>
                <button type="button" class="btn btn-sm btn-danger" id="p-logo-del" ${p.logo ? '' : 'hidden'}>Hapus logo</button>
                <span class="hint">Dipakai di kop kwitansi — PNG transparan disarankan.</span>
              </div>
            </div>
            <div class="field"><label>Nama Mudir</label><input id="p-mudir" value="${esc(p.nama_mudir || '')}" placeholder="nama mudir pesantren"></div>
            <div class="field"><label>Nama Bendahara</label><input id="p-bendahara" value="${esc(p.nama_bendahara || '')}" placeholder="nama bendahara"></div>
            <div class="field"><label>✍️ Tanda Tangan Mudir</label>
              <div class="upload-row">
                <img class="up-prev ttd" id="p-ttdm-prev" src="${esc(p.ttd_mudir || '')}" ${p.ttd_mudir ? '' : 'hidden'} alt="ttd mudir">
                <input type="file" id="p-ttdm-file" accept="image/*" hidden>
                <button type="button" class="btn btn-sm" id="p-ttdm-pick">Pilih gambar TTD</button>
              </div>
            </div>
            <div class="field"><label>✍️ Tanda Tangan Bendahara</label>
              <div class="upload-row">
                <img class="up-prev ttd" id="p-ttdb-prev" src="${esc(p.ttd_bendahara || '')}" ${p.ttd_bendahara ? '' : 'hidden'} alt="ttd bendahara">
                <input type="file" id="p-ttdb-file" accept="image/*" hidden>
                <button type="button" class="btn btn-sm" id="p-ttdb-pick">Pilih gambar TTD</button>
              </div>
            </div>
            <div class="field full"><label>⭕ Foto / Gambar Cap</label>
              <div class="upload-row">
                <img class="up-prev cap" id="p-cap-prev" src="${esc(p.cap || '')}" ${p.cap ? '' : 'hidden'} alt="cap">
                <input type="file" id="p-cap-file" accept="image/*" hidden>
                <button type="button" class="btn btn-sm" id="p-cap-pick">Pilih gambar cap</button>
                <span class="hint">Cap ditempel otomatis di kwitansi bersama tanda tangan bendahara.</span>
              </div>
            </div>
          </div>
          <button class="btn btn-primary mt" style="margin-top:16px" id="p-save">💾 Simpan Pengaturan</button>
        </div>
      </div>

      <div class="card" id="sec-kategori">
        <div class="card-head"><h3>🗂️ Kategori Transaksi</h3><button class="btn btn-sm btn-primary" id="k-add">＋ Tambah</button></div>
        <div class="table-wrap" id="k-list"></div>
      </div>
    </div>

    <div class="card mt" id="sec-akun">
      <div class="card-head"><h3>📚 Akun Pemasukan &amp; Pengeluaran</h3>
        <button class="btn btn-sm btn-primary" id="ak-add">＋ Tambah Akun</button></div>
      <div class="card-pad">
        <p class="hint" style="margin-top:0">Kelola daftar akun yang muncul pada form Jurnal Kas
          (<strong>Akun Pemasukan</strong>, <strong>Akun Pengeluaran</strong> &amp; <strong>Sumber Dana</strong>).
          Akun baru langsung bisa dipakai; mengubah nama ikut menyesuaikan seluruh jurnal lama.
          Kolom <strong>Saldo Awal</strong> pada akun pemasukan diisi angka saldo sebelum periode — ikut menambah
          <strong>Saldo Akhir</strong> pada Laporan Saldo, Laporan Keuangan &amp; Buku Besar (akun 🔒 kas khusus diatur per santri di Data Santri).
          Akun bertanda 🔒 tidak bisa diubah/dihapus.</p>
        <div class="grid grid-2">
          <div>
            <strong>⬆️ Akun Pemasukan</strong>
            <div class="table-wrap mt" id="ak-tb-masuk"></div>
          </div>
          <div>
            <strong>⬇️ Akun Pengeluaran</strong>
            <div class="table-wrap mt" id="ak-tb-keluar"></div>
          </div>
        </div>
      </div>
    </div>

    <div id="akun-login" class="mt"></div>

    <div class="grid grid-3 mt" id="sec-backup">
      <div class="card card-pad">
        <strong>⬇️ Backup Data</strong>
        <p class="muted" style="margin:8px 0 12px;font-size:12.5px">Unduh seluruh data (santri, kas, iuran) sebagai file JSON.</p>
        <button class="btn btn-block" id="b-backup">Unduh Backup</button>
      </div>
      <div class="card card-pad">
        <strong>⬆️ Restore Data</strong>
        <p class="muted" style="margin:8px 0 12px;font-size:12.5px">Pulihkan data dari file backup JSON. Data saat ini akan ditimpa.</p>
        <input type="file" id="b-file" accept="application/json" hidden>
        <button class="btn btn-block" id="b-restore">Pilih File Backup</button>
      </div>
      <div class="card card-pad">
        <strong>🧪 Data Demo</strong>
        <p class="muted" style="margin:8px 0 12px;font-size:12.5px">Muat contoh data (30 santri, kas & iuran 3 bulan) untuk mencoba aplikasi.</p>
        <button class="btn btn-gold btn-block" id="b-demo">Muat Data Demo</button>
      </div>
    </div>

    <div class="card mt" id="sec-wa">
      <div class="card-head"><h3>🔗 Koneksi WA Bridge</h3><span class="badge belum" id="wa-status">…</span></div>
      <div class="card-pad">
        <p class="hint" style="margin-top:0">Hubungkan ke WA Bridge (Node) agar laporan terkirim ke WhatsApp wali.<br>
          Bridge: <code>npm install</code> lalu <code>npm start</code> di folder <code>bot/</code> (isi <code>API_URL</code> &amp; <code>PORT</code>, opsional <code>WA_KEY</code>), lalu tekan <strong>Cek Status Bridge</strong> dan scan QR.<br>
          Panggilan ke bridge diteruskan server (<code>api.php</code>), jadi bridge diakses dari server — bukan langsung dari browser.</p>
        <div class="form-grid">
          <div class="field"><label>URL Bridge (contoh: http://127.0.0.1:3210 atau https://wa.example.com)</label>
            <input id="wb-url" placeholder="http://127.0.0.1:3210" value="${esc(p.wa_bridge_url || '')}" autocomplete="off"></div>
          <div class="field"><label>Key Bridge (X-WA-Key)</label>
            <input id="wb-key" placeholder="WA_KEY di bot (opsional)" value="${esc(p.wa_bridge_key || '')}" autocomplete="off"></div>
        </div>
        <div class="wb-baris">
          <span class="wb-switch" id="wb-switch"></span>
          <span id="wb-aktif-label">WhatsApp Aktif: <strong>—</strong></span>
        </div>
        <div class="wb-baris" style="margin-top:8px">
          <span class="wb-switch" id="wk-switch" role="switch" title="Klik untuk on/off"></span>
          <span id="wk-label">WA Otomatis Pengeluaran Akun Khusus: <strong>—</strong></span>
        </div>
        <p class="hint" style="margin:4px 0 12px">Saat <strong>AKTIF</strong>, setiap kas keluar dengan sumber dana <strong>uang saku / tabungan / tagihan lain</strong> otomatis mengantre pesan info (nama, nominal, sisa saldo) ke WA wali santri — nomor dari Data Santri. Sakelar ini berlaku untuk entry, edit &amp; pembagian massal.</p>
        <div class="flex" style="gap:8px;flex-wrap:wrap">
          <button class="btn" id="wb-cek">🔍 Cek Status Bridge</button>
          <button class="btn" id="wb-tes">⚡ Tes Koneksi</button>
          <button class="btn btn-primary" id="wb-rekap-pilih">📤 Tes Kirim Rekap (Pilih Santri)</button>
          <button class="btn btn-success" id="wb-rekap-semua">📣 Kirim Rekap Sekarang (Semua)</button>
        </div>
        <div class="wb-antrian">
          <div style="flex:1;min-width:260px">
            <div style="font-size:13.5px">Status Antrian Pengiriman: <span id="wb-antri-txt">memuat…</span></div>
            <p class="hint" id="wb-antri-sub" style="margin:4px 0 0">—</p>
          </div>
          <div class="flex" style="gap:8px">
            <button class="btn" id="wb-antri-refresh">Perbarui Antrian</button>
            <button class="btn btn-danger" id="wb-antri-batal" disabled>Batalkan Pengiriman</button>
          </div>
        </div>
      </div>
      <div class="card-pad" style="border-top:1px solid var(--border);padding-bottom:0"><strong>🔑 Login / QR &amp; Kode Pairing</strong></div>
      <div class="card-pad wa-login">
        <div class="wa-qr-box">
          <div id="wa-qr" class="wa-qr-cv"><div class="wa-qr-ph">Menunggu QR<br>dari bot…</div></div>
          <p class="hint" id="wa-qr-hint" style="text-align:center;margin:8px 0 0" hidden>Menunggu QR dari bot…</p>
        </div>
        <div class="wa-side">
          <label style="font-weight:600">🔑 Kode Pairing (8 karakter)</label>
          <div class="wa-kode" id="wa-kode">— — — — — — — —</div>
          <div class="field mt">
            <label>Nomor Telepon WhatsApp (HP yang akan ditautkan)</label>
            <input id="wa-no" placeholder="081234567890" inputmode="tel" autocomplete="tel">
          </div>
          <div class="flex" style="gap:8px;flex-wrap:wrap">
            <button class="btn btn-primary" id="wa-gen">🔑 Minta Kode Pairing</button>
            <button class="btn" id="wa-refresh">🔄 Muat Status</button>
            <button class="btn btn-danger" id="wa-logout">⏏️ Keluar</button>
          </div>
          <p class="hint"><strong>Cara 1 — Scan QR:</strong> buka WhatsApp di HP → <strong>Perangkat tertaut → Tautkan perangkat</strong>, lalu scan QR di kotak kiri.</p>
          <p class="hint"><strong>Cara 2 — Kode pairing:</strong> isi nomor telepon di atas → klik <strong>Minta Kode Pairing</strong> → tunggu kode 8 karakter muncul → di HP buka WhatsApp → <strong>Perangkat tertaut → Tautkan dengan nomor telepon</strong> → masukkan kode itu. Kode pairing <em>hanya bisa dibuat saat bot sedang berjalan</em> (<code>node bot/index.js</code>).</p>
          <p class="hint">Bot WA Web (Baileys) mengirim QR/status ke <code>POST api.php?p=wa</code> dan memproses permintaan kode pairing — QR akan tampil di kotak ini.</p>
          <p class="hint muted" id="wa-updated"></p>
        </div>
      </div>
    </div>

    <div class="card mt" id="sec-drive">
      <div class="card-head"><h3>☁️ Arsip Google Drive</h3><span class="badge belum" id="gd-badge">…</span></div>
      <div class="card-pad">
        <p class="hint" style="margin-top:0">Foto bukti transfer, foto nota, tanda tangan penerima &amp; PNG kwitansi disalin ke <strong>folder Google Drive</strong> milik pesantren; file di hosting dipangkas otomatis setelah N hari sehingga hosting tidak membengkak. Cetak, pratinjau &amp; kirim WhatsApp tetap memakai gambar resolusi penuh — bila file lokal sudah dipangkas, server mengambilnya kembali dari Drive. Arsip Drive tidak ikut terhapus saat foto dihapus dari jurnal.</p>
        <div class="form-grid">
          <div class="field full"><label>ID Folder Tujuan</label>
            <input id="gd-folder" placeholder="1AbCdEfGhIjKlMnOpQrStUvWxYz" value="${esc(p.gdrive_folder || '')}" autocomplete="off">
            <span class="hint">Buka folder di Drive, lalu salin ID dari URL: <code>drive.google.com/drive/folders/<strong>IDI_NI</strong></code> — atau tekan <em>Daftar Folder</em> untuk memilih.</span></div>
          <div class="field"><label>Pangkas file lokal setelah (hari)</label>
            <input type="number" id="gd-cache" min="0" max="3650" step="1" value="${Number(p.gdrive_cache_hari ?? 90)}">
            <span class="hint">0 = file lokal tidak pernah dipangkas (Drive tetap jadi salinan cadangan).</span></div>
          <div class="field"><label>Ringkasan</label>
            <div class="hint" id="gd-info" style="padding-top:6px">memuat…</div></div>
        </div>
        <div class="wb-baris">
          <span class="wb-switch" id="gd-switch"></span>
          <span id="gd-aktif-label">Arsip Drive: <strong>—</strong></span>
        </div>
        <div class="flex" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" id="gd-simpan">💾 Simpan Pengaturan</button>
          <button class="btn" id="gd-uji">🔍 Tes Koneksi</button>
          <button class="btn" id="gd-folder-list">📁 Daftar Folder</button>
          <button class="btn" id="gd-pangkas">🧹 Unggah &amp; Pangkas Sekarang</button>
        </div>
        <div class="field mt"><label>Kunci Service Account (file JSON)</label>
          <input type="file" id="gd-sa-file" accept=".json,application/json" hidden>
          <div class="flex" style="gap:8px;flex-wrap:wrap">
            <button class="btn" id="gd-sa-pick">🔑 Pilih file JSON</button>
            <span class="hint" id="gd-sa-info" style="align-self:center">belum ada kunci</span>
          </div>
          <span class="hint">Ambil dari Google Cloud Console → <em>APIs &amp; Services → Credentials → Service account → Keys → Create new key (JSON)</em>. File disimpan di <code>data/gdrive-sa.json</code> dan tidak ikut terbaca publik. Jangan lupa aktifkan <strong>Google Drive API</strong> dan share folder tujuan ke <em>email service account</em> sebagai <strong>Editor</strong>.</span>
        </div>
        <p class="hint muted" id="gd-pesan" style="margin-bottom:0"></p>
      </div>
    </div>

    <div class="card card-pad mt" id="sec-zona" style="border-color:#fecaca">
      <strong style="color:var(--red)">⚠️ Zona Berbahaya</strong>
      <p class="muted" style="margin:8px 0 12px;font-size:12.5px">Kosongkan <em>seluruh</em> data aplikasi (santri, kas, iuran, kategori). Tindakan ini tidak bisa dibatalkan.</p>
      <button class="btn btn-danger" id="b-reset">🗑️ Kosongkan Semua Data</button>
    </div>

    <div class="card card-pad mt">
      <strong>ℹ️ Tentang Aplikasi</strong>
      <p class="muted" style="margin-top:8px;font-size:12.5px;line-height:1.7">
        Aplikasi Keuangan Pondok Pesantren v1.1 (shared hosting) — kas harian, iuran santri otomatis tercatat sebagai pemasukan,
        laporan siap cetak, penyimpanan lokal (file <code>data/db.json</code>) tanpa database & tanpa Node.js.
        Cukup upload folder ini ke <code>public_html</code> via File Manager/FTP.
      </p>
    </div>`;

  /* --- unggah gambar (logo / TTD / cap): gambarKeDataUri kini fungsi global (dipakai juga
         utk cover laporan pada halaman Cetak) --- */
  const pasangUnggah = (pick, file, prev) => {
    const bPick = $('#' + pick), bFile = $('#' + file), bPrev = $('#' + prev);
    if (!bPick || !bFile || !bPrev) return;
    bPick.onclick = () => bFile.click();
    bFile.onchange = async () => {
      const f = bFile.files[0];
      bFile.value = '';
      if (!f) return;
      const tipe = f.type || ('x/' + (f.name.split('.').pop() || ''));
      if (!/^image\//i.test(tipe)) return toast('File harus berupa gambar', 'error');
      if (f.size > 8 * 1024 * 1024) return toast('Ukuran gambar maks 8 MB', 'error');
      const label = bPick.textContent;
      bPick.disabled = true; bPick.textContent = 'Memproses…';
      try {
        const b64 = await gambarKeDataUri(f);
        bPrev.src = b64; bPrev.hidden = false; bPrev.dataset.b64 = b64;
        const err = bPrev.nextElementSibling;
        if (err && err.classList.contains('up-err')) err.remove();
      } catch (e) { toast(e.message, 'error'); }
      finally { bPick.disabled = false; bPick.textContent = label; }
    };
  };
  pasangUnggah('p-logo-pick', 'p-logo-file', 'p-logo-prev');
  pasangUnggah('p-ttdm-pick', 'p-ttdm-file', 'p-ttdm-prev');
  pasangUnggah('p-ttdb-pick', 'p-ttdb-file', 'p-ttdb-prev');
  pasangUnggah('p-cap-pick', 'p-cap-file', 'p-cap-prev');

  /* --- hapus logo: langsung ke server, tampilan kembali ke logo teks --- */
  const btnHapusLogo = $('#p-logo-del');
  if (btnHapusLogo) btnHapusLogo.onclick = async () => {
    const prev = $('#p-logo-prev');
    btnHapusLogo.disabled = true;
    try {
      await API.put('/api/pengaturan', { logo: '' });
      if (prev) { prev.removeAttribute('src'); delete prev.dataset.b64; prev.hidden = true; }
      const err = prev && prev.nextElementSibling;
      if (err && err.classList.contains('up-err')) err.remove();
      btnHapusLogo.hidden = true;
      loadHeader();
      toast('Logo dihapus — kembali ke logo teks');
    } catch (e) { toast(e.message, 'error'); }
    finally { if (btnHapusLogo.isConnected) btnHapusLogo.disabled = false; }
  };

  /* path tersimpan menunjuk file yang tak ada (404) → sembunyikan gambar rusak,
     tampilkan petunjuk supaya user tahu harus memilih ulang */
  $$('.up-prev').forEach((im) => {
    const tandai = () => {
      if (!im.getAttribute('src') || im.dataset.b64) return;
      im.hidden = true;
      if (im.nextElementSibling && im.nextElementSibling.classList.contains('up-err')) return;
      const s = document.createElement('span');
      s.className = 'hint up-err';
      s.textContent = '⚠ Gambar tidak ditemukan di server — pilih ulang lalu Simpan.';
      im.insertAdjacentElement('afterend', s);
    };
    im.addEventListener('error', tandai);
    if (im.complete && im.naturalWidth === 0) tandai();
  });

  $('#p-save').onclick = async () => {
    try {
      const payload = {
        nama_pesantren: $('#p-nama').value.trim(), alamat: $('#p-alamat').value.trim(),
        kota: ($('#p-kota') ? $('#p-kota').value.trim() : ''),
        web: ($('#p-web') ? $('#p-web').value.trim() : ''),
        telp: ($('#p-telp') ? $('#p-telp').value.trim() : ''),
        tahun_ajaran: $('#p-ta').value.trim(), logo_teks: $('#p-logo').value.trim().toUpperCase(),
        tanggal_kepulangan: ($('#p-kepulangan') ? $('#p-kepulangan').value.trim() : ''),
        saldo_awal: Number($('#p-saldo').value) || 0,
        nama_mudir: ($('#p-mudir') ? $('#p-mudir').value.trim() : ''),
        nama_bendahara: ($('#p-bendahara') ? $('#p-bendahara').value.trim() : '')
      };
      const ambilB64 = (id) => { const el = $(id); return el && el.dataset && el.dataset.b64 ? el.dataset.b64 : ''; };
      const bLogo = ambilB64('#p-logo-prev');   if (bLogo) payload.logo_b64 = bLogo;
      const bTtdM = ambilB64('#p-ttdm-prev');   if (bTtdM) payload.ttd_mudir_b64 = bTtdM;
      const bTtdB = ambilB64('#p-ttdb-prev');   if (bTtdB) payload.ttd_bendahara_b64 = bTtdB;
      const bCap  = ambilB64('#p-cap-prev');    if (bCap)  payload.cap_b64 = bCap;

      const tombol = $('#p-save');
      const teks = tombol.textContent;
      tombol.disabled = true; tombol.textContent = 'Menyimpan…';
      let hasil;
      try { hasil = await API.put('/api/pengaturan', payload); }
      finally { tombol.disabled = false; tombol.textContent = teks; }

      /* pastikan gambar benar-benar diterima server, bukan hanya "tersimpan" */
      const cek = [
        ['logo', bLogo, '#p-logo-prev'], ['ttd_mudir', bTtdM, '#p-ttdm-prev'],
        ['ttd_bendahara', bTtdB, '#p-ttdb-prev'], ['cap', bCap, '#p-cap-prev']
      ];
      const gagal = cek.filter(([k, kirim]) => kirim && (!hasil || !hasil[k]));
      if (gagal.length) {
        toast('Teks tersimpan, tapi gambar (' + gagal.map(g => g[0]).join(', ') + ') ditolak server', 'error');
      } else {
        toast('Pengaturan tersimpan');
      }
      /* gambar sudah tersimpan di server → buang salinan base64 di halaman */
      cek.forEach(([, , sel]) => { const el = $(sel); if (el) delete el.dataset.b64; });
      const delLogo = $('#p-logo-del');
      if (delLogo) delLogo.hidden = !(hasil && hasil.logo);
      loadHeader(); refreshSaldo();
    } catch (e) { toast(e.message, 'error'); }
  };

  /* --- login WhatsApp: QR barcode / kode pairing --- */
  const muatWa = async () => {
    try {
      const st = await API.get('/api/wa');
      const badge = $('#wa-status');
      const label = { logout: 'Belum login', menunggu_scan: 'Menunggu scan', meminta_kode: 'Meminta kode…', kode_aktif: 'Kode aktif', login: 'Terhubung' };
      if (badge) {
        badge.textContent = label[st.status] || st.status || '-';
        badge.className = 'badge ' + (st.status === 'login' ? 'lunas'
          : (st.status === 'menunggu_scan' || st.status === 'kode_aktif' || st.status === 'meminta_kode') ? 'sebagian' : 'belum');
      }
      const kd = $('#wa-kode');
      if (kd) kd.textContent = st.kode ? String(st.kode).split('').join(' ') : '— — — — — — — —';
      const inNo = $('#wa-no');
      if (inNo && !inNo.value && st.no) inNo.value = String(st.no);
      const up = $('#wa-updated');
      if (up) up.textContent = [st.no ? 'Nomor bot: ' + st.no : '', st.diperbarui ? 'Terakhir diperbarui: ' + st.diperbarui : ''].filter(Boolean).join(' • ');
      const cv = $('#wa-qr');
      if (cv) {
        const hint = $('#wa-qr-hint');
        if (st.qr) {
          if (hint) hint.hidden = true;
          cv.innerHTML = '';
          if (window.QRCode) {
            try {
              new QRCode(cv, { text: String(st.qr), width: 240, height: 240, colorDark: '#0f172a', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
            } catch (e) { cv.innerHTML = '<div class="wa-qr-ph">QR tidak<br>bisa dirender</div>'; }
          } else {
            cv.innerHTML = '<div class="wa-qr-ph">Pustaka QR<br>tidak termuat</div>';
          }
        } else {
          cv.innerHTML = '<div class="wa-qr-ph">Menunggu QR<br>dari bot…</div>';
          if (hint) { hint.hidden = false; hint.textContent = 'Menunggu QR dari bot — bot mengirim lewat POST api.php?p=wa.'; }
        }
      }
    } catch (e) { toast(e.message, 'error'); }
  };
  muatWa();
  /* QR dari bot dikirim kapan saja — muat ulang otomatis selama halaman terbuka */
  if (window.__waPoll) clearInterval(window.__waPoll);
  window.__waPoll = setInterval(() => {
    if (!$('#wa-qr')) { clearInterval(window.__waPoll); window.__waPoll = null; return; }
    muatWa();
  }, 4000);
  $('#wa-refresh').onclick = muatWa;
  $('#wa-gen').onclick = async () => {
    const no = ($('#wa-no') ? $('#wa-no').value : '').trim();
    if (!no) return toast('Isi nomor telepon WhatsApp dulu', 'error');
    try {
      await API.post('/api/wa', { act: 'pair', no });
      toast('Permintaan kode dikirim — tunggu beberapa detik (bot harus berjalan)');
      muatWa();
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#wa-logout').onclick = async () => {
    try { await API.post('/api/wa', { act: 'logout' }); toast('Sesi WhatsApp direset'); muatWa(); }
    catch (e) { toast(e.message, 'error'); }
  };

  /* --- WA Bridge: proxy status (server ke bridge) + rekap + status antrian --- */
  const wbSetAktif = (aktif, teks) => {
    const sw = $('#wb-switch'); if (sw) sw.classList.toggle('on', !!aktif);
    const lb = $('#wb-aktif-label');
    if (lb) lb.innerHTML = 'WhatsApp Aktif: <strong>' + esc(teks || (aktif ? 'Aktif' : 'Tidak Aktif')) + '</strong>';
  };
  const wbSimpan = async () => {
    const url = ($('#wb-url').value || '').trim(), key = ($('#wb-key').value || '').trim();
    if ((p.wa_bridge_url || '') !== url || (p.wa_bridge_key || '') !== key) {
      await API.put('/api/pengaturan', { wa_bridge_url: url, wa_bridge_key: key });
      p.wa_bridge_url = url; p.wa_bridge_key = key;
    }
  };
  const wbCek = async (senyap) => {
    await wbSimpan();
    const r = await API.get('/api/wa?act=bridge');
    const d = r.data || {};
    const login = !!d.login;
    wbSetAktif(login, login ? ('Aktif' + (d.no ? ' · ' + d.no : '')) : 'Tidak Aktif');
    if (!senyap) {
      if (r.ok && login) toast('Bridge aktif — bot login' + (d.no ? ' (' + d.no + ')' : ''));
      else if (r.ok) toast('Bridge terhubung, tetapi bot BELUM login — scan QR di bawah', 'error');
      else toast('Bridge HTTP ' + (r.http || '?') + (r.error ? ': ' + r.error : (r.teks ? ' — ' + r.teks : '')), 'error');
    }
    return r;
  };
  $('#wb-cek').onclick = async () => {
    const b = $('#wb-cek'); b.disabled = true;
    try { await wbCek(false); } catch (e) { toast(e.message, 'error'); wbSetAktif(false, 'Tidak Aktif'); }
    finally { b.disabled = false; }
  };
  $('#wb-tes').onclick = async () => {
    const b = $('#wb-tes'); b.disabled = true;
    try {
      await wbSimpan();
      const r = await API.get('/api/wa?act=bridge');
      if (r.ok) toast('Bridge terhubung — HTTP ' + r.http + ', ' + r.rtt_ms + ' ms' + (r.data && r.data.login ? ' (bot login)' : ''));
      else toast('Gagal: ' + (r.error || ('HTTP ' + r.http)) + (r.teks ? ' — ' + r.teks : ''), 'error');
    } catch (e) { toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };

  /* --- sakelar WA otomatis pengeluaran akun khusus (pengaturan.wa_keluar_otomatis) --- */
  const wkSet = (aktif) => {
    const sw = $('#wk-switch'); if (sw) sw.classList.toggle('on', !!aktif);
    const lb = $('#wk-label');
    if (lb) lb.innerHTML = 'WA Otomatis Pengeluaran Akun Khusus: <strong>' + (aktif ? 'AKTIF' : 'MATI') + '</strong>';
  };
  wkSet(p.wa_keluar_otomatis !== false);   /* belum pernah diatur → menyala (perilaku lama) */
  const wkSwitch = $('#wk-switch');
  if (wkSwitch) wkSwitch.onclick = async () => {
    const aktif = !(p.wa_keluar_otomatis !== false);
    wkSet(aktif);
    try {
      await API.put('/api/pengaturan', { wa_keluar_otomatis: aktif });
      p.wa_keluar_otomatis = aktif;
      toast(aktif ? 'WA otomatis pengeluaran akun khusus DINYALAKAN' : 'WA otomatis pengeluaran akun khusus DIMATIKAN');
    } catch (e) { wkSet(!aktif); toast(e.message, 'error'); }
  };

  const wbAntrian = async () => {
    try {
      const r = await API.get('/api/kwitansi?act=status-antre');
      const n = (r.antre || 0) + (r.proses || 0);
      const txt = $('#wb-antri-txt');
      if (txt) txt.innerHTML = n
        ? '<strong>Antrian: ' + n + ' Pesan</strong> (' + (r.antre || 0) + ' antre, ' + (r.proses || 0) + ' proses)'
        : '<strong>Antrian Kosong (0 Pesan)</strong>';
      const sub = $('#wb-antri-sub');
      if (sub) sub.textContent = n
        ? (r.pending || []).map(x => (x.tipe === 'surat' ? 'Surat ' : x.tipe === 'rekap' ? 'Rekap ' : x.tipe === 'akun' ? 'Akun ' : 'Kwitansi ') + (x.ref || '-') + ' → ' + x.no_hp + ' (' + x.status + ')').join(' · ')
        : 'Tidak ada pesan dalam antrian pengiriman.';
      const bBatal = $('#wb-antri-batal');
      if (bBatal) bBatal.disabled = !n;
    } catch (e) {
      const txt = $('#wb-antri-txt');
      if (txt) txt.textContent = 'Gagal memuat: ' + e.message;
    }
  };
  $('#wb-antri-refresh').onclick = wbAntrian;
  $('#wb-antri-batal').onclick = async () => {
    if (!confirm('Batalkan semua pesan yang masih dalam antrian pengiriman?')) return;
    try {
      const r = await API.post('/api/kwitansi', { act: 'batal-antre' });
      toast((r.dibatalkan || 0) + ' pesan dibatalkan');
      wbAntrian();
    } catch (e) { toast(e.message, 'error'); }
  };

  $('#wb-rekap-pilih').onclick = async () => {
    try {
      const santri = await API.get('/api/santri');
      if (!santri.length) return toast('Belum ada santri', 'error');
      openModal('Tes Kirim Rekap (Pilih Santri)', `
        <div class="field full"><label>Santri</label>
          <select id="wr-santri">${santri.map(s => `<option value="${esc(s.id)}">${esc(s.nama)} — ${esc(s.kelas || '-')}</option>`).join('')}</select></div>
        <p class="hint" style="margin-top:10px">Pesan berisi ringkasan tagihan sisa (per hari ini) + total, dikirim ke <strong>No WA wali</strong> dari Data Santri melalui antrean bot. Pastikan bridge &amp; bot sudah login.</p>`,
        `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="wr-kirim">📤 Antrekan Rekap</button>`);
      $('#wr-kirim').onclick = async () => {
        const b = $('#wr-kirim'); b.disabled = true;
        try {
          const r = await API.post('/api/wa', { act: 'rekap', santri_ids: [$('#wr-santri').value] });
          closeModal();
          toast(r.dibuat ? 'Rekap masuk antrean kirim WhatsApp' : 'Tidak dibuat — santri tanpa No WA', r.dibuat ? '' : 'error');
          wbAntrian();
        } catch (e) { toast(e.message, 'error'); b.disabled = false; }
      };
    } catch (e) { toast(e.message, 'error'); }
  };
  $('#wb-rekap-semua').onclick = async () => {
    if (!confirm('Kirim rekap tagihan ke SEMUA santri yang masih punya tagihan sisa (melalui antrean bot)?')) return;
    const b = $('#wb-rekap-semua'); b.disabled = true;
    try {
      const r = await API.post('/api/wa', { act: 'rekap', semua: true });
      toast(r.dibuat + ' rekap masuk antrean' + (r.dilewati ? ' · ' + r.dilewati + ' dilewati (tanpa tagihan sisa / tanpa No WA)' : ''));
      wbAntrian();
    } catch (e) { toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };

  wbAntrian();
  if (p.wa_bridge_url) { wbCek(true).catch(() => {}); }

  /* --- Arsip Google Drive (folder tujuan + kunci service account + pangkas cache) --- */
  let gdAktif = (p.gdrive_aktif === '1');
  const gdRender = (s) => {
    if (!s || s.error) return;
    gdAktif = !!s.aktif;
    const sw = $('#gd-switch'); if (sw) sw.classList.toggle('on', gdAktif);
    const lb = $('#gd-aktif-label');
    if (lb) lb.innerHTML = 'Arsip Drive: <strong>' + (gdAktif ? 'Aktif' : 'Tidak Aktif') + '</strong>';
    const badge = $('#gd-badge');
    if (badge) {
      badge.className = 'badge ' + (s.siap ? (s.aktif ? 'aktif' : 'sebagian') : 'belum');
      badge.textContent = s.siap ? (s.aktif ? 'Aktif' : 'Siap · nonaktif') : 'Belum diatur';
    }
    const info = $('#gd-info');
    if (info) info.innerHTML =
      (s.sa ? '✅ kunci terpasang' : '⚠️ kunci belum diunggah') + ' · ' +
      (s.folder ? '✅ folder terisi' : '⚠️ folder belum diisi') + '<br>' +
      'terarsip: <strong>' + (s.terarsip || 0) + '</strong> · ' +
      'antre unggah: <strong>' + (s.antre || 0) + '</strong> · ' +
      'file lokal: <strong>' + (s.lokal || 0) + '</strong>';
    const sa = $('#gd-sa-info'); if (sa) sa.textContent = s.sa ? 'kunci terpasang' : 'belum ada kunci';
    const f = $('#gd-folder'); if (f && document.activeElement !== f) f.value = s.folder || '';
    const c = $('#gd-cache'); if (c && document.activeElement !== c) c.value = String(s.cache_hari ?? 90);
    p.gdrive_aktif = s.aktif ? '1' : '0';
    p.gdrive_folder = s.folder || '';
    p.gdrive_cache_hari = s.cache_hari;
  };
  const gdMuat = async () => {
    try { gdRender(await API.get('/api/gdrive')); }
    catch (e) { const i = $('#gd-info'); if (i) i.textContent = 'Gagal memuat: ' + e.message; }
  };
  gdMuat();
  const gdSetLabel = () => {
    const sw = $('#gd-switch'); if (sw) sw.classList.toggle('on', gdAktif);
    const lb = $('#gd-aktif-label');
    if (lb) lb.innerHTML = 'Arsip Drive: <strong>' + (gdAktif ? 'Aktif' : 'Tidak Aktif') + '</strong>';
  };
  $('#gd-switch').onclick = () => { gdAktif = !gdAktif; gdSetLabel(); };
  const gdSimpan = async () => {
    const folder = ($('#gd-folder').value || '').trim();
    const cache = Math.max(0, parseInt($('#gd-cache').value, 10) || 0);
    const r = await API.post('/api/gdrive', { act: 'simpan', folder, cache_hari: cache, aktif: gdAktif ? '1' : '0' });
    gdRender(r);
    return r;
  };
  $('#gd-simpan').onclick = async () => {
    const b = $('#gd-simpan'); b.disabled = true;
    try { await gdSimpan(); toast('Pengaturan Google Drive tersimpan'); }
    catch (e) { toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };
  $('#gd-uji').onclick = async () => {
    const b = $('#gd-uji'); b.disabled = true;
    const pesan = $('#gd-pesan'); if (pesan) pesan.textContent = 'Menguji koneksi ke Google Drive…';
    try {
      await gdSimpan();
      const r = await API.post('/api/gdrive', { act: 'uji' });
      if (r.ok) {
        if (pesan) pesan.textContent = '✅ Terhubung — folder "' + (r.nama || '?') + '" terbaca.';
        toast('Koneksi Google Drive berhasil');
      } else {
        if (pesan) pesan.textContent = '❌ ' + (r.err || 'gagal');
        toast(r.err || 'Gagal menguji koneksi', 'error');
      }
    } catch (e) { if (pesan) pesan.textContent = '❌ ' + e.message; toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };
  $('#gd-folder-list').onclick = async () => {
    const b = $('#gd-folder-list'); b.disabled = true;
    try {
      const r = await API.post('/api/gdrive', { act: 'folder' });
      if (!r.ok) return toast(r.err || 'Gagal memuat daftar folder', 'error');
      const list = r.list || [];
      if (!list.length) return toast('Belum ada folder di root Drive — buat dulu di drive.google.com', 'error');
      const kini = ($('#gd-folder').value || '').trim();
      openModal('📁 Folder di Google Drive', `
        <div class="field full"><label>Pilih folder tujuan</label>
          <select id="gd-pilih">${list.map(f => `<option value="${esc(f.id)}"${f.id === kini ? ' selected' : ''}>${esc(f.nama)}</option>`).join('')}</select></div>
        <p class="hint">Folder baru bisa dibuat di drive.google.com lalu tekan tombol ini lagi. Setelah memilih, tekan <strong>Simpan Pengaturan</strong>.</p>`,
        `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="gd-pakai">Pakai Folder Ini</button>`);
      $('#gd-pakai').onclick = () => { $('#gd-folder').value = $('#gd-pilih').value; closeModal(); toast('Folder dipilih — jangan lupa Simpan Pengaturan'); };
    } catch (e) { toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };
  $('#gd-pangkas').onclick = async () => {
    const b = $('#gd-pangkas'); b.disabled = true;
    try {
      await gdSimpan();
      const r = await API.post('/api/gdrive', { act: 'pangkas' });
      if (r.ok === false) return toast(r.err || 'Google Drive belum siap', 'error');
      toast('Selesai — ' + (r.unggah || 0) + ' diunggah, ' + (r.pangkas || 0) + ' file lokal dipangkas'
        + (r.gagal ? ', ' + r.gagal + ' gagal' : ''));
      gdMuat();
    } catch (e) { toast(e.message, 'error'); }
    finally { b.disabled = false; }
  };
  $('#gd-sa-pick').onclick = () => $('#gd-sa-file').click();
  $('#gd-sa-file').onchange = async () => {
    const f = $('#gd-sa-file').files[0];
    $('#gd-sa-file').value = '';
    if (!f) return;
    try {
      const r = await API.post('/api/gdrive', { act: 'sa', json: await f.text() });
      toast('Kunci service account tersimpan' + (r.email ? ' (' + r.email + ')' : ''));
      gdRender(r);
    } catch (e) { toast(e.message, 'error'); }
  };

  const loadKat = async () => {
    const kat = await API.get('/api/kategori');
    $('#k-list').innerHTML = `<table><tbody>${kat.map(k => `
      <tr>
        <td><span class="kat-dot" style="background:${k.warna}"></span>${esc(k.nama)}</td>
        <td><span class="badge ${k.jenis}">${k.jenis === 'masuk' ? 'Masuk' : 'Keluar'}</span></td>
        <td class="actions"><button class="btn btn-sm btn-danger" data-delk="${k.id}">Hapus</button></td>
      </tr>`).join('')}</tbody></table>`;
    $$('[data-delk]').forEach(b => b.onclick = async () => {
      if (!confirm('Hapus kategori ini?')) return;
      try { await API.del('/api/kategori/' + b.dataset.delk); toast('Kategori dihapus'); loadKat(); }
      catch (e) { toast(e.message, 'error'); }
    });
  };
  loadKat();

  $('#k-add').onclick = () => {
    openModal('Tambah Kategori', `
      <div class="form-grid">
        <div class="field full"><label>Nama</label><input id="k-nama" placeholder="mis. Kendaraan"></div>
        <div class="field"><label>Jenis</label><select id="k-jenis"><option value="masuk">Pemasukan</option><option value="keluar">Pengeluaran</option></select></div>
        <div class="field"><label>Warna</label><input type="color" id="k-warna" value="#0ea5e9" style="height:40px;padding:3px"></div>
      </div>`,
      `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="k-save">Simpan</button>`);
    $('#k-save').onclick = async () => {
      const nama = $('#k-nama').value.trim();
      if (!nama) return toast('Nama kategori wajib diisi', 'error');
      try { await API.post('/api/kategori', { nama, jenis: $('#k-jenis').value, warna: $('#k-warna').value }); toast('Kategori ditambah'); closeModal(); loadKat(); }
      catch (e) { toast(e.message, 'error'); }
    };
  };

  /* --- Kelola akun pemasukan / pengeluaran --- */
  let AKUN = null;
  const loadAkun = async () => {
    try { AKUN = await API.get('/api/akun'); }
    catch (e) { return toast(e.message, 'error'); }
    const sistem = new Set(AKUN.sistem || []), terikat = new Set(AKUN.terikat || []), baru = new Set(AKUN.baru || []);
    const saldoMap = AKUN.saldo || {};
    const barisAkun = (nama, jenis) => {
      const kS = sistem.has(nama), kT = terikat.has(nama);
      const label = [
        baru.has(nama) ? '<span class="badge cash" title="Akun tambahan">baru</span>' : '',
        kS ? '<span class="badge bank" title="Akun sistem kas khusus — tidak bisa diubah/dihapus">🔒 sistem</span>' : '',
        (!kS && kT) ? '<span class="badge belum" title="Dipakai pemetaan tagihan iuran — tidak bisa dihapus">🏷️ tagihan</span>' : ''
      ].filter(Boolean).join(' ');
      /* kolom Saldo Awal hanya di tabel pemasukan — menambah saldo akhir laporan (boleh minus = utang/piutang) */
      const kolomSaldo = jenis !== 'masuk' ? '' : (kS
        ? `<td class="muted" style="font-size:12px;white-space:nowrap" title="Saldo awal akun kas khusus diatur per santri pada menu Data Santri">per santri</td>`
        : `<td style="white-space:nowrap"><input type="number" class="ak-saldo" data-nama="${esc(nama)}" value="${Number(saldoMap[nama]) || 0}" step="any"
             style="width:120px;padding:5px 7px" title="Saldo awal akun ini — boleh minus (utang), menambah/mengurangi saldo akhir pada Laporan Saldo &amp; Buku Besar"></td>`);
      return `<tr>
        <td>${esc(nama)} ${label}</td>
        ${kolomSaldo}
        <td class="actions">
          ${kS ? '' : `<button class="btn btn-sm" data-akun-ubah="${esc(nama)}" title="Ubah nama akun">Ubah</button>`}
          ${(kS || kT) ? '' : `<button class="btn btn-sm btn-danger" data-akun-hapus="${esc(nama)}" title="Hapus akun">Hapus</button>`}
        </td></tr>`;
    };
    const isiKolom = (list, jenis) => {
      if (!list || !list.length) { return '<p class="hint muted hint-status" style="padding:8px 0">Belum ada akun.</p>'; }
      const head = jenis === 'masuk'
        ? '<thead><tr><th>Akun</th><th>Saldo Awal (Rp)</th><th></th></tr></thead>'
        : '<thead><tr><th>Akun</th><th></th></tr></thead>';
      return `<table>${head}<tbody>${list.map(n => barisAkun(n, jenis)).join('')}</tbody></table>`;
    };
    $('#ak-tb-masuk').innerHTML   = isiKolom(AKUN.pemasukan, 'masuk');
    $('#ak-tb-keluar').innerHTML  = isiKolom(AKUN.pengeluaran, 'keluar');
    $$('[data-akun-ubah]').forEach(b => b.onclick = () => modalUbahAkun(b.dataset.akunUbah));
    $$('[data-akun-hapus]').forEach(b => b.onclick = () => hapusAkun(b.dataset.akunHapus));
    $$('.ak-saldo').forEach(inp => {
      inp.onchange = async () => {
        const nama = inp.dataset.nama;
        const v = Number(inp.value) || 0;          /* boleh minus — saldo awal utang/piutang */
        inp.disabled = true;
        try {
          await API.put('/api/akun', { nama_lama: nama, saldo_awal: v });
          toast('Saldo awal "' + nama + '" = ' + fmt(v) + (v < 0 ? ' (minus — mengurangi saldo akhir laporan)' : ' — menambah saldo akhir laporan'));
          loadAkun();
        } catch (e) { toast(e.message, 'error'); inp.disabled = false; }
      };
    });
  };

  const modalUbahAkun = (nama) => {
    openModal('Ubah Nama Akun', `
      <div class="field full"><label>Nama saat ini</label><input value="${esc(nama)}" disabled></div>
      <div class="field full"><label>Nama baru</label><input id="ak-nama-baru" value="${esc(nama)}"></div>
      <p class="hint" style="margin-bottom:0">Perubahan nama ikut diterapkan ke seluruh jurnal, pembagian &amp; riwayat kas yang memakai akun ini — termasuk pemetaan tagihan iuran.</p>`,
      `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="ak-ubah-ok">Simpan</button>`);
    $('#ak-ubah-ok').onclick = async () => {
      const baruNama = $('#ak-nama-baru').value.trim();
      if (!baruNama) return toast('Nama baru wajib diisi', 'error');
      if (baruNama === nama) return toast('Nama baru sama dengan nama lama', 'error');
      const b = $('#ak-ubah-ok'); b.disabled = true;
      try {
        const r = await API.put('/api/akun', { nama_lama: nama, nama_baru: baruNama });
        toast('Akun diubah → ' + r.nama_baru + (r.jurnal ? ' • ' + r.jurnal + ' jurnal disesuaikan' : ''));
        closeModal(); loadAkun();
      } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    };
  };

  const hapusAkun = async (nama) => {
    if (!confirm('Hapus akun "' + nama + '"?\n\nAkun yang masih dipakai transaksi tidak bisa dihapus.')) return;
    try {
      const r = await API.del('/api/akun?nama=' + encodeURIComponent(nama));
      toast('Akun "' + r.nama + '" dihapus'); loadAkun();
    } catch (e) { toast(e.message, 'error'); }
  };

  $('#ak-add').onclick = () => {
    openModal('Tambah Akun', `
      <div class="form-grid">
        <div class="field"><label>Jenis</label><select id="ak-jenis"><option value="masuk">Pemasukan</option><option value="keluar">Pengeluaran</option></select></div>
        <div class="field grow"><label>Nama Akun</label><input id="ak-nama" placeholder="mis. Biaya Keamanan"></div>
      </div>
      <p class="hint" style="margin-bottom:0">Akun baru langsung muncul pada pilihan di form Jurnal Kas.</p>`,
      `<button class="btn" onclick="closeModal()">Batal</button><button class="btn btn-primary" id="ak-tambah-ok">Simpan</button>`);
    $('#ak-tambah-ok').onclick = async () => {
      const nama = $('#ak-nama').value.trim();
      if (!nama) return toast('Nama akun wajib diisi', 'error');
      const b = $('#ak-tambah-ok'); b.disabled = true;
      try {
        await API.post('/api/akun', { jenis: $('#ak-jenis').value, nama });
        toast('Akun "' + nama + '" ditambahkan'); closeModal(); loadAkun();
      } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    };
  };
  loadAkun();

  $('#b-backup').onclick = () => { window.location.href = apiUrl('/api/backup'); };
  $('#b-restore').onclick = () => $('#b-file').click();
  $('#b-file').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!confirm('Timpa seluruh data saat ini dengan isi backup ini?')) return;
      const r = await API.post('/api/restore', data);
      toast(r.pesan); loadHeader(); refreshSaldo(); pagePengaturan();
    } catch (err) { toast('File tidak valid: ' + err.message, 'error'); }
    e.target.value = '';
  };
  $('#b-demo').onclick = async () => {
    if (!confirm('Muat data demo? Data saat ini akan ditimpa.')) return;
    try { const r = await API.post('/api/demo'); toast(r.pesan); loadHeader(); refreshSaldo(); pagePengaturan(); }
    catch (e) { toast(e.message, 'error'); }
  };
  $('#b-reset').onclick = async () => {
    if (!confirm('Yakin ingin MENGOSONGKAN semua data? Ketik tidak bisa dibatalkan.')) return;
    if (!confirm('Konfirmasi terakhir: hapus semua data santri, kas, dan iuran?')) return;
    try { const r = await API.post('/api/reset'); toast(r.pesan); loadHeader(); refreshSaldo(); pagePengaturan(); }
    catch (e) { toast(e.message, 'error'); }
  };

  /* --- submenu Pengaturan: tombol lompat ke tiap bagian (lengket di bawah topbar)
         + sorot tombol bagian yang sedang lewat di layar (scrollspy) --- */
  const setNav = $('#set-nav');
  if (setNav) {
    const topH = $('.topbar') ? $('.topbar').offsetHeight : 0;
    setNav.style.top = topH + 'px';
    const item = [...setNav.querySelectorAll('.tab')]
      .map(b => ({ b, el: document.getElementById(b.dataset.sec) })).filter(x => x.el);
    const offset = () => topH + setNav.offsetHeight + 10;
    setNav.querySelectorAll('.tab').forEach(b => b.onclick = () => {
      const el = document.getElementById(b.dataset.sec); if (!el) return;
      window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset()), behavior: 'smooth' });
    });
    const spy = () => {
      if (STATE.page !== 'pengaturan' || !setNav.isConnected) return;
      const y = offset() + 30;
      let aktif = item[0];
      for (const s of item) { if (s.el.getBoundingClientRect().top <= y) aktif = s; }
      item.forEach(s => s.b.classList.toggle('on', s === aktif));
    };
    if (window.__setNav) window.removeEventListener('scroll', window.__setNav);
    window.__setNav = spy;
    window.addEventListener('scroll', spy, { passive: true });
    spy();
  }

  pageAkun();
}

/* =========================================================
   AKUN LOGIN — ganti sandi admin + kelola akun wali santri
   ========================================================= */
async function pageAkun() {
  const box = $('#akun-login');
  if (!box) return;
  box.innerHTML = `<div class="card card-pad muted">Memuat daftar akun…</div>`;
  let d;
  try { d = await API.get('/api/pengguna'); }
  catch (e) { box.innerHTML = `<div class="card card-pad">⚠️ ${esc(e.message)}</div>`; return; }

  const list = d.list || [];
  const admin = list.find(x => x.peran === 'admin' && x.username === SESI.username) || list.find(x => x.peran === 'admin');
  const wali = list.filter(x => x.peran === 'wali');
  const upjList = list.filter(x => x.peran === 'upj');
  const barisWali = wali.length ? wali.map(u => `
    <tr>
      <td class="no-print"><input type="checkbox" data-pilih="${esc(u.id)}" aria-label="Tandai ${esc(u.nama)}"></td>
      <td><strong>${esc(u.nama)}</strong><br><small class="muted">@${esc(u.username)}</small></td>
      <td>${esc(u.nama_santri || '—')}${u.kelas ? `<br><small class="muted">${esc(u.kelas)}</small>` : ''}</td>
      <td class="wali-sandi" title="Kata sandi tersimpan — tampil untuk admin">${esc(u.sandi_tampil || '••••••••')}</td>
      <td>${u.aktif ? '<span class="badge aktif">aktif</span>' : '<span class="badge cuti">nonaktif</span>'}</td>
      <td class="no-print" style="text-align:right;white-space:nowrap">
        <button class="btn btn-sm" data-pret="${esc(u.santri_id)}" ${u.santri_id ? '' : 'disabled'}>Pratinjau</button>
        <button class="btn btn-sm" data-kirim="${esc(u.id)}" title="Kirim nama pengguna & kata sandi via WhatsApp">📤</button>
        <button class="btn btn-sm" data-edit="${esc(u.id)}">Ubah</button>
        <button class="btn btn-sm btn-danger" data-hapus="${esc(u.id)}">Hapus</button>
      </td>
    </tr>`).join('') : `<tr><td colspan="6" class="muted">Belum ada akun wali. Pakai tombol <strong>Daftar Login Wali</strong> untuk membuat sekaligus untuk semua santri ber-no HP.</td></tr>`;

  const barisUpj = upjList.length ? upjList.map(u => `
    <tr>
      <td><strong>${esc(u.nama)}</strong><br><small class="muted">@${esc(u.username)}</small></td>
      <td>Kas Khusus Keluar</td>
      <td>${u.aktif ? '<span class="badge aktif">aktif</span>' : '<span class="badge cuti">nonaktif</span>'}</td>
      <td class="no-print" style="text-align:right;white-space:nowrap">
        <button class="btn btn-sm" data-editupj="${esc(u.id)}">Ubah</button>
        <button class="btn btn-sm btn-danger" data-hapusupj="${esc(u.id)}">Hapus</button>
      </td>
    </tr>`).join('') : `<tr><td colspan="4" class="muted">Belum ada akun UPJ. Buat satu untuk petugas yang hanya boleh mencatat Kas Khusus Keluar.</td></tr>`;

  box.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h3>🔐 Akun Login &amp; Hak Akses</h3>
          <span class="muted">Akun admin untuk pengurus · akun wali untuk portal orang tua · akun UPJ untuk Kas Khusus Keluar</span></div>
        <div class="flex" style="gap:8px;flex-wrap:wrap">
          <button class="btn btn-sm btn-primary" id="a-daftar-wali" title="Buat akun wali untuk semua santri ber-no HP — username = no HP, sandi baku 12345678, dikirim via WhatsApp">📋 Daftar Login Wali</button>
          <button class="btn btn-sm" id="a-kirim-wali" title="Setel ulang sandi semua akun wali ke 12345678 lalu kirim ke wali via WhatsApp">📤 Kirim Sandi Semua Wali</button>
          <button class="btn btn-sm btn-danger" id="a-hapus-pilih" title="Hapus semua akun wali yang ditandai di tabel — akun admin &amp; UPJ tidak ikut terhapus">🗑 Hapus Ditandai (<span id="a-jml-pilih">0</span>)</button>
          <button class="btn btn-sm" id="a-tambah">＋ Akun Satuan</button>
          <button class="btn btn-sm" id="a-tambah-upj">＋ Akun UPJ</button>
        </div>
      </div>
      <div class="card-pad">
        <div class="grid grid-2">
          <div class="akun-box">
            <strong>👤 Akun Admin Anda</strong>
            <p class="muted" style="font-size:12.5px;margin:6px 0 12px">Nama pengguna &amp; kata sandi utk masuk ke aplikasi pengurus.</p>
            <div class="form-grid">
              <div class="field full"><label>Nama Pengguna</label>
                <input id="a-user" value="${esc(admin ? admin.username : SESI.username || '')}" autocapitalize="none" autocomplete="off"></div>
              <div class="field"><label>Kata Sandi Baru</label>
                <input type="password" id="a-sandi-baru" placeholder="kosongkan bila tidak diganti" autocomplete="new-password"></div>
              <div class="field"><label>Ulangi Sandi Baru</label>
                <input type="password" id="a-sandi-ulang" placeholder="••••••••" autocomplete="new-password"></div>
            </div>
            <button class="btn btn-primary" style="margin-top:12px" id="a-simpan">💾 Simpan Akun Admin</button>
          </div>
          <div class="akun-box">
            <strong>🛡️ Hak Akses</strong>
            <div class="akun-hak">
              <div><span class="badge aktif">admin</span><p>Semua menu: jurnal kas, santri, laporan, pengaturan, backup, kelola akun.</p></div>
              <div><span class="badge sebagian">wali</span><p>Hanya portal santri anaknya: tagihan bulanan, tunggakan, saldo &amp; mutasi uang saku/tabungan/tagihan lain, ganti sandi sendiri.</p></div>
              <div><span class="badge sebagian">upj</span><p>Hanya <strong>Kas Khusus Keluar</strong>: saldo pengeluaran (gabungan kas khusus), tarik tunai, entry kas keluar kas khusus, mutasi &amp; rekap Uang Saku / Tabungan / Tagihan Lain.</p></div>
            </div>
            <p class="hint" style="margin-top:10px">Akun dibuat → pemiliknya masuk lewat halaman yang sama (nama pengguna &amp; sandi dari pesantren).</p>
          </div>
        </div>

        <div class="table-wrap" style="margin-top:16px">
          <table>
            <thead><tr><th class="no-print" style="width:36px"><input type="checkbox" id="a-pilih-semua" title="Tandai semua akun wali"></th><th>Akun Wali</th><th>Santri</th><th>Kata Sandi</th><th>Status</th><th class="no-print" style="text-align:right">Aksi</th></tr></thead>
            <tbody>${barisWali}</tbody>
          </table>
        </div>

        <div class="table-wrap" style="margin-top:16px">
          <table>
            <thead><tr><th>Akun UPJ</th><th>Hak Akses</th><th>Status</th><th class="no-print" style="text-align:right">Aksi</th></tr></thead>
            <tbody>${barisUpj}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  $('#a-simpan').onclick = async () => {
    if (!admin) return toast('Akun admin tidak ditemukan', 'error');
    const user = $('#a-user').value.trim();
    const s1 = $('#a-sandi-baru').value, s2 = $('#a-sandi-ulang').value;
    if (s1 && s1 !== s2) return toast('Ulangi kata sandi tidak sama', 'error');
    const body = {};
    if (user && user !== admin.username) body.username = user;
    if (s1) body.sandi = s1;
    if (!Object.keys(body).length) return toast('Tidak ada perubahan', 'error');
    try {
      const r = await API.put('/api/pengguna/' + admin.id, body);
      toast(r.pesan);
      $('#a-sandi-baru').value = ''; $('#a-sandi-ulang').value = '';
      if (body.username) SESI.username = body.username;
      if (SESI.sandi_default && body.sandi) { SESI.sandi_default = false; $('#sandiBanner').hidden = true; }
      pageAkun();
    } catch (e) { toast(e.message, 'error'); }
  };

  $('#a-tambah').onclick = () => formAkunWali(null, list, () => pageAkun());
  $('#a-tambah-upj').onclick = () => formAkunUpj(null, list, () => pageAkun());
  $('#a-daftar-wali').onclick = () => daftarLoginWali(list, () => pageAkun());
  $('#a-kirim-wali').onclick = () => kirimSandiWali('', '', () => pageAkun());

  /* --- tandai (checkbox) + hapus massal akun wali yang dipilih --- */
  const sinkronPilih = () => {
    const n = $$('[data-pilih]:checked', box).length, totalP = $$('[data-pilih]', box).length;
    const jm = $('#a-jml-pilih'); if (jm) jm.textContent = n;
    const sm = $('#a-pilih-semua');
    if (sm) { sm.checked = totalP > 0 && n === totalP; sm.indeterminate = n > 0 && n < totalP; }
  };
  const smSemua = $('#a-pilih-semua');
  if (smSemua) smSemua.onchange = () => { $$('[data-pilih]', box).forEach(c => { c.checked = smSemua.checked; }); sinkronPilih(); };
  $$('[data-pilih]', box).forEach(c => c.onchange = sinkronPilih);
  $('#a-hapus-pilih').onclick = async () => {
    const ids = $$('[data-pilih]:checked', box).map(c => c.dataset.pilih);
    if (!ids.length) return toast('Belum ada akun wali yang ditandai', 'error');
    if (!confirm(`Hapus ${ids.length} akun wali yang ditandai?\n\nSantri terkait tidak bisa lagi membuka portal. Akun admin & UPJ tidak ikut terhapus.`)) return;
    try { const r = await API.post('/api/pengguna', { act: 'hapus-pilih', ids }); toast(r.pesan); pageAkun(); }
    catch (e) { toast(e.message, 'error'); }
  };

  $$('[data-kirim]', box).forEach(b => b.onclick = () => {
    const u = list.find(x => x.id === b.dataset.kirim);
    kirimSandiWali(b.dataset.kirim, u ? u.nama : '', () => pageAkun());
  });

  $$('[data-editupj]', box).forEach(b => b.onclick = () => formAkunUpj(b.dataset.editupj, list, () => pageAkun()));
  $$('[data-hapusupj]', box).forEach(b => b.onclick = async () => {
    const u = list.find(x => x.id === b.dataset.hapusupj);
    if (!confirm(`Hapus akun UPJ "${u ? u.nama : ''}"? Petugas tersebut tidak bisa lagi membuka Kas Khusus Keluar.`)) return;
    try { const r = await API.del('/api/pengguna/' + b.dataset.hapusupj); toast(r.pesan); pageAkun(); }
    catch (e) { toast(e.message, 'error'); }
  });

  $$('[data-edit]', box).forEach(b => b.onclick = () => formAkunWali(b.dataset.edit, list, () => pageAkun()));
  $$('[data-pret]', box).forEach(b => b.onclick = () => pratinjauPortal(b.dataset.pret));
  $$('[data-hapus]', box).forEach(b => b.onclick = async () => {
    const u = list.find(x => x.id === b.dataset.hapus);
    if (!confirm(`Hapus akun wali "${u ? u.nama : ''}"? Santri tersebut tidak bisa lagi membuka portal.`)) return;
    try { const r = await API.del('/api/pengguna/' + b.dataset.hapus); toast(r.pesan); pageAkun(); }
    catch (e) { toast(e.message, 'error'); }
  });
}

/* form tambah/ubah akun wali — pilih santri + username (default no. WA) */
async function formAkunWali(id, list, selesai) {
  let santri = [];
  try { santri = await API.get('/api/santri'); } catch (e) { return toast('Gagal memuat data santri: ' + e.message, 'error'); }
  const lama = id ? list.find(x => x.id === id) : null;
  const dipakai = {};
  list.forEach(u => { if (u.peran === 'wali' && u.santri_id && u.id !== (id || '')) dipakai[u.santri_id] = true; });
  const opsi = santri.map(s => `<option value="${esc(s.id)}" ${lama && lama.santri_id === s.id ? 'selected' : (dipakai[s.id] ? 'disabled' : '')}>
      ${esc(s.nama)} — ${esc(s.kelas || '')}${dipakai[s.id] ? ' (sudah punya akun)' : ''}</option>`).join('');

  openModal(lama ? 'Ubah Akun Wali' : 'Tambah Akun Wali', `
    <div class="form-grid">
      <div class="field full"><label>Santri</label>
        <select id="f-santri">${opsi || '<option value="">Belum ada data santri</option>'}</select>
        <span class="hint">Portal hanya menampilkan tagihan &amp; saldo santri ini.</span></div>
      <div class="field"><label>Nama Pengguna</label>
        <input id="f-user" value="${esc(lama ? lama.username : '')}" placeholder="otomatis dari no. WA" autocapitalize="none" autocomplete="off"></div>
      <div class="field"><label>Nama Tampilan</label>
        <input id="f-nama" value="${esc(lama ? lama.nama : '')}" placeholder="Wali Ahmad"></div>
      <div class="field"><label>${lama ? 'Kata Sandi Baru (opsional)' : 'Kata Sandi'}</label>
        <input type="password" id="f-sandi" placeholder="min. 4 karakter" autocomplete="new-password"></div>
      <div class="field"><label>Status</label>
        <select id="f-aktif">
          <option value="1" ${!lama || lama.aktif ? 'selected' : ''}>Aktif</option>
          <option value="0" ${lama && !lama.aktif ? 'selected' : ''}>Nonaktif</option>
        </select></div>
    </div>`,
    `<button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn btn-primary" id="f-simpan">${lama ? 'Simpan Perubahan' : 'Buat Akun'}</button>`, 560);

  const sel = $('#f-santri');
  const isiUserDariSantri = () => {
    if (lama || $('#f-user').value.trim()) return;
    const s = santri.find(x => x.id === sel.value);
    const wa = String((s && (s.no_wa || s.telepon)) || '').replace(/\D/g, '');
    if (wa) $('#f-user').value = wa;
    if (s && !$('#f-nama').value.trim()) $('#f-nama').value = 'Wali ' + s.nama;
  };
  sel.onchange = isiUserDariSantri;
  isiUserDariSantri();

  $('#f-simpan').onclick = async () => {
    const body = {
      peran: 'wali',
      santri_id: sel.value,
      username: $('#f-user').value.trim(),
      nama: $('#f-nama').value.trim(),
      aktif: $('#f-aktif').value === '1'
    };
    const s = $('#f-sandi').value;
    if (s) body.sandi = s;
    if (!body.santri_id) return toast('Pilih santri terlebih dahulu', 'error');
    if (!body.username) return toast('Nama pengguna wajib diisi', 'error');
    try {
      const r = lama ? await API.put('/api/pengguna/' + id, body) : await API.post('/api/pengguna', body);
      toast(r.pesan || (lama ? 'Akun diperbarui' : 'Akun dibuat'));
      closeModal();
      selesai && selesai();
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* ---------- DAFTAR LOGIN WALI MASSAL ----------
   username = angka no HP wali, kata sandi baku 12345678 lalu dikirim
   ke wali via WhatsApp (antrean bot). Sandi juga tampil permanen di tabel admin. */
async function daftarLoginWali(list, selesai) {
  let santri = [];
  try { santri = await API.get('/api/santri'); }
  catch (e) { return toast('Gagal memuat data santri: ' + e.message, 'error'); }
  const punya = {};
  list.forEach(u => { if (u.peran === 'wali' && u.santri_id) punya[u.santri_id] = true; });
  const siap = [], tanpaHp = [];
  santri.forEach(s => {
    const d = String(s.no_wa || s.telepon || '').replace(/\D/g, '');
    if (d.length < 8) { tanpaHp.push(s); return; }
    if (punya[s.id]) return;
    siap.push(s);
  });
  const sudahAkun = santri.length - siap.length - tanpaHp.length;

  if (!siap.length) {
    return openModal('Daftar Login Wali', `
      <p class="hint">Tidak ada santri baru yang bisa dibuat akunnya.</p>
      <ul class="hint" style="margin:10px 0 0 18px">
        <li>${sudahAkun} santri sudah punya akun wali</li>
        <li>${tanpaHp.length} santri tanpa no. HP valid (isi di Data Santri)</li>
      </ul>`,
      `<button class="btn btn-primary" onclick="closeModal()">Tutup</button>`, 520);
  }

  openModal('Daftar Login Wali (Massal)', `
    <p class="hint">Akun dibuat untuk <strong>${siap.length} santri</strong> yang belum punya akun wali.
      <strong>Nama pengguna = nomor HP wali</strong> (angka saja), kata sandi baku <strong>12345678</strong>.</p>
    <div class="akun-hak" style="margin-top:12px">
      <div><span class="badge aktif">${siap.length} dibuat</span><p>Belum punya akun &amp; no. HP valid.</p></div>
      <div><span class="badge sebagian">${sudahAkun} sudah ada</span><p>Sudah punya akun wali — dilewati.</p></div>
      <div><span class="badge belum">${tanpaHp.length} tanpa HP</span><p>No. HP kosong / tidak valid.</p></div>
    </div>
    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:14px;font-size:13px;cursor:pointer">
      <input type="checkbox" id="dw-kirim" checked style="width:auto;margin-top:3px">
      <span>Kirim pesan WhatsApp berisi nama pengguna, kata sandi &amp; tautan masuk ke setiap wali</span>
    </label>`,
    `<button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn btn-primary" id="dw-ok">Buat ${siap.length} Akun</button>`, 560);

  $('#dw-ok').onclick = async () => {
    const b = $('#dw-ok'); b.disabled = true; b.textContent = 'Memproses…';
    try {
      const r = await API.post('/api/pengguna', { act: 'daftar-wali', kirim: $('#dw-kirim').checked });
      hasilAkunWali(r, selesai, 'Akun Wali Berhasil Dibuat');
    } catch (e) { toast(e.message, 'error'); b.disabled = false; b.textContent = 'Buat ' + siap.length + ' Akun'; }
  };
}

/* kirim (ulang) kredensial — id kosong = kirim massal ke semua akun wali */
async function kirimSandiWali(id, nama, selesai) {
  const massal = !id;
  const tanya = massal
    ? 'Setel ulang kata sandi semua akun wali ke 12345678 lalu kirim ke mereka via WhatsApp?\n\nAkun yang sandinya sudah diganti pemiliknya sendiri akan dilewati.'
    : `Kirim nama pengguna & kata sandi untuk "${nama}" via WhatsApp?\n\nKata sandi akan di-set ulang ke baku 12345678.`;
  if (!confirm(tanya)) return;
  try {
    const r = await API.post('/api/pengguna', massal ? { act: 'kirim-akun', semua: true } : { act: 'kirim-akun', id });
    hasilAkunWali(r, selesai, massal ? 'Kirim Sandi ke Semua Wali' : 'Kirim Sandi — ' + (nama || ''));
  } catch (e) { toast(e.message, 'error'); }
}

/* tampilan hasil pembuatan / pengiriman kredensial + tombol salin */
function hasilAkunWali(r, selesai, judul) {
  const rows = r.dibuat || r.dikirim || [];
  const url = r.url || '';
  if (!rows.length) {
    openModal(judul || 'Kirim Kredensial', `
      <p class="hint">${esc(r.pesan || 'Tidak ada pesan yang bisa diantrekan.')}</p>`,
      `<button class="btn btn-primary" onclick="closeModal()">Tutup</button>`, 520);
    selesai && selesai();
    return;
  }
  const barisTabel = rows.map((u, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(u.nama_santri || u.nama)}${u.kelas ? `<br><small class="muted">${esc(u.kelas)}</small>` : ''}</td>
      <td><strong>${esc(u.nama)}</strong></td>
      <td><code>${esc(u.username)}</code></td>
      <td><code>${esc(u.sandi)}</code></td>
      <td class="nowrap">${esc(u.no_hp || '—')}</td>
    </tr>`).join('');

  openModal(judul || 'Akun Wali Berhasil Dibuat', `
    <p class="hint">${esc(r.pesan || '')}</p>
    <div class="table-wrap" style="margin-top:10px">
      <table>
        <thead><tr><th>#</th><th>Santri</th><th>Nama Wali</th><th>Nama Pengguna</th><th>Kata Sandi</th><th>No HP</th></tr></thead>
        <tbody>${barisTabel}</tbody>
      </table>
    </div>
    <p class="hint" style="margin-top:10px">⚠️ Kata sandi hanya ditampilkan <strong>sekali</strong> di sini — salin sebelum menutup jendela.</p>
    ${url ? `<p class="hint" style="margin-top:4px">Tautan masuk: <code>${esc(url)}</code></p>` : ''}`,
    `<button class="btn" id="dw-salin">📋 Salin Semua</button>
     <button class="btn btn-primary" onclick="closeModal()">Selesai</button>`, 720);

  $('#dw-salin').onclick = async () => {
    const t = ['Nama Santri\tNama Wali\tNama Pengguna\tKata Sandi\tNo HP']
      .concat(rows.map(u => `${u.nama_santri || u.nama}\t${u.nama}\t${u.username}\t${u.sandi}\t${u.no_hp || ''}`))
      .join('\n');
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); ok = true; } } catch (e) {}
    toast(ok ? 'Disalin ke papan klip' : 'Gagal menyalin — salin manual dari tabel', ok ? '' : 'error');
  };
  selesai && selesai();
}

/* form tambah/ubah akun UPJ — petugas Kas Khusus Keluar (tanpa santri) */
function formAkunUpj(id, list, selesai) {
  const lama = id ? list.find(x => x.id === id) : null;
  openModal(lama ? 'Ubah Akun UPJ' : 'Tambah Akun UPJ', `
    <div class="form-grid">
      <div class="field"><label>Nama Pengguna</label>
        <input id="fu-user" value="${esc(lama ? lama.username : '')}" placeholder="mis. upj1" autocapitalize="none" autocomplete="off"></div>
      <div class="field"><label>Nama Tampilan</label>
        <input id="fu-nama" value="${esc(lama ? lama.nama : '')}" placeholder="Petugas UPJ"></div>
      <div class="field"><label>${lama ? 'Kata Sandi Baru (opsional)' : 'Kata Sandi'}</label>
        <input type="password" id="fu-sandi" placeholder="min. 4 karakter" autocomplete="new-password"></div>
      <div class="field"><label>Status</label>
        <select id="fu-aktif">
          <option value="1" ${!lama || lama.aktif ? 'selected' : ''}>Aktif</option>
          <option value="0" ${lama && !lama.aktif ? 'selected' : ''}>Nonaktif</option>
        </select></div>
    </div>
    <p class="hint">Akun UPJ <strong>hanya bisa membuka Kas Khusus Keluar</strong> — saldo pengeluaran (gabungan Uang Saku + Tabungan + Tagihan Lain), tarik tunai, entry kas keluar kas khusus, serta mutasi &amp; rekap ketiganya. Menu lain tidak muncul dan ditolak server.</p>`,
    `<button class="btn" onclick="closeModal()">Batal</button>
     <button class="btn btn-primary" id="fu-simpan">${lama ? 'Simpan Perubahan' : 'Buat Akun'}</button>`, 560);

  $('#fu-simpan').onclick = async () => {
    const body = {
      peran: 'upj',
      username: $('#fu-user').value.trim(),
      nama: $('#fu-nama').value.trim(),
      aktif: $('#fu-aktif').value === '1'
    };
    const s = $('#fu-sandi').value;
    if (s) body.sandi = s;
    if (!body.username) return toast('Nama pengguna wajib diisi', 'error');
    if (!lama && !body.sandi) return toast('Kata sandi wajib diisi', 'error');
    try {
      const r = lama ? await API.put('/api/pengguna/' + id, body) : await API.post('/api/pengguna', body);
      toast(r.pesan || (lama ? 'Akun diperbarui' : 'Akun dibuat'));
      closeModal();
      selesai && selesai();
    } catch (e) { toast(e.message, 'error'); }
  };
}

/* pratinjau portal wali oleh admin (data pakai &santri_id=) */
async function pratinjauPortal(idSantri) {
  openModal('Pratinjau Portal Wali', `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat…</p></div>`, `<button class="btn" onclick="closeModal()">Tutup</button>`, 560);
  try {
    const [ring, tg] = await Promise.all([
      API.get('/api/wali?santri_id=' + encodeURIComponent(idSantri)),
      API.get('/api/wali?sub=tagihan&santri_id=' + encodeURIComponent(idSantri))
    ]);
    const s = ring.santri || {}, saldo = ring.saldo || {}, tb = ring.tagihan_bulan || {};
    const rows = (tg.list || []).slice(0, 8).map(r => waliBarisTagihan(r)).join('')
      || '<p class="muted" style="font-size:13px">Tidak ada tagihan.</p>';
    $('#modalBody').innerHTML = `
      <div class="wali-hero">
        <div><span class="wali-hero-label">Portal milik</span>
          <strong>${esc(s.nama)}</strong>
          <span class="wali-hero-sub">${esc(s.kelas || '')}${s.asrama ? ' · ' + esc(s.asrama) : ''}</span></div>
        <span class="badge ${s.status === 'aktif' ? 'aktif' : 'cuti'}">${esc(s.status || '-')}</span>
      </div>
      <div class="wali-saldo-grid">
        ${WALI_AKUN.map(a => `<div class="wali-saldo"><span class="wali-saldo-ico">${a.ico}</span>
          <span class="wali-saldo-nama">${a.nama}</span><strong>${fmt(saldo[a.key] || 0)}</strong></div>`).join('')}
      </div>
      <div class="wali-total">
        <div><span>Tagihan ${esc(periodeLabel(tb.periode || thisMonth()))}</span><strong>${fmt(tb.sisa || 0)}</strong></div>
        <div><span>Total Belum Lunas</span><strong class="merah">${fmt(ring.sisa_semua || 0)}</strong></div>
      </div>
      <div class="card" style="margin-top:12px"><div class="card-pad"><div class="wali-rows">${rows}</div></div></div>
      <p class="hint" style="margin-top:10px">Itu tampilan yang dilihat wali — hanya data santri ini, tanpa menu pengurus.</p>`;
  } catch (e) {
    $('#modalBody').innerHTML = `<div class="empty"><div class="empty-ico">⚠️</div><p>${esc(e.message)}</p></div>`;
  }
}

/* =========================================================
   PORTAL WALI SANTRI — mobile first
   ========================================================= */
const WALI_AKUN = [
  { k: 'uang-saku',    ico: '🪙', nama: 'Uang Saku',    key: 'uang_saku' },
  { k: 'tabungan',     ico: '🏦', nama: 'Tabungan',     key: 'tabungan' },
  { k: 'tagihan-lain', ico: '📄', nama: 'Tagihan Lain', key: 'tagihan_lain' }
];
const WALI_STATE = { akun: 'uang-saku', arah: 'semua', periode: '', status: '', dari: '', sampai: '', tahun: 0 };
let WALI_RINGKAS = null;

/** Isi dropdown tahun informasi keuangan di header portal wali.
    Opsi = daftar tahun sampai tahun aktif (tahun depan belum punya data).
    Tahun terpilih disimpan ke WALI_STATE.tahun & dikirim sebagai &tahun= pada
    semua data wali — TIDAK mengubah tahun aktif global (urusan admin). */
function waliIsiTahun() {
  const sel = $('#waliTahun');
  if (!sel) return;
  /* opsi: tahun sampai tahun aktif + tahun yang sudah punya file data
     (mis. 2027 yang sudah disiapkan admin walau belum jadi tahun aktif) */
  const ops = TAHUN_DAFTAR.filter(y => y <= TAHUN_AKTIF || TAHUN_ADA.includes(y));
  const daftarStr = ops.join(',');
  if (sel.dataset.daftar !== daftarStr) {
    sel.innerHTML = ops.map(y => `<option value="${y}">${y}</option>`).join('');
    sel.dataset.daftar = daftarStr;
    sel.hidden = false;
  }
  if (!WALI_STATE.tahun || !ops.includes(WALI_STATE.tahun)) WALI_STATE.tahun = TAHUN_AKTIF;
  if (sel.value !== String(WALI_STATE.tahun)) sel.value = String(WALI_STATE.tahun);
}

function waliMuat() {
  $('#waliContent').innerHTML = `<div class="empty"><div class="empty-ico">⏳</div><p>Memuat data…</p></div>`;
}
function waliGagal(e) {
  $('#waliContent').innerHTML = `<div class="empty"><div class="empty-ico">⚠️</div><p>${esc(e.message || e)}</p>
    <button class="btn" id="wali-ulang">Coba Lagi</button></div>`;
  $('#wali-ulang').onclick = () => navigate();
}
async function waliAmbil(sub, params) {
  const q = new URLSearchParams(Object.assign({ sub: sub || 'ringkas' }, params || {}));
  if (WALI_STATE.tahun) q.set('tahun', WALI_STATE.tahun);   /* tahun informasi keuangan pilihan wali */
  const d = await API.get('/api/wali?' + q.toString());
  if (d.santri && d.santri.nama) $('#waliNamaSantri').textContent = d.santri.nama;
  if (sub === 'ringkas' || !sub) WALI_RINGKAS = d;
  return d;
}
function waliNavAktif(key) { $$('#waliNav a').forEach(a => a.classList.toggle('active', a.dataset.w === key)); }

function waliBarisTagihan(r, bisaKlik) {
  return `<div class="wali-row${bisaKlik ? ' klik' : ''}" ${bisaKlik ? `data-tag="${esc(r.id)}"` : ''}>
    <div class="wali-row-utama">
      <strong>${esc(r.label)}</strong>
      <span class="muted">${esc(r.periode)}${(r.dibayar || 0) > 0 ? ' · dibayar ' + fmt(r.dibayar) : ''}</span>
    </div>
    <div class="wali-row-kanan">
      <strong class="${r.sisa > 0 ? 'merah' : 'hijau'}">${r.sisa > 0 ? fmt(tampilSisa(r)) : 'Lunas'}</strong>
      <span class="badge ${esc(r.status)}">${esc(r.status)}</span>
    </div>
  </div>`;
}

/* ---------------- Beranda ---------------- */
async function waliBeranda() {
  waliMuat();
  let d;
  try { d = await waliAmbil('ringkas'); } catch (e) { return waliGagal(e); }
  const c = $('#waliContent');
  const s = d.santri || {}, saldo = d.saldo || {}, tg = d.tunggakan || {};
  const kartuSaldo = WALI_AKUN.map(a => `
    <div class="wali-saldo">
      <span class="wali-saldo-nama">${a.nama}</span>
      <strong>${fmt(saldo[a.key] || 0)}</strong>
    </div>`).join('');
  const rowsTunggak = (tg.rows || []).slice(0, 3).map(r => waliBarisTagihan(r, true)).join('');
  const menuCepat = [
    { ico: '🧾', judul: 'Biaya Tagihan', sub: 'Tagihan & tunggakan', href: '#/wali/tagihan' },
    { ico: '🪙', judul: 'Mutasi Uang Saku', sub: 'Masuk & keluar', akun: 'uang-saku' },
    { ico: '🏦', judul: 'Mutasi Tabungan', sub: 'Setoran & penarikan', akun: 'tabungan' },
    { ico: '📄', judul: 'Mutasi Tagihan Lain', sub: 'Penerimaan & kembali', akun: 'tagihan-lain' },
    { ico: '📜', judul: 'Riwayat Pembayaran', sub: 'Semua pembayaran', href: '#/wali/riwayat' },
    { ico: '🎫', judul: 'Kartu Kepulangan', sub: 'Unduh kartu kepulangan', href: '#/wali/kepulangan' }
  ].map(m => m.href
    ? `<a class="wali-menu-item" href="${m.href}"><span class="wali-menu-ico">${m.ico}</span><strong>${m.judul}</strong><span>${m.sub}</span></a>`
    : `<button class="wali-menu-item" type="button" data-akun-menu="${m.akun}"><span class="wali-menu-ico">${m.ico}</span><strong>${m.judul}</strong><span>${m.sub}</span></button>`
  ).join('');

  c.innerHTML = `
    <div class="wali-hero">
      <div>
        <span class="wali-hero-label">Assalamu'alaikum</span>
        <strong>${esc(s.nama || SESI.nama || '')}</strong>
        <span class="wali-hero-sub">${esc(s.kelas || '')}${s.asrama ? ' · ' + esc(s.asrama) : ''}${s.nis ? ' · NIS ' + esc(s.nis) : ''}</span>
      </div>
      <span class="badge ${s.status === 'aktif' ? 'aktif' : 'cuti'}">${esc(s.status || '-')}</span>
    </div>

    <div class="wali-saldo-grid">${kartuSaldo}</div>

    <div class="wali-menu">${menuCepat}</div>

    <div class="wali-total">
      <div><span>Total Saldo Kas Khusus</span><strong class="hijau">${fmt(saldo.total || 0)}</strong></div>
      <div><span>Total Tagihan Belum Lunas</span><strong class="merah">${fmt(d.sisa_semua || 0)}</strong></div>
    </div>

    ${tg.jumlah ? `
    <div class="card">
      <div class="card-head">
        <div><h3>⏰ Tunggakan</h3><span class="muted">${tg.jumlah} tagihan · ${fmt(tg.total)}</span></div>
        <a class="btn btn-sm" href="#/wali/tagihan">Detail</a>
      </div>
      <div class="card-pad"><div class="wali-rows">${rowsTunggak}</div></div>
    </div>` : ''}

    ${waliKartuSandi()}

    <p class="wali-footer muted">Data diperbarui langsung dari pesantren · akun <strong>${esc(SESI.username || '')}</strong></p>
  `;
  waliPasangSandi();
  $$('[data-akun-menu]', c).forEach(b => b.onclick = () => { WALI_STATE.akun = b.dataset.akunMenu; location.hash = '#/wali/mutasi'; });
  $$('[data-tag]', c).forEach(el => el.onclick = () => waliRiwayat(d.tunggakan.rows.find(r => r.id === el.dataset.tag)));
}

/* ---------------- Tagihan ---------------- */
async function waliTagihan() {
  waliMuat();
  let d;
  const q = {};
  if (WALI_STATE.periode) q.periode = WALI_STATE.periode;
  if (WALI_STATE.status) q.status = WALI_STATE.status;
  try { d = await waliAmbil('tagihan', q); } catch (e) { return waliGagal(e); }
  const c = $('#waliContent');
  const ring = d.ringkas || {};
  const chipPeriode = [{ p: '', label: 'Semua' }].concat((d.rekap || []).map(r => ({ p: r.periode, label: periodeLabel(r.periode) })))
    .map(x => `<button class="chip${WALI_STATE.periode === x.p ? ' aktif' : ''}" data-periode="${esc(x.p)}">${esc(x.label)}</button>`).join('');
  const chipStatus = [['', 'Semua'], ['belum', 'Belum'], ['sebagian', 'Sebagian'], ['lunas', 'Lunas']]
    .map(([v, l]) => `<button class="chip${WALI_STATE.status === v ? ' aktif' : ''}" data-status="${esc(v)}">${l}</button>`).join('');
  const rows = (d.list || []).map(r => waliBarisTagihan(r, true)).join('')
    || `<div class="empty"><div class="empty-ico">🧾</div><p>Tidak ada tagihan pada filter ini.</p></div>`;

  c.innerHTML = `
    <div class="wali-total">
      <div><span>Total Tagihan</span><strong>${fmt(ring.total || 0)}</strong></div>
      <div><span>Sudah Dibayar</span><strong class="hijau">${fmt(ring.dibayar || 0)}</strong></div>
      <div><span>Sisa</span><strong class="merah">${fmt(ring.sisa || 0)}</strong></div>
    </div>
    <div class="wali-filter">
      <span class="wali-filter-label">Periode</span>
      <div class="wali-chips">${chipPeriode}</div>
      <span class="wali-filter-label">Status</span>
      <div class="wali-chips">${chipStatus}</div>
    </div>
    <div class="card"><div class="card-pad"><div class="wali-rows">${rows}</div>
      <p class="muted" style="font-size:12px;margin-top:10px">Menampilkan ${d.jumlah || 0} dari ${ring.jumlah || 0} tagihan — tap baris utk riwayat pembayaran.</p>
    </div></div>
  `;
  $$('[data-periode]', c).forEach(b => b.onclick = () => { WALI_STATE.periode = b.dataset.periode; waliTagihan(); });
  $$('[data-status]', c).forEach(b => b.onclick = () => { WALI_STATE.status = b.dataset.status; waliTagihan(); });
  $$('[data-tag]', c).forEach(el => el.onclick = () => {
    const r = (d.list || []).find(x => x.id === el.dataset.tag);
    waliRiwayat(r);
  });
}

function waliRiwayat(r) {
  if (!r) return;
  const riw = (r.riwayat || []);
  const body = `
    <div class="wali-riwayat">
      <div class="flex" style="justify-content:space-between">
        <div><strong>${esc(r.label)}</strong><br><span class="muted">${esc(r.periode)} · ${esc(r.jenis || '')}</span></div>
        <span class="badge ${esc(r.status)}">${esc(r.status)}</span>
      </div>
      <div class="wali-total" style="margin-top:12px">
        <div><span>Tagihan</span><strong>${fmt(r.nominal || 0)}</strong></div>
        <div><span>Dibayar</span><strong class="hijau">${fmt(r.dibayar || 0)}</strong></div>
        <div><span>Sisa</span><strong class="${r.sisa > 0 ? 'merah' : 'hijau'}">${fmt(r.sisa || 0)}</strong></div>
      </div>
      <h4 style="margin:14px 0 8px;font-size:13px">Riwayat Pembayaran</h4>
      ${riw.length ? riw.map(p => `
        <div class="wali-row">
          <div class="wali-row-utama"><strong>${fmt(p.jumlah)}</strong>
            <span class="muted">${tglLabel(p.tanggal)}${p.metode ? ' · ' + esc(p.metode) : ''}</span></div>
          <div class="wali-row-kanan"><span class="muted">${esc(p.keterangan || '')}</span></div>
        </div>`).join('') : '<p class="muted" style="font-size:13px">Belum ada pembayaran.</p>'}
    </div>`;
  openModal('Riwayat Tagihan', body, `<button class="btn" onclick="closeModal()">Tutup</button>`, 480);
}

/* ---------------- Riwayat Pembayaran (semua tagihan) ---------------- */
async function waliRiwayatHalaman() {
  waliMuat();
  let d;
  try { d = await waliAmbil('tagihan', {}); } catch (e) { return waliGagal(e); }
  const c = $('#waliContent');
  const semua = [];
  (d.list || []).forEach(r => {
    (r.riwayat || []).forEach(p => semua.push(Object.assign({}, p, {
      tagihan_id: r.id, label: r.label, periode: r.periode,
      status: r.status, nominal: r.nominal, dibayar: r.dibayar, sisa: r.sisa, jenis: r.jenis
    })));
  });
  semua.sort((a, b) => String(b.tanggal || '').localeCompare(String(a.tanggal || '')));
  const totalBayar = semua.reduce((s, x) => s + (x.jumlah || 0), 0);
  const rows = semua.slice(0, 200).map((p, i) => `
    <div class="wali-row klik" data-riw="${i}">
      <div class="wali-row-utama">
        <strong>${esc(p.label)}</strong>
        <span class="muted">${tglLabel(p.tanggal)}${p.periode ? ' · ' + esc(p.periode) : ''}${p.metode ? ' · ' + esc(p.metode) : ''}</span>
      </div>
      <div class="wali-row-kanan">
        <strong class="hijau">${fmt(p.jumlah || 0)}</strong>
        <span class="muted">${esc(p.keterangan || '')}</span>
      </div>
    </div>`).join('')
    || `<div class="empty"><div class="empty-ico">📜</div><p>Belum ada riwayat pembayaran.</p></div>`;

  c.innerHTML = `
    <div class="wali-total">
      <div><span>Total Pembayaran</span><strong class="hijau">${fmt(totalBayar)}</strong></div>
      <div><span>Jumlah Transaksi</span><strong>${semua.length}</strong></div>
    </div>
    <div class="card">
      <div class="card-head"><div><h3>📜 Riwayat Pembayaran</h3>
        <span class="muted">${semua.length} pembayaran${semua.length > 200 ? ' · menampilkan 200 terbaru' : ''}</span></div></div>
      <div class="card-pad"><div class="wali-rows">${rows}</div></div>
    </div>`;
  $$('[data-riw]', c).forEach(el => el.onclick = () => {
    const p = semua[+el.dataset.riw];
    const r = (d.list || []).find(x => x.id === p.tagihan_id);
    waliRiwayat(r);
  });
}

/* =========================================================
   KARTU KEPULANGAN — portal wali (rencana bayar, angsur,
   surat kesanggupan) + halaman admin (daftar & unduh kartu)
   — memakai tglPanjang() & tglLabel() yang sudah ada
   ========================================================= */

/** render kartu (#kk-kartu) — dipakai halaman wali & modal admin; diunduh via domJPG */
function kartuKepulanganHTML(d) {
  const p = d.profil || {}, s = d.santri || {};
  const statusTeks = d.lunas ? 'LUNAS'
    : d.kesanggupan ? 'SURAT KESANGGUPAN'
    : d.siap ? 'RENCANA PEMBAYARAN' : 'BELUM LENGKAP';
  const belum = (d.tagihan || []).filter(r => (r.sisa || 0) > 0);
  const baris = belum.map(r => {
    const plan = r.rencana ? 'Rencana ' + tglLabel(r.rencana)
      : (r.angsur || []).length ? 'Angsur ' + r.angsur.length + '× — ' + r.angsur.map(tglLabel).join(', ')
      : '—';
    return `<tr><td>${esc(r.label)}</td><td>${esc(r.periode)}</td><td class="num">${fmt(tampilSisa(r))}</td><td>${esc(plan)}</td></tr>`;
  }).join('');
  return `
  <div class="kk-kartu" id="kk-kartu">
    <div class="kk-kop">
      ${p.logo ? `<img class="kk-logo" src="${esc(p.logo)}" alt="">`
        : `<span class="kk-logo-teks">${esc(p.logo_teks || 'PP')}</span>`}
      <div class="kk-kop-teks">
        <strong>${esc(p.nama_pesantren || 'Pesantren')}</strong>
        <span>${esc(p.alamat || '')}</span>
      </div>
    </div>
    <div class="kk-judul">KARTU KEPULANGAN</div>
    <div class="kk-identitas">
      <div><span>NIS</span><strong>${esc(s.nis || '-')}</strong></div>
      <div><span>Nama</span><strong>${esc(s.nama || '-')}</strong></div>
      <div><span>Kelas</span><strong>${esc(s.kelas || '-')}</strong></div>
      <div><span>Asrama</span><strong>${esc(s.asrama || '-')}</strong></div>
    </div>
    <div class="kk-status${d.lunas ? ' kk-status-lunas' : ''}">
      <div><span>Status Tagihan</span><strong>${statusTeks}</strong></div>
      <div><span>Tanggal Kepulangan</span><strong>${d.tanggal_kepulangan ? tglPanjang(d.tanggal_kepulangan) : 'Belum diatur'}</strong></div>
    </div>
    ${belum.length ? `
    <table class="kk-tabel">
      <thead><tr><th>Tagihan</th><th>Periode</th><th class="num">Sisa</th><th>Rencana / Angsur</th></tr></thead>
      <tbody>${baris}</tbody>
    </table>` : `<div class="kk-lunas-notice">✔ SELURUH TAGIHAN SUDAH LUNAS</div>`}
    ${d.kesanggupan ? `<div class="kk-kes"><strong>Surat Kesanggupan</strong> — batas ${tglPanjang(d.kesanggupan.batas)}${d.kesanggupan.catatan ? `<br>${esc(d.kesanggupan.catatan)}` : ''}</div>` : ''}
    <div class="kk-ttd">
      <div class="kk-ttd-kiri">
        <span class="kk-ttd-kecil">Mengetahui,</span>
        ${p.cap ? `<div class="kk-ttd-cap"><img class="kk-cap" src="${esc(p.cap)}" alt=""></div>` : ''}
        <div class="kk-ttd-blok">
          <strong>Mudir</strong>
          <div class="kk-ttd-ttd">
            ${p.ttd_mudir ? `<img class="kk-ttd-img" src="${esc(p.ttd_mudir)}" alt="">` : '<div class="kk-ttd-ruang"></div>'}
          </div>
          <span>${esc(p.mudir || '')}</span>
        </div>
      </div>
      <div class="kk-ttd-kanan">
        <span>${esc(p.kota || 'Ngawen')}, ${tglPanjang(d.hari_ini)}</span>
        ${p.cap ? '<div class="kk-ttd-cap" aria-hidden="true"></div>' : ''}
        <div class="kk-ttd-blok">
          <strong>Bendahara</strong>
          <div class="kk-ttd-ttd">
            ${p.ttd_bendahara ? `<img class="kk-ttd-img" src="${esc(p.ttd_bendahara)}" alt="">` : '<div class="kk-ttd-ruang"></div>'}
          </div>
          <span>${esc(p.bendahara || '')}</span>
        </div>
      </div>
    </div>
  </div>`;
}

async function kkUnduh(nis) {
  const jpg = await domJPG('kk-kartu', 'Kartu Kepulangan');
  const a = document.createElement('a');
  a.href = jpg;
  a.download = 'KartuKepulangan_' + String(nis || 'tanpa-nis').replace(/[\\/:*?"<>|]+/g, '-') + '.jpg';
  a.click();
  toast('Kartu Kepulangan diunduh');
}
async function kkCetak() {
  const jpg = await domJPG('kk-kartu', 'Kartu Kepulangan');
  await cetakDokumenGambar(jpg, 'Kartu Kepulangan');
}

function waliBarisKepulangan(r) {
  const id = esc(r.id);
  const tanpaAksi = !r.id;   // baris sintetis Tagihan Lain (utang saldo kas) — tanpa tombol aksi
  const ada = !!(r.rencana || (r.angsur || []).length);
  const plan = r.rencana
    ? `<span class="chip">📅 Rencana ${tglLabel(r.rencana)}</span>`
    : (r.angsur || []).length
      ? `<span class="chip">✂ Angsur ${r.angsur.length}×: ${r.angsur.map(tglLabel).join(' · ')}</span>${r.angsur_lewat ? ' <span class="badge belum">⏱ Lewat batas</span>' : ''}`
      : tanpaAksi ? `<span class="chip">💳 Utang saldo Tagihan Lain</span>`
      : `<span class="chip">Belum ada rencana</span>`;
  /* baris form angsur: tanggal + nominal — nominal tersimpan (0 = entri lama) →
     diisi rata dari sisa supaya jumlahnya pas dengan sisa tagihan */
  const entri = (r.per_angsur && r.per_angsur.length) ? r.per_angsur
    : (r.angsur || []).map(t => ({ tanggal: t, nominal: 0 }));
  const nE = entri.length;
  const sisaE = Number(r.sisa) || 0;
  const perE = nE ? Math.floor(sisaE / nE) : 0;
  const nilaiE = (i, nm) => (nm > 0 ? nm : (nE ? (i === nE - 1 ? Math.round(sisaE - perE * (nE - 1)) : perE) : ''));
  return `
  <div class="wali-kk-baris">
    <div class="wali-kk-info">
      <strong>${esc(r.label)}</strong>
      <span class="muted">${esc(r.periode)} · ${esc(r.jenis)} · sisa ${fmt(tampilSisa(r))}</span>
      <div class="wali-kk-plan">${plan}</div>
      <div class="kk-form" id="kk-f-rencana-${id}" hidden>
        <input type="date" data-inp-rencana="${id}" value="${esc(r.rencana || '')}">
        <button class="btn btn-sm btn-primary" data-simpan-rencana="${id}">Simpan Rencana</button>
      </div>
      ${r.angsur_able ? `
      <div class="kk-form kk-form-angsur" id="kk-f-angsur-${id}" hidden>
        <div class="flex" style="gap:6px;align-items:center;flex-wrap:wrap">
          <span class="muted" style="font-size:12px">Jumlah cicilan</span>
          <input type="number" min="1" max="36" value="${nE || 3}" data-jml="${id}" style="width:64px">
          <button class="btn btn-sm" data-buat-tgl="${id}">Buat Tanggal</button>
        </div>
        <div class="kk-tgl-list" data-tgl-list="${id}">
          ${entri.map((a, i) => `
          <div class="kk-angsur-baris">
            <input type="date" data-atgl value="${esc(a.tanggal || '')}">
            <input type="number" min="1" step="any" data-anom value="${nilaiE(i, Number(a.nominal) || 0)}" placeholder="Nominal">
          </div>`).join('')}
        </div>
        <div class="kk-angsur-total muted" data-total="${id}"></div>
        <button class="btn btn-sm btn-primary" data-simpan-angsur="${id}" style="margin-top:6px">Simpan Angsur</button>
      </div>` : ''}
    </div>
    <div class="wali-kk-aksi">
      ${tanpaAksi ? '' : `
      <button class="btn btn-sm" data-toggle-rencana="${id}">📅 Rencana</button>
      ${r.angsur_able ? `<button class="btn btn-sm" data-toggle-angsur="${id}">✂ Angsur</button>` : ''}
      ${ada ? `<button class="btn btn-sm btn-danger" data-hapus-plan="${id}">✕ Hapus</button>` : ''}`}
    </div>
  </div>`;
}

/* ---------------- Kartu Kepulangan (portal wali) ---------------- */
async function waliKepulangan() {
  waliMuat();
  let d;
  try { d = await waliAmbil('kepulangan'); } catch (e) { return waliGagal(e); }
  const c = $('#waliContent');
  const belum = (d.tagihan || []).filter(r => (r.sisa || 0) > 0);
  const rows = belum.map(waliBarisKepulangan).join('');
  const statusTeks = d.lunas ? 'Lunas' : d.terkunci ? 'Terkunci' : d.siap ? 'Rencana Lengkap' : 'Belum Lengkap';
  const statusCls  = d.lunas || d.siap ? 'hijau' : 'merah';

  c.innerHTML = `
    <div class="wali-total">
      <div><span>Tanggal Kepulangan</span><strong>${d.tanggal_kepulangan ? tglPanjang(d.tanggal_kepulangan) : 'Belum diatur'}</strong></div>
      <div><span>Sisa Tagihan</span><strong class="${d.lunas ? 'hijau' : 'merah'}">${fmt(d.sisa_total)}</strong></div>
      <div><span>Status Kartu</span><strong class="${statusCls}">${statusTeks}</strong></div>
    </div>

    ${d.boleh_unduh ? `
    <div class="card">
      <div class="card-head"><div><h3>🎫 Kartu Kepulangan</h3><span class="muted">${esc(d.alasan)}</span></div>
        <div class="flex" style="gap:8px">
          <button class="btn btn-sm btn-primary" id="kk-unduh">⬇ Unduh JPG</button>
          <button class="btn btn-sm" id="kk-cetak">🖨 Cetak</button>
        </div></div>
      <div class="card-pad"><div class="kk-wrap">${kartuKepulanganHTML(d)}</div></div>
    </div>` : `
    <div class="card"><div class="card-pad"><p class="muted" style="margin:0">🔒 ${esc(d.alasan)}</p></div></div>`}

    ${belum.length ? `
    <div class="card">
      <div class="card-head"><div><h3>🧾 Tagihan Belum Lunas</h3>
        <span class="muted">${belum.length} tagihan · ${fmt(d.sisa_total)} — rencana bayar wajib setelah tanggal kepulangan</span></div></div>
      <div class="card-pad"><div class="wali-rows">${rows}</div></div>
    </div>` : ''}`;

  const kirim = async (body) => {
    try {
      const q = new URLSearchParams({ sub: 'kepulangan' });
      if (WALI_STATE.tahun) q.set('tahun', WALI_STATE.tahun);
      await API.post('/api/wali?' + q.toString(), body);
      toast('Tersimpan');
      waliKepulangan();
      return true;
    } catch (e) { toast(e.message, 'error'); return false; }
  };

  const uB = $('#kk-unduh', c);
  if (uB) uB.onclick = async () => { uB.disabled = true; try { await kkUnduh(d.santri.nis); } catch (e) { toast(e.message, 'error'); } finally { uB.disabled = false; } };
  const cB = $('#kk-cetak', c);
  if (cB) cB.onclick = async () => { cB.disabled = true; try { await kkCetak(); } catch (e) { toast(e.message, 'error'); } finally { cB.disabled = false; } };

  $$('[data-toggle-rencana]', c).forEach(b => b.onclick = () => {
    const id = b.dataset.toggleRencana;
    const f = $('#kk-f-rencana-' + id, c);
    const fa = $('#kk-f-angsur-' + id, c);
    if (fa) fa.hidden = true;
    f.hidden = !f.hidden;
  });
  $$('[data-toggle-angsur]', c).forEach(b => b.onclick = () => {
    const id = b.dataset.toggleAngsur;
    const f = $('#kk-f-angsur-' + id, c);
    const fr = $('#kk-f-rencana-' + id, c);
    if (fr) fr.hidden = true;
    f.hidden = !f.hidden;
    if (!f.hidden) { pasangInputAngsur(id); updTotalAngsur(id); }
  });
  $$('[data-simpan-rencana]', c).forEach(b => b.onclick = async () => {
    const id = b.dataset.simpanRencana;
    const v = $(`[data-inp-rencana="${id}"]`, c).value;
    if (!v) return toast('Pilih tanggal rencana bayar dulu', 'error');
    b.disabled = true;
    const ok = await kirim({ act: 'rencana', tagihan_id: id, tanggal: v });
    if (!ok) b.disabled = false;
  });
  /* baca baris form angsur (tanggal + nominal) & indikator jumlah total vs sisa */
  const barisAngsur = (id) => $$(`[data-tgl-list="${id}"] .kk-angsur-baris`, c).map(row => ({
    tanggal: ($('[data-atgl]', row) || {}).value || '',
    nominal: Number(($('[data-anom]', row) || {}).value || 0),
  }));
  const updTotalAngsur = (id) => {
    const box = $(`[data-total="${id}"]`, c);
    if (!box) return;
    const r = belum.find(x => x.id === id);
    const sisaR = r ? Number(r.sisa) || 0 : 0;
    const baris = barisAngsur(id);
    if (!baris.length) { box.textContent = ''; return; }
    const total = baris.reduce((a, x) => a + (x.nominal > 0 ? x.nominal : 0), 0);
    const pas = Math.abs(total - sisaR) <= 0.5;
    box.innerHTML = `Total <strong>${fmt(total)}</strong> / sisa ${fmt(sisaR)} ${pas ? '✔' : '— nominal harus pas dengan sisa'}`;
    box.classList.toggle('merah', !pas);
  };
  const pasangInputAngsur = (id) => {
    $$(`[data-tgl-list="${id}"] input`, c).forEach(inp => inp.oninput = () => updTotalAngsur(id));
  };
  $$('[data-buat-tgl]', c).forEach(b => b.onclick = () => {
    const id = b.dataset.buatTgl;
    const n = Math.min(36, Math.max(1, Number($(`[data-jml="${id}"]`, c).value) || 3));
    const r = belum.find(x => x.id === id);
    const sisaR = r ? Number(r.sisa) || 0 : 0;
    const per = Math.floor(sisaR / n);
    $(`[data-tgl-list="${id}"]`, c).innerHTML = Array.from({ length: n }, (_, i) => {
      const nm = i === n - 1 ? Math.round(sisaR - per * (n - 1)) : per;
      return `<div class="kk-angsur-baris"><input type="date" data-atgl>` +
        `<input type="number" min="1" step="any" data-anom value="${nm > 0 ? nm : ''}" placeholder="Nominal"></div>`;
    }).join('');
    pasangInputAngsur(id);
    updTotalAngsur(id);
  });
  $$('[data-simpan-angsur]', c).forEach(b => b.onclick = async () => {
    const id = b.dataset.simpanAngsur;
    const baris = barisAngsur(id).filter(x => x.tanggal);
    if (!baris.length) return toast('Isi tanggal angsuran dulu — klik "Buat Tanggal"', 'error');
    if (baris.some(x => !(x.nominal > 0))) return toast('Nominal tiap angsuran wajib diisi', 'error');
    const total = baris.reduce((a, x) => a + x.nominal, 0);
    const r = belum.find(x => x.id === id);
    const sisaR = r ? Number(r.sisa) || 0 : 0;
    if (Math.abs(total - sisaR) > 0.5) {
      return toast(`Total nominal (${fmt(total)}) harus sama dengan sisa tagihan (${fmt(sisaR)})`, 'error');
    }
    b.disabled = true;
    const ok = await kirim({ act: 'angsur', tagihan_id: id, angsur: baris });
    if (!ok) b.disabled = false;
  });
  $$('[data-hapus-plan]', c).forEach(b => b.onclick = async () => {
    const id = b.dataset.hapusPlan;
    const r = belum.find(x => x.id === id);
    b.disabled = true;
    const ok = await kirim({ act: r && r.rencana ? 'hapus-rencana' : 'hapus-angsur', tagihan_id: id });
    if (!ok) b.disabled = false;
  });
}

/* ---------------- Kartu Kepulangan (admin) ---------------- */
async function kkBukaAdmin(sid) {
  openModal('🎫 Kartu Kepulangan', '<div class="empty"><div class="empty-ico">⏳</div><p>Memuat kartu…</p></div>', '', 760);
  try {
    const d = await API.get('/api/kepulangan?sid=' + encodeURIComponent(sid));
    if (!d.siap) { $('#modalBody').innerHTML = `<p class="muted">${esc(d.alasan)}</p>`; return; }
    $('#modalBody').innerHTML = `
      <div class="kk-wrap">${kartuKepulanganHTML(d)}</div>
      <div class="flex" style="gap:8px;margin-top:12px">
        <button class="btn btn-primary" id="kk-unduh">⬇ Unduh JPG</button>
        <button class="btn" id="kk-cetak">🖨 Cetak</button>
      </div>`;
    $('#kk-unduh').onclick = async () => { const b = $('#kk-unduh'); b.disabled = true; try { await kkUnduh(d.santri.nis); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; } };
    $('#kk-cetak').onclick = async () => { const b = $('#kk-cetak'); b.disabled = true; try { await kkCetak(); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; } };
  } catch (e) { $('#modalBody').innerHTML = `<p class="merah">${esc(e.message)}</p>`; }
}

async function pageKepulangan() {
  const f = Object.assign({ q: '', status: 'semua' }, STATE.kepulangan);
  STATE.kepulangan = f;
  const d = await API.get('/api/kepulangan');
  const q = f.q.toLowerCase();
  const list = (d.list || []).filter(r => {
    if (f.status === 'lunas' && !r.lunas) return false;
    if (f.status === 'siap' && !(r.siap && !r.lunas)) return false;
    if (f.status === 'belum' && r.siap) return false;
    if (f.status === 'terkunci' && !r.terkunci) return false;
    if (q && !((r.santri.nama || '').toLowerCase().includes(q) || String(r.santri.nis || '').toLowerCase().includes(q))) return false;
    return true;
  });
  const chips = [['semua', 'Semua'], ['lunas', 'Lunas'], ['siap', 'Rencana/Kesanggupan'], ['belum', 'Belum Lengkap'], ['terkunci', 'Terkunci']]
    .map(([v, l]) => `<button class="chip${f.status === v ? ' aktif' : ''}" data-status="${v}">${l}</button>`).join('');
  const badgeR = (r) => r.lunas ? '<span class="badge lunas">Lunas</span>'
    : r.terkunci ? '<span class="badge belum">Terkunci</span>'
    : r.siap ? '<span class="badge lunas">Siap Unduh</span>'
    : '<span class="badge belum">Belum Lengkap</span>';
  const barisR = (r) => r.lunas ? '—'
    : [r.rencana_ok ? '📅 rencana lengkap' : '', r.kesanggupan ? '✍️ kesanggupan' : '',
       r.angsur_lewat ? '⏱ ' + r.angsur_lewat + ' angsur lewat batas' : ''].filter(Boolean).join('<br>') || '—';
  const rows = list.map((r, i) => `
    <tr>
      <td class="num">${i + 1}</td>
      <td class="nowrap">${esc(r.santri.nis)}</td>
      <td><strong>${esc(r.santri.nama)}</strong><br><small class="muted">${esc(r.santri.kelas)}${r.santri.asrama ? ' · ' + esc(r.santri.asrama) : ''}</small></td>
      <td class="num ${r.jumlah_belum ? 'neg' : 'pos'}">${r.jumlah_belum ? fmt(r.sisa_total) : 'Lunas'}</td>
      <td>${badgeR(r)}</td>
      <td class="nowrap">${barisR(r)}</td>
      <td class="actions"><button class="btn btn-sm" data-kk="${esc(r.santri.id)}"${r.boleh_unduh ? '' : ` disabled title="${esc(r.alasan)}"`}>🎫 Kartu</button></td>
    </tr>`).join('');

  cariSebelum('kk-q');
  $('#content').innerHTML = `
    <div class="card">
      <div class="card-head"><div><h3>🎫 Kartu Kepulangan</h3>
        <span class="muted">Tanggal kepulangan: <strong>${d.tanggal_kepulangan ? tglPanjang(d.tanggal_kepulangan) : 'belum diatur'}</strong> · ${d.jumlah} santri · ${list.length} ditampilkan</span></div>
        <a class="btn btn-sm" href="#/pengaturan">⚙ Pengaturan</a></div>
      <div class="card-pad">
        <div class="flex" style="gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <input id="kk-q" placeholder="Cari nama / NIS…" value="${esc(f.q)}" style="flex:1;min-width:180px">
          <div class="wali-chips">${chips}</div>
        </div>
        <div class="table-wrap">
          ${list.length ? `<table>
            <thead><tr><th class="num">No</th><th>NIS</th><th>Santri</th><th class="num">Sisa Tagihan</th><th>Status</th><th>Rencana / Kesanggupan</th><th></th></tr></thead>
            <tbody>${rows}</tbody></table>`
          : `<div class="empty"><div class="empty-ico">🎫</div><p>Tidak ada santri pada filter ini.</p></div>`}
        </div>
      </div>
    </div>`;

  pasangCari('kk-q', () => STATE.kepulangan, () => pageKepulangan(), 450);
  $$('[data-status]', $('#content')).forEach(b => b.onclick = () => { STATE.kepulangan.status = b.dataset.status; pageKepulangan(); });
  $$('[data-kk]', $('#content')).forEach(b => b.onclick = () => kkBukaAdmin(b.dataset.kk));
}

/* ---------------- Mutasi uang saku / tabungan / tagihan lain ---------------- */
async function waliMutasi() {
  waliMuat();
  const akun = WALI_AKUN.find(a => a.k === WALI_STATE.akun) || WALI_AKUN[0];
  const q = { akun: akun.k };
  if (WALI_STATE.arah && WALI_STATE.arah !== 'semua') q.arah = WALI_STATE.arah;
  if (WALI_STATE.dari) q.dari = WALI_STATE.dari;
  if (WALI_STATE.sampai) q.sampai = WALI_STATE.sampai;
  let d;
  try { d = await waliAmbil('mutasi', q); } catch (e) { return waliGagal(e); }
  const c = $('#waliContent');
  const tabAkun = WALI_AKUN.map(a => `<button class="chip${a.k === akun.k ? ' aktif' : ''}" data-akun="${a.k}">${a.ico} ${a.nama}</button>`).join('');
  const chipArah = [['', 'Semua'], ['masuk', 'Masuk'], ['keluar', 'Keluar']]
    .map(([v, l]) => `<button class="chip${WALI_STATE.arah === (v || 'semua') ? ' aktif' : ''}" data-arah="${esc(v)}">${l}</button>`).join('');
  const rows = (d.list || []).map(x => `
    <div class="wali-row">
      <div class="wali-row-utama">
        <strong>${esc(x.label_tagihan || x.keterangan || (x.arah === 'masuk' ? 'Pemasukan' : 'Pengeluaran'))}</strong>
        <span class="muted">${tglLabel(x.tanggal)}${x.no_bkm ? ' · ' + esc(x.no_bkm) : (x.no_bkk ? ' · ' + esc(x.no_bkk) : '')}</span>
      </div>
      <div class="wali-row-kanan">
        <strong class="${x.arah === 'masuk' ? 'hijau' : 'merah'}">${x.arah === 'masuk' ? '+' : '−'}${fmt(x.nominal)}</strong>
        <span class="muted">Saldo ${fmt(x.saldo)}</span>
      </div>
    </div>`).join('')
    || `<div class="empty"><div class="empty-ico">📒</div><p>Belum ada mutasi ${esc(akun.nama)}.</p></div>`;

  c.innerHTML = `
    <div class="wali-filter">
      <div class="wali-chips">${tabAkun}</div>
      <span class="wali-filter-label">Arah Transaksi</span>
      <div class="wali-chips">${chipArah}</div>
      <span class="wali-filter-label">Rentang Tanggal</span>
      <div class="wali-tanggal">
        <input type="date" id="m-dari" value="${esc(WALI_STATE.dari)}">
        <span class="muted">s/d</span>
        <input type="date" id="m-sampai" value="${esc(WALI_STATE.sampai)}">
        <button class="btn btn-sm" id="m-terapkan">Terapkan</button>
        ${(WALI_STATE.dari || WALI_STATE.sampai) ? '<button class="btn btn-sm" id="m-reset">Reset</button>' : ''}
      </div>
    </div>

    <div class="wali-total">
      <div><span>Saldo Awal</span><strong>${fmt(d.saldo_awal || 0)}</strong></div>
      <div><span>Masuk</span><strong class="hijau">${fmt(d.total_masuk || 0)}</strong></div>
      <div><span>Keluar</span><strong class="merah">${fmt(d.total_keluar || 0)}</strong></div>
      <div><span>Saldo Akhir</span><strong>${fmt(d.saldo_akhir || 0)}</strong></div>
    </div>

    <div class="card">
      <div class="card-head"><div><h3>${akun.ico} Mutasi ${esc(akun.nama)}</h3>
        <span class="muted">${d.jumlah || 0} transaksi ditampilkan</span></div></div>
      <div class="card-pad"><div class="wali-rows">${rows}</div></div>
    </div>
  `;
  $$('[data-akun]', c).forEach(b => b.onclick = () => { WALI_STATE.akun = b.dataset.akun; waliMutasi(); });
  $$('[data-arah]', c).forEach(b => b.onclick = () => { WALI_STATE.arah = b.dataset.arah || 'semua'; waliMutasi(); });
  const terapkan = () => {
    WALI_STATE.dari = $('#m-dari').value;
    WALI_STATE.sampai = $('#m-sampai').value;
    waliMutasi();
  };
  $('#m-terapkan').onclick = terapkan;
  if ($('#m-reset')) $('#m-reset').onclick = () => { WALI_STATE.dari = ''; WALI_STATE.sampai = ''; waliMutasi(); };
}

/* ---------------- Akun wali ---------------- */
/** kartu ganti kata sandi — dipakai di Beranda (dashboard) & halaman Akun */
function waliKartuSandi() {
  return `
    <div class="card">
      <div class="card-head"><h3>🔑 Ganti Kata Sandi</h3></div>
      <div class="card-pad">
        <div class="form-grid">
          <div class="field full"><label>Kata Sandi Lama</label>
            <input type="password" id="ak-lama" autocomplete="current-password" placeholder="••••••••"></div>
          <div class="field full"><label>Kata Sandi Baru (min. 4 karakter)</label>
            <input type="password" id="ak-baru" autocomplete="new-password" placeholder="••••••••"></div>
          <div class="field full"><button class="btn btn-primary btn-block" id="ak-save">💾 Simpan Kata Sandi</button></div>
        </div>
      </div>
    </div>`;
}

function waliPasangSandi() {
  const b = $('#ak-save');
  if (!b) return;
  b.onclick = async () => {
    const lama = $('#ak-lama').value, baru = $('#ak-baru').value;
    if (lama.length < 1) return toast('Isi kata sandi lama', 'error');
    if (baru.length < 4) return toast('Kata sandi baru minimal 4 karakter', 'error');
    try {
      const r = await API.post('/api/auth?act=ganti-sandi', { sandi_lama: lama, sandi_baru: baru });
      toast(r.pesan); $('#ak-lama').value = ''; $('#ak-baru').value = '';
    } catch (e) { toast(e.message, 'error'); }
  };
}

function waliAkun() {
  waliNavAktif('akun');
  const s = (WALI_RINGKAS && WALI_RINGKAS.santri) || null;
  const c = $('#waliContent');
  c.innerHTML = `
    <div class="card"><div class="card-pad wali-profil">
      <div class="wali-avatar">${esc((SESI.nama || 'W').trim().slice(0, 1).toUpperCase())}</div>
      <strong>${esc(SESI.nama || '')}</strong>
      <span class="muted">@${esc(SESI.username || '')}</span>
      ${s ? `<span class="wali-profil-santri">${esc(s.nama)} · ${esc(s.kelas || '')}</span>` : ''}
    </div></div>

    <div class="card" id="pwaInstallCard" hidden>
      <div class="card-head"><h3>📲 Instal Aplikasi</h3></div>
      <div class="card-pad">
        <p class="muted" style="font-size:12.5px;margin:0 0 10px">Pasang aplikasi di layar utama HP — buka lebih cepat seperti aplikasi biasa, tanpa buka browser.</p>
        <button class="btn btn-primary btn-block" id="pwaInstallBtn">📲 Instal ke HP</button>
        <p class="muted" id="pwaInstallPanduan" hidden style="font-size:12.5px;margin:0;line-height:1.65"></p>
        <p class="muted" style="font-size:12px;margin:10px 0 0;line-height:1.65;border-top:1px dashed var(--border);padding-top:8px">
          <strong style="color:var(--text)">⚠️ Bila terjadi error:</strong><br>
          1. Klik titik 3 di pojok kanan atas → <strong>Hapus data penjelajah</strong>, lalu klik link kembali untuk masuk.<br>
          2. Jika sudah terinstal di HP lalu error, <strong>hapus instalasi</strong> lalu instal ulang.
        </p>
      </div>
    </div>

    ${waliKartuSandi()}

    <div class="card card-pad wali-keluar">
      <strong>🚪 Keluar dari Akun</strong>
      <p class="muted" style="font-size:12.5px;margin:6px 0 12px">Anda akan keluar dari portal wali di perangkat ini.</p>
      <button class="btn btn-danger btn-block" id="ak-keluar">Keluar</button>
    </div>
  `;
  waliPasangSandi();
  pwaPasangTombol();
  $('#ak-keluar').onclick = () => logout();
}

const WALI_ROUTES = {
  'wali': waliBeranda,
  'wali/tagihan': waliTagihan,
  'wali/mutasi': waliMutasi,
  'wali/riwayat': waliRiwayatHalaman,
  'wali/kepulangan': waliKepulangan,
  'wali/akun': waliAkun
};

function waliNavigate(hash) {
  if (window.__waPoll) { clearInterval(window.__waPoll); window.__waPoll = null; }
  const key = WALI_ROUTES[hash] ? hash : 'wali';
  waliNavAktif(key === 'wali/akun' ? 'akun' : (key.split('/')[1] || 'beranda'));
  WALI_ROUTES[key]();
  window.scrollTo(0, 0);
}

/* =========================================================
   PEMBARUAN KODE — peringatan setelah git pull / upload file ke hosting
   Server menghitung sidik jari md5 isi file kode (GET p=versi, tanpa login).
   Halaman membandingkannya tiap 60 detik & saat tab kembali aktif; bila berbeda,
   banner "Pembaruan tersedia" muncul di atas konten. Selama banner terlihat,
   halaman juga MEMUAT ULANG OTOMATIS tiap 30 detik — tapi hanya bila AMAN:
   tidak ada modal terbuka, fokus tidak di kolom isian, dan tidak ada ketikan
   60 detik terakhir, sehingga pengisian form tidak pernah hilang. Tombol
   "⟳ Perbarui Sekarang" tetap bisa diklik kapan saja; tombol "✕ Nanti"
   mematikan muat ulang otomatis. Reload memakai ?_v=… supaya index.html diambil
   dari server, lalu aset js/css diverifikasi ulang (.htaccess: no-cache).
   ========================================================= */
let VERSI_KODE = '';          /* sidik jari yang dimuat halaman ini */
let UPDATE_TAMPIL = false;    /* banner sudah pernah ditampilkan */
let UPDATE_DITOLAK = false;   /* "Nanti" ditekan → muat ulang otomatis dimatikan */
let WAKTU_UPDATE = 0;         /* kapan banner muncul (ms) — beri pengguna waktu membaca */
let TERAKHIR_UBAH = 0;        /* ketikan user terakhir (ms) */
window.__updAuto = null;      /* id interval muat ulang otomatis */

async function cekVersiKode() {
  let v = '';
  try { v = String((((await API.get('/api/versi')) || {}).v) || ''); } catch (e) { return; }
  if (!v) return;
  /* respons pertama = penanda versi yang sedang berjalan; sesudahnya dibandingkan */
  if (!VERSI_KODE) { VERSI_KODE = v; return; }
  if (v === VERSI_KODE || UPDATE_TAMPIL) return;
  UPDATE_TAMPIL = true;
  WAKTU_UPDATE = Date.now();
  const b = $('#updateBanner');
  if (b) { b.hidden = false; teksUpdate(false); }
  mulaiAutoUpdate();
}

/* boleh muat ulang otomatis? — tidak ada form modal, tidak fokus di kolom isian,
   dan tidak ada ketikan 60 detik terakhir */
function updateAman() {
  const mb = $('#modalBackdrop');
  if (mb && !mb.hidden) return false;
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return false;
  if (Date.now() - TERAKHIR_UBAH < 60000) return false;
  return true;
}

/* teks banner — "menunggu selesai" vs "siap dimuat ulang otomatis" */
function teksUpdate(menunggu) {
  const s = $('#updateBannerTeks');
  if (!s) return;
  s.innerHTML = menunggu
    ? '🔄 <strong>Pembaruan tersedia.</strong> Menunggu Anda selesai — halaman dimuat ulang otomatis bila aman (dicek tiap 30 detik).'
    : '🔄 <strong>Pembaruan tersedia.</strong> Aplikasi di server sudah diperbarui — halaman akan dimuat ulang otomatis, atau klik tombol sekarang.';
}

function perbaruiHalaman() {
  hentikanAutoUpdate();
  const u = new URL(location.href);
  u.searchParams.set('_v', VERSI_KODE || String(Date.now()));
  location.replace(u.pathname + u.search + u.hash);
}

function autoUpdateCek() {
  if (!UPDATE_TAMPIL || UPDATE_DITOLAK) return;
  if (Date.now() - WAKTU_UPDATE < 30000) return;            /* beri waktu membaca banner */
  const b = $('#updateBanner');
  if (!b || b.hidden) return;                               /* hanya saat banner terlihat */
  const aman = updateAman();
  teksUpdate(!aman);
  if (aman) perbaruiHalaman();
}
function mulaiAutoUpdate() { if (!window.__updAuto) window.__updAuto = setInterval(autoUpdateCek, 30000); }
function hentikanAutoUpdate() { if (window.__updAuto) { clearInterval(window.__updAuto); window.__updAuto = null; } }

/* catat ketikan user supaya muat ulang otomatis tidak memotong pengisian form */
const tandaiUbah = (e) => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) TERAKHIR_UBAH = Date.now();
};
document.addEventListener('input', tandaiUbah, true);
document.addEventListener('change', tandaiUbah, true);

/* index.html versi lama mungkin belum memuat banner — jangan sampai error di sini
   menghentikan sisa berkas (termasuk INIT) */
const btnUpdate = $('#updateBannerBtn');
if (btnUpdate) btnUpdate.onclick = () => {
  btnUpdate.disabled = true; btnUpdate.textContent = 'Memuat ulang…';
  perbaruiHalaman();
};
const btnUpdateX = $('#updateBannerX');
if (btnUpdateX) btnUpdateX.onclick = () => {
  UPDATE_DITOLAK = true;
  hentikanAutoUpdate();
  $('#updateBanner').hidden = true;
};

/* buang penanda ?_v=… hasil tombol Perbarui supaya URL tetap rapi
   (param lain pada URL halaman ikut dipertahankan) */
const qVersi = new URLSearchParams(location.search);
if (qVersi.has('_v')) {
  qVersi.delete('_v');
  const sVersi = qVersi.toString();
  try { history.replaceState(null, '', location.pathname + (sVersi ? '?' + sVersi : '') + location.hash); } catch (e) {}
}

cekVersiKode();                                  /* tandai versi sedini mungkin */
setInterval(cekVersiKode, 60000);                /* deteksi pembaruan tiap menit */

/* jam server di chip — berdetik tiap detik (jamServer() = jam perangkat + offset
   dari p=tahun&waktu, jadi tetap benar walau jam HP/PC beda zona) */
setInterval(gambarChipTanggal, 1000);
/* segarkan tanggal acuan tiap menit agar tanggal ikut berganti walau tab
   dibiarkan terbuka lewat tengah malam, dan offset jam server selalu segar */
const segarkanAcuan = () => { if (SESI) muatTahun(); };
setInterval(segarkanAcuan, 60000);
/* tab kembali aktif → cek versi + tanggal acuan, dan bila banner sudah ada
   langsung cek kelayakan auto-reload */
const aktifkanTab = () => { cekVersiKode(); segarkanAcuan(); if (UPDATE_TAMPIL) autoUpdateCek(); };
window.addEventListener('focus', aktifkanTab);
document.addEventListener('visibilitychange', () => { if (!document.hidden) aktifkanTab(); });

/* =========================================================
   PWA — service worker + tombol "Instal ke HP"
   ========================================================= */
let PWA_DEFERRED = null;   /* event beforeinstallprompt yang ditahan */
let PWA_INSTALLED = false; /* sudah standalone / sudah dipasang */

function pwaSudahInstal() {
  return PWA_INSTALLED
    || window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function pwaPasangTombol() {
  const kartu = $('#pwaInstallCard');
  if (!kartu) return;
  /* sembunyikan bila sudah terpasang (standalone / iOS home-screen) */
  if (pwaSudahInstal()) { kartu.hidden = true; return; }
  kartu.hidden = false;
  const btn = $('#pwaInstallBtn');
  const panduan = $('#pwaInstallPanduan');
  if (PWA_DEFERRED && btn) {
    /* prompt Chrome tersedia → tombol instalan aktif */
    if (panduan) panduan.hidden = true;
    btn.hidden = false;
    btn.textContent = '📲 Instal ke HP';
    btn.disabled = false;
    btn.onclick = async () => {
      const evt = PWA_DEFERRED;
      PWA_DEFERRED = null;
      try { await evt.prompt(); const res = await evt.userChoice; if (res && res.outcome === 'accepted') PWA_INSTALLED = true; } catch (e) {}
      pwaPasangTombol();
    };
  } else {
    /* prompt tak tersedia (iOS Safari / Chrome pernah menolak / kelayakan belum
       terpenuhi): sembunyikan tombol, tampilkan langkah manual sesuai perangkat */
    if (btn) { btn.hidden = true; btn.onclick = null; btn.disabled = false; }
    if (panduan) {
      const ua = navigator.userAgent || '';
      const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const Android = /Android/i.test(ua);
      panduan.hidden = false;
      panduan.innerHTML = iOS
        ? '📱 <strong>iPhone / iPad (Safari):</strong> ketuk tombol <strong>Bagikan</strong> (kotak dengan panah ↑) di bilah bawah → pilih <strong>Tambahkan ke Layar Utama</strong> → <strong>Tambahkan</strong>.'
        : Android
          ? '📱 <strong>Chrome Android:</strong> ketuk menu <strong>⋮</strong> di pojok kanan atas → pilih <strong>Install app</strong> (atau <strong>Tambahkan ke layar utama</strong>). Bila belum muncul, tutup lalu buka situs ini sekali lagi agar Chrome sempat memeriksa kelayakan.'
          : '💻 Buka menu <strong>⋮</strong> browser → <strong>Install app</strong>, atau klik ikon <strong>⬇</strong> di bilah alamat.';
    }
  }
}

/* Event beforeinstallprompt & appinstalled sudah dijepit inline di index.html
   sejak dokumen dibaca (app.js bisa terlambat karena fetch p=versi) — di sini
   tinggal menyerapnya + menyegarkan tombol. */
function pwaSinkronPwa() {
  if (window.__pwaPrompt && PWA_DEFERRED !== window.__pwaPrompt) PWA_DEFERRED = window.__pwaPrompt;
  const sebelum = PWA_INSTALLED;
  if (window.__pwaInstalled) PWA_INSTALLED = true;
  if (PWA_INSTALLED && !sebelum) toast('Aplikasi berhasil dipasang di HP');
  pwaPasangTombol();
}
window.__pwaSinkronPwa = pwaSinkronPwa;
pwaSinkronPwa();

/* =========================================================
   INIT
   ========================================================= */
(async function init() {
  const ok = await muatSesi();
  if (!ok) return;              // layar login sudah tampil
  await masukAplikasi();
})();
