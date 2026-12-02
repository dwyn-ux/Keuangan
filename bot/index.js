/**
 * Bot WhatsApp Web utk aplikasi Keuangan Pondok Pesantren.
 *
 * Cara pakai (komputer lokal / VPS):
 *   1. npm install          (di folder bot/)
 *   2. API_URL=https://domainanda/api.php node index.js
 *      atau buat bot/config.json berisi { "api_url": "https://domainanda/api.php" }
 *   3. QR muncul di menu Pengaturan aplikasi (panel Login WhatsApp) — scan dari
 *      HP: WhatsApp -> Perangkat tertaut -> Tautkan perangkat; ATAU isi nomor
 *      telepon di panel -> "Minta Kode Pairing" -> masukkan kode 8 karakter di
 *      HP: WhatsApp -> Perangkat tertaut -> Tautkan dengan nomor telepon.
 *
 * Shared hosting (Node.js tersedia, mis. cPanel "Setup Node.js App"):
 *   - upload folder bot/ ke hosting, jalankan `npm install` lewat terminal hosting
 *   - set environment API_URL & PORT (PORT = port yang diberi host) supaya proses
 *     dianggap aplikasi web hidup; server status merespons GET / dgn JSON status
 *   - opsional: set WA_KEY (atau status_key di config.json) — bila diisi, server
 *     status hanya menerima request dengan header X-WA-Key yang sama (panel
 *     Pengaturan aplikasi mengirimnya lewat server aplikasi)
 *   - kredensial WhatsApp ada di bot/sesi/ — jangan dibagikan; logout otomatis
 *     menghapus folder ini lalu proses memulai ulang (QR baru)
 *
 * Tugas bot:
 *   - mengirim QR / status login ke aplikasi  -> POST api.php?p=wa
 *   - mengirim kwitansi/surat tagihan dari antrean kirim -> GET/POST api.php?p=kwitansi
 */
const makeWASocket = require('@whiskeysockets/baileys').default;
const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion, WAMessageStatus } = require('@whiskeysockets/baileys');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const KONFIG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')); }
  catch (e) { return {}; }
})();
const API = String(process.env.API_URL || KONFIG.api_url || '').replace(/\/+$/, '');
const SEKSI = path.join(__dirname, 'sesi');

if (!API) {
  console.error('API belum diatur. Jalankan:  API_URL=https://domain.com/api.php node index.js');
  console.error('atau buat file bot/config.json berisi { "api_url": "https://domain.com/api.php" }');
  process.exit(1);
}

async function api(qs, body) {
  const url = API + '?' + new URLSearchParams(qs);
  const opt = body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : {};
  const r = await fetch(url, opt);
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (e) { throw new Error('Respons API tidak valid: ' + t.slice(0, 160)); }
  if (!r.ok) throw new Error(j.pesan || j.error || ('HTTP ' + r.status));
  return j;
}

function normHp(hp) {
  let n = String(hp || '').replace(/\D/g, '');
  if (n.startsWith('0')) n = '62' + n.slice(1);
  else if (n.startsWith('8')) n = '62' + n;
  return n;
}

let token = '';
let jalanAntre = false;
let loginNo = '';
/* Socket AKTIF dipakai antrean kirim — sengaja lepas dari closure setInterval.
   Dulu mulaiAntre(sock) mengunci socket pertama (flag jalanAntre menolak panggilan
   berikutnya), sehingga setelah reconnect antrean masih mengirim lewat socket lama
   yang sudah mati -> "Connection Closed" padahal panel aplikasi menampilkan tersambung
   (socket baru). kini: start() selalu menulis sockAktif, interval membaca terbaru. */
let sockAktif = null;
let sambung = false;      // true saat connection === 'open'
let jalanPollKode = false;
let timerMulai = null;    // jadwal start() ulang — dicegah menumpuk bila 'close' berulang

/* ---------- penyimpan pesan terkirim utk RETRY WhatsApp ----------
   Bila penerima gagal mendekripsi pesan, WhatsApp meminta kami kirim ulang
   (retry receipt) dan Baileys memanggil getMessage(key) utk mengambil isi pesan
   aslinya. Tanpa penyimpanan ini retry gagal -> penerima terjebak
   "Menunggu pesan ini. Tindakan ini mungkin membutuhkan waktu beberapa saat."
   selamanya (penyebab resmi sesuai FAQ Baileys). Disimpan di memori & dibatasi
   supaya hemat; id baris antre_wa ikut dicatat utk deteksi pengiriman gagal. */
const pesanTerkirim = new Map();   // id pesan WA -> isi pesan (WAMessage.message)
const antrePesan   = new Map();    // id pesan WA -> id baris antre_wa
const MAKS_PESAN   = 2000;
function simpanPesanTerkirim(key, isi, itemId) {
  if (!key || !key.id || !isi) return;
  pesanTerkirim.set(key.id, isi);
  while (pesanTerkirim.size > MAKS_PESAN) pesanTerkirim.delete(pesanTerkirim.keys().next().value);
  if (itemId) {
    antrePesan.set(key.id, itemId);
    while (antrePesan.size > MAKS_PESAN) antrePesan.delete(antrePesan.keys().next().value);
  }
}

/* key utk server status (X-WA-Key) — kosong = server status terbuka */
const KEY = String(process.env.WA_KEY || process.env.STATUS_KEY || KONFIG.wa_key || KONFIG.status_key || '');

/* ---------- server status (wajib di shared hosting: host butuh proses listen port) ---------- */
function jalankanStatusServer() {
  const port = Number(process.env.PORT || KONFIG.status_port || 0);
  if (!port) return;
  const srv = http.createServer((req, res) => {
    const kirim = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj, null, 2));
    };
    if (KEY) {
      const hk = String(req.headers['x-wa-key'] || '');
      const sama = hk.length === KEY.length && crypto.timingSafeEqual(Buffer.from(hk), Buffer.from(KEY));
      if (!sama) { console.log('[status] akses ditolak — X-WA-Key salah'); return kirim(401, { error: 'key tidak valid' }); }
    }
    return kirim(200, {
      ok: true,
      login: !!loginNo,
      no: loginNo || null,
      antre: jalanAntre,
      api: API,
      waktu: new Date().toISOString(),
    });
  });
  srv.on('error', (e) => console.error('[status] server status tidak bisa berjalan: ' + e.message));
  srv.listen(port, () => console.log('[status] server status berjalan di port ' + port + (KEY ? ' (dikunci X-WA-Key)' : ' (tanpa key)')));
}

/* ---------- kirim kwitansi dari antrean (poll tiap 5 detik) ---------- */
/* Koneksi sedang mati saat ini — jangan tarik antrean (item jadi 'proses' lalu
   gagal terus). Cek sambung + socket masih punya user. */
function siapKirim() {
  return !!(sambung && sockAktif && sockAktif.user);
}
/* Error koneksi sementara (bukan penolakan permanen) -> layak dicoba ulang */
function koneksiSementara(e) {
  const m = String((e && e.message) || e || '');
  /* sengaja TIDAK mencakup penolakan permanen: not-authorized, forbidden, blocked,
     bad-mac (sesi rusak) — itu tetap 'gagal' langsung */
  return /connection (closed|lost|terminated)|socket|timeout|timed out|econn|epipe|not opened|stream end|websocket|closed|rate[- ]?overlimit|too many|too often/i.test(m);
}
function mulaiAntre() {
  if (jalanAntre) return;
  jalanAntre = true;
  setInterval(async () => {
    if (!siapKirim()) return;
    if (!token) {                                              // token belum ada / ditolak server — ambil ulang
      try { token = (await api({ p: 'kwitansi', limit: '1' })).token || ''; }
      catch (e) { return; }
      if (!token) return;
    }
    let r;
    try { r = await api({ p: 'kwitansi', act: 'antre', token }); }
    catch (e) {
      if (/token/i.test(String(e.message || ''))) { token = ''; }   // token tidak valid — reset, putaran berikut ambil baru
      return;                                                        // server sibuk/matikan — coba lagi nanti
    }
    for (const it of (r.list || [])) {
      /* koneksi putus di tengah antrean -> kembalikan SEMUA sisa item ke antre
         (bukan ditandai gagal); kalau bot tiba-tiba mati, server tetap memulihkan
         baris 'proses' setelah 2 menit) */
      if (!siapKirim()) {
        try { await api({ p: 'kwitansi' }, { act: 'ulang', token, id: it.id, pesan: 'Koneksi WhatsApp terputus — diantre ulang' }); }
        catch (e2) {}
        continue;
      }
      try {
        const jid = normHp(it.no_hp) + '@s.whatsapp.net';
        let pesan = { text: String(it.pesan || '') };
        if (it.gambar_url) {
          const imgUrl = new URL(it.gambar_url, API).href;
          const g = await fetch(imgUrl);
          if (g.ok) {
            const buf = Buffer.from(await g.arrayBuffer());
            if (buf.length > 100) pesan = { image: buf, caption: String(it.pesan || '') };
          }
        }
        const res = await sockAktif.sendMessage(jid, pesan);
        /* simpan isi pesan SEBELUM menandai selesai — dipakai getMessage() saat
           WhatsApp minta retry; id baris antre dicatat utk deteksi gagal ack */
        simpanPesanTerkirim(res && res.key, res && res.message, it.id);
        await api({ p: 'kwitansi' }, { act: 'selesai', token, id: it.id });
        console.log('[kirim] ' + it.no_hp + ' (' + (it.tipe || 'kwitansi') + ' ' + (it.ref || it.no_bkm || '-') + ')');
      } catch (e) {
        const coba = Number(it.percobaan) || 0;
        /* koneksi putus di tengah kirim & masih ada jatah percobaan -> kembalikan
           ke antre; selain itu (nomor salah, diblokir, dsb) tetap gagal */
        if (koneksiSementara(e) && coba < 5) {
          try { await api({ p: 'kwitansi' }, { act: 'ulang', token, id: it.id, pesan: (String(e.message || e).slice(0, 120) + ' — diantre ulang (percobaan ' + (coba + 1) + '/5)') }); }
          catch (e2) {}
          console.error('[tunda] ' + it.no_hp + ': ' + e.message + ' — diantre ulang');
        } else {
          try { await api({ p: 'kwitansi' }, { act: 'gagal', token, id: it.id, pesan: String(e.message || e).slice(0, 200) }); }
          catch (e2) {}
          console.error('[gagal] ' + it.no_hp + ': ' + e.message);
        }
      }
    }
  }, 5000);
}

/* ---------- pairing code: aplikasi minta nomor -> bot minta kode resmi ke WhatsApp ---------- */
let lastMintakode = 0;
let tungguUlang = 0;
function mulaiPollKode() {
  if (jalanPollKode) return;                  // jangan tumpuk interval tiap reconnect
  jalanPollKode = true;
  setInterval(async () => {
    const sock = sockAktif;
    if (!sock) return;
    if (sock.user) return;                    // sudah login — tak perlu kode
    if (Date.now() < tungguUlang) return;     // jeda anti-spam setelah gagal
    let st;
    try { st = await api({ p: 'wa' }); }
    catch (e) { return; }
    const mk = Number(st.mintakode || 0);
    if (mk > 0 && mk !== lastMintakode && st.no) {
      try {
        console.log('[pair] minta kode pairing untuk ' + st.no + ' …');
        const kode = await sock.requestPairingCode(String(st.no));
        lastMintakode = mk;
        await api({ p: 'wa' }, { act: 'kodepair', kode });
        console.log('[pair] kode pairing: ' + kode + ' (masukkan di HP: WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon)');
      } catch (e) {
        console.error('[pair] gagal: ' + e.message);
        tungguUlang = Date.now() + 15000;                   // coba lagi 15 detik kemudian
      }
    }
  }, 2500);
}

/* ---------- koneksi WhatsApp ---------- */
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(SEKSI);
  /* Versi WhatsApp Web harus terbaru - server WA menolak klien lama dgn 405
     (client_too_old). fetchLatestWaWebVersion membaca client_revision dari
     web.whatsapp.com (selalu terbaru); fetchLatestBaileysVersion hanya se-tua
     commit repo Baileys. Keduanya tak pernah throw - cek isLatest. */
  let version;
  try {
    const r = await fetchLatestWaWebVersion();
    if (r && r.isLatest && r.version) version = r.version;
  } catch (e) {}
  if (!version) {
    try {
      const r = await fetchLatestBaileysVersion();
      if (r && r.isLatest && r.version) version = r.version;
    } catch (e) {}
  }
  if (!version) version = [2, 3000, 1056616254];   /* fallback: versi terukur 2026-12 */
  console.log('[versi] WhatsApp Web ' + version.join('.'));

  const sock = makeWASocket({
    auth: state,
    version,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    browser: ['Keuangan Pondok', 'Chrome', '1.0.0'],
    /* WA meminta ulang isi pesan bila penerima gagal mendekrpsi — tanpa ini
       pesan permanen "Menunggu pesan ini…" di penerima (dokumentasi Baileys) */
    getMessage: async (key) => (key && key.id ? (pesanTerkirim.get(key.id) || undefined) : undefined)
  });

  /* socket terbaru yang dipakai antrean kirim & poll kode pairing */
  sockAktif = sock;
  sambung = false;

  sock.ev.on('creds.update', saveCreds);
  mulaiPollKode();

  /* status pengiriman dari WhatsApp: pesan berstatus ERROR tidak sampai ke
     penerima (sendMessage tetap sukses) — tandai baris antrean 'gagal' supaya
     muncul di Riwayat Kirim & bisa dikirim ulang, bukan diam-diam 'terkirim'.
     Jeda 1,2 dtk supaya baris sudah sempat jadi 'terkirim' lebih dulu. */
  sock.ev.on('messages.update', (updates) => {
    if (sock !== sockAktif) return;
    for (const u of (updates || [])) {
      const k = u && u.key;
      const st = u && u.update ? u.update.status : undefined;
      if (!k || !k.fromMe || !k.id || st === undefined || st === null) continue;
      if (st >= WAMessageStatus.DELIVERY_ACK) { antrePesan.delete(k.id); continue; }
      if (st !== WAMessageStatus.ERROR) continue;
      const itemId = antrePesan.get(k.id);
      antrePesan.delete(k.id);
      if (!itemId || !token) continue;
      console.error('[gagal-ack] WhatsApp menandai pesan gagal — antrean ' + itemId);
      setTimeout(() => {
        api({ p: 'kwitansi' }, { act: 'gagal', token, id: itemId, pesan: 'WhatsApp menandai pengiriman gagal — kirim ulang dari Riwayat Kirim' })
          .catch(() => {});
      }, 1200);
    }
  });

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, qr } = u;
    /* event dari socket LAMA (sudah diganti start() ulang) — abaikan supaya
       status/login tidak ditimpa oleh socket yang sudah mati */
    if (sock !== sockAktif) return;

    if (qr) {
      console.log('[qr] QR baru diterima — dikirim ke aplikasi (buka menu Pengaturan)');
      try { await api({ p: 'wa' }, { act: 'qr', qr }); }
      catch (e) { console.error('[qr] gagal kirim ke aplikasi: ' + e.message); }
    }

    if (connection === 'open') {
      const no = (sock.user && sock.user.id) || '';
      loginNo = no;
      sambung = true;
      console.log('[open] Tersambung sebagai ' + (sock.user && sock.user.name ? sock.user.name : no));
      try { await api({ p: 'wa' }, { act: 'status', status: 'login', no }); } catch (e) {}
      if (!token) {
        try { token = (await api({ p: 'kwitansi', limit: '1' })).token || ''; } catch (e) {}
      }
      mulaiAntre();
    }

    if (connection === 'close') {
      const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
        ? lastDisconnect.error.output.statusCode : 0;
      const keluar = code === DisconnectReason.loggedOut;
      loginNo = '';
      sambung = false;
      console.log('[close] Terputus (' + code + ')' + (keluar ? ' — sudah keluar' : ' — menyambung ulang…'));
      try { await api({ p: 'wa' }, keluar ? { act: 'logout' } : { act: 'status', status: 'terputus' }); } catch (e) {}
      if (!keluar) {
        /* satu jadwal start() ulang — 'close' bisa berulang, jangan menumpuk */
        if (timerMulai) clearTimeout(timerMulai);
        timerMulai = setTimeout(() => { timerMulai = null; start().catch(e => console.error(e)); }, 3000);
      }
      else {
        /* logout: hapus kredensial lalu mulai ulang — QR baru muncul tanpa perlu
           restart manual (penting di shared hosting yang tak punya akses terminal) */
        console.log('Sesi keluar — menghapus bot/sesi lalu memulai ulang untuk QR baru…');
        try { fs.rmSync(SEKSI, { recursive: true, force: true }); } catch (e) {}
        if (timerMulai) clearTimeout(timerMulai);
        timerMulai = setTimeout(() => { timerMulai = null; start().catch(e => console.error(e)); }, 1500);
      }
    }
  });
}

jalankanStatusServer();
start().catch((e) => { console.error(e); process.exit(1); });
