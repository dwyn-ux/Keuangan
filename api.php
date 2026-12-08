<?php
/**
 * Aplikasi Keuangan Pondok Pesantren — API
 * Satu titik akhir: api.php?p=<resource>[&id=..][&act=..][&sub=..]
 * Metode: GET / POST / PUT / DELETE  (body JSON)
 */
require __DIR__ . '/db.php';
require __DIR__ . '/pdf.php';
require __DIR__ . '/gdrive.php';

header('Content-Type: application/json; charset=utf-8');

function out($data, int $code = 200): void {
    header('Cache-Control: no-store');
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fail(string $msg, int $code = 400): void { out(['error' => $msg], $code); }

/** URL gambar profil ber-versi mtime — file berganti → URL berubah → browser tak menyajikan salinan lama dari cache
    (Apache menyajikan gambar statis dgn Last-Modified tanpa Cache-Control, jadi browser boleh memakai
    salinan lama berhari-hari walau file di server sudah diganti) */
function gambar_v(string $p): string {
    if ($p === '') { return ''; }
    $f = __DIR__ . '/' . ltrim($p, '/');
    $v = is_file($f) ? (int)@filemtime($f) : 0;
    return $v > 0 ? $p . '?v=' . $v : $p;
}
/** id laporan cetak-semua → field latar pemisah KHUSUS laporan itu (berbeda tiap laporan).
    cover_pemisah tanpa akhiran = cadangan bila laporan tidak punya latar sendiri */
function pemisah_lap(): array {
    return ['keuangan', 'saldo', 'hutang', 'jpondok', 'jkhusus', 'rekap', 'besar', 'jmasuk', 'kmasuk', 'jkeluar', 'kkeluar', 'slip'];
}
/** seluruh field gambar cover cetak-semua (global + per-laporan) */
function cover_lap(): array {
    $f = ['cover_depan', 'cover_samping', 'cover_belakang', 'cover_pemisah'];
    foreach (pemisah_lap() as $id) { $f[] = 'cover_pemisah_' . $id; }
    return $f;
}
/** salinan pengaturan dgn gambar profil ber-versi utk respons API — nilai di db tetap polos */
function pengaturan_versi(array $p): array {
    foreach (array_merge(['logo', 'ttd_mudir', 'ttd_bendahara', 'cap'], cover_lap()) as $g) {
        if (!empty($p[$g]) && is_string($p[$g])) { $p[$g] = gambar_v($p[$g]); }
    }
    return $p;
}

/** Sidik jari versi kode: gabungan md5 isi file inti (bukan data).
    git pull / upload file baru ke hosting → isi file berubah → sidik jari berubah →
    halaman yang sedang terbuka tahu ada pembaruan dan menampilkan tombol "Perbarui".
    Dipakai oleh GET p=versi (tanpa login), dipanggil aplikasi tiap 60 detik. */
function versi_kode(): string {
    static $v = null;
    if ($v !== null) { return $v; }
    /* file yang membentuk tampilan & API — daftarkan juga bila menambah file kode baru
       (folder data/ TIDAK ikut: mengubah data lewat aplikasi bukan "pembaruan kode") */
    $berkas = ['index.html', 'api.php', 'db.php', 'pdf.php', 'slip.html', 'gdrive.php',
               'manifest.json', 'sw.js',
               'assets/style.css', 'assets/app.js', 'assets/charts.js', 'assets/qrcode.min.js'];
    $h = '';
    foreach ($berkas as $f) {
        $p = __DIR__ . '/' . $f;
        $h .= $f . '=' . (is_file($p) ? (string)@md5_file($p) : '-') . '|';
    }
    $v = substr(md5($h), 0, 16);
    return $v;
}

/* ---------- Helper import Excel ---------- */
function norm_header(string $h): string {
    $h = lower(trim($h));
    $h = str_replace(['.', ',', ':', '/', '\\', '(', ')', '#'], ' ', $h);
    $h = preg_replace('/\s+/', ' ', $h);
    return trim((string)$h);
}

function angka_import($v): ?float {
    if ($v === null) { return null; }
    if (is_int($v) || is_float($v)) { return (float)$v; }
    $s = str_ireplace(['rp', 'idr'], '', (string)$v);
    $s = preg_replace('/\s+/', '', $s);
    if ($s === '') { return null; }
    if (preg_match('/^-?\d{1,3}([.,]\d{3})+$/', $s)) {
        $s = str_replace(['.', ','], '', $s);          // 1.500.000 / 1,500,000
    } elseif (preg_match('/^-?\d+,\d+$/', $s)) {
        $s = str_replace(',', '.', $s);                // desimal koma: 1,5
    } else {
        $s = str_replace(',', '', $s);
    }
    return is_numeric($s) ? (float)$s : null;
}

/** Peta header Excel (sudah dinormalkan) -> field santri */
function import_peta_header(array $db): array {
    $bulan = [
        'jan' => '01', 'januari' => '01', 'feb' => '02', 'februari' => '02', 'mar' => '03', 'maret' => '03',
        'apr' => '04', 'april' => '04', 'mei' => '05', 'jun' => '06', 'juni' => '06', 'jul' => '07', 'juli' => '07',
        'agu' => '08', 'agustus' => '08', 'sep' => '09', 'september' => '09', 'okt' => '10', 'oktober' => '10',
        'nov' => '11', 'november' => '11', 'des' => '12', 'desember' => '12',
    ];
    $peta = [
        'nama' => 'nama', 'nama lengkap' => 'nama', 'nama santri' => 'nama', 'santri' => 'nama',
        'kelas' => 'kelas', 'rombel' => 'kelas',
        'no wa' => 'no_wa', 'nowa' => 'no_wa', 'no wa ' => 'no_wa', 'nomor wa' => 'no_wa', 'nomor whatsapp' => 'no_wa',
        'whatsapp' => 'no_wa', 'wa' => 'no_wa', 'no hp' => 'no_wa', 'no hp ' => 'no_wa', 'telepon' => 'no_wa', 'telp' => 'no_wa',
        'nis' => 'nis', 'nisn' => 'nis',
    ];
    $abaikan = ['no', 'nomor', 'no urut', 'urut', 'no seri', 'total', 'total tagihan', 'jumlah total'];
    foreach ($abaikan as $a) { $peta[$a] = '__abaikan__'; }

    foreach (tagihan_kolom() as $k) {
        $n = norm_header($k['nama']);
        $peta[$n] = $k['key'];
        $peta[norm_header(str_replace(' Wajib', '', $k['nama']))] = $k['key'];
    }
    foreach (kas_khusus_kolom() as $k) {
        $peta[norm_header($k['nama'])] = $k['key'];
    }
    foreach (['spp', 'infaq', 'laundry'] as $pre) {
        foreach ($bulan as $al => $mm) {
            $peta[$pre . ' ' . $al]            = $pre . '_' . $mm;
            $peta[$pre . ' wajib ' . $al]      = $pre . '_' . $mm;
            $peta[$pre . ' bulan ' . $al]      = $pre . '_' . $mm;
            $peta[$pre . ' wajib bulan ' . $al]= $pre . '_' . $mm;
        }
    }
    foreach (($db['kolom_custom'] ?? []) as $c) {
        $peta[norm_header($c['nama'])] = $c['key'];
    }
    return $peta;
}

function jurnal_label_tagihan(array $db, string $key): string {
    if ($key === '') { return ''; }
    foreach (jenis_tagihan_list($db) as $j) {
        if ($j['key'] === $key) { return $j['nama']; }
    }
    return $key;
}

/** Label baris jurnal: prioritas tagihan iuran (tagihan_id) → kolom tagihan santri */
function jurnal_label_full(array $db, array $j): string {
    $tid = (string)($j['tagihan_id'] ?? '');
    if ($tid !== '') {
        $t = find_by_id($db['tagihan'], $tid);
        if ($t) {
            $jn  = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
            $lbl = $jn ? (string)$jn['nama'] : 'Tagihan';
            $p   = explode('-', (string)($t['periode'] ?? ''));
            if (count($p) === 2 && (int)$p[1] >= 1 && (int)$p[1] <= 12) {
                $lbl .= ' ' . bulan_nama()[(int)$p[1] - 1] . ' ' . $p[0];
            }
            return $lbl;
        }
    }
    return jurnal_label_tagihan($db, (string)($j['tagihan_jenis'] ?? ''));
}

/**
 * Hapus tagihan massal satu periode.
 * $kolom (kunci kolom Data Santri) & $santri_ids menyaring cakupan; kosong = semua.
 * Tagihan yang sudah memiliki pembayaran selalu dilewati.
 */
function tagihan_hapus_bulk(array &$db, string $periode, array $kolom = [], array $santri_ids = []): array {
    $kolom      = array_map('strval', $kolom);
    $santri_ids = array_map('strval', $santri_ids);
    $jenisIds = null;
    if ($kolom) {
        $jenisIds = jenis_ids_untuk_kolom($db, $kolom);
        if (!$jenisIds) { return ['dihapus' => 0, 'dilewati_bayar' => 0]; }
    }
    $adaBayar = [];
    foreach ($db['pembayaran'] as $p) { $adaBayar[(string)($p['tagihan_id'] ?? '')] = true; }

    $sisa = []; $dihapus = 0; $lewati = 0;
    foreach ($db['tagihan'] as $t) {
        $cocok = (string)($t['periode'] ?? '') === $periode
            && ($jenisIds === null || in_array((string)$t['jenis_id'], $jenisIds, true))
            && (!$santri_ids || in_array((string)$t['santri_id'], $santri_ids, true));
        if (!$cocok) { $sisa[] = $t; continue; }
        if (isset($adaBayar[(string)$t['id']])) { $lewati++; $sisa[] = $t; continue; }
        $dihapus++;
    }
    $db['tagihan'] = array_values($sisa);
    return ['dihapus' => $dihapus, 'dilewati_bayar' => $lewati];
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$p      = (string)($_GET['p'] ?? '');
$id     = isset($_GET['id']) ? (string)$_GET['id'] : null;
$act    = isset($_GET['act']) ? (string)$_GET['act'] : null;
$sub    = isset($_GET['sub']) ? (string)$_GET['sub'] : null;
$rawBody = (string)file_get_contents('php://input');
$body    = json_decode($rawBody, true);
/* Body gagal terbaca: JSON rusak/terpotong, atau ditolak server (post_max_size / LimitRequestBody
   → php://input kosong padahal Content-Length > 0). Dulu ini diam-diam jadi [] dan PUT balas 200. */
$BODY_GAGAL = ($rawBody !== '' && !is_array($body))
    || ($rawBody === '' && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 0);
if (!is_array($body)) { $body = []; }

/* Tolak permintaan yang body-nya gagal terbaca — dulu diam-diam jadi [] lalu balas 200
   seolah data tersimpan (padahal tidak ada yang berubah). Tidak ada multipart di app ini,
   jadi php://input yang kosong selalu berarti body hilang/terpotong. */
if ($BODY_GAGAL && $method !== 'GET') {
    fail('Data permintaan tidak terbaca (kemungkinan gambar/berkas terlalu besar atau koneksi terputus) — perbesar upload_max_filesize & post_max_size di hosting, atau pakai berkas lebih kecil', 413);
}

$db = db_load();

/** Nomor HP → format internasional utk wa.me (62…) — definisi di luar try agar tersedia utk semua blok */
function wa_format_hp(string $hp): string {
    $n = preg_replace('/[^0-9]/', '', $hp);
    if ($n === '') { return ''; }
    if (strncmp($n, '62', 2) === 0) { return $n; }
    if (strncmp($n, '0', 1) === 0) { return '62' . substr($n, 1); }
    if (strncmp($n, '8', 1) === 0) { return '62' . $n; }
    return $n;
}

/* =========================================================
 * INFO OTOMATIS KE WALI — kas keluar uang saku / tabungan / tagihan lain
 * ========================================================= */
/** Judul pesan per sumber dana (lihat format: "Informasi Transaksi ... Santri") */
function kas_khusus_judul(string $sumber): string {
    $judul = [
        'Uang Saku'        => 'Informasi Transaksi Uang Saku Santri',
        'Tabungan'         => 'Informasi Transaksi Tabungan Santri',
        'Tagihan Lain-lain' => 'Informasi Transaksi Tagihan Lain Santri',
    ];
    return $judul[$sumber] ?? ('Informasi Transaksi ' . $sumber . ' Santri');
}

/* =========================================================
 * SINKRON TAGIHAN "TAGIHAN LAIN" ← SALDO KAS MINUS
 * Tagihan TL hanyalah salinan utang santri (saldo kas Tagihan Lain-lain minus).
 * Dipakai Generate Tagihan & otomatis saat Data Santri / jurnal berubah, supaya
 * nominal tagihan selalu mengikuti saldo terkini (Data Santri 40rb → tagihan 40rb):
 *   saldo minus → tagihan TL belum lunas diselaraskan jd abs(saldo);
 *                 bila belum ada tagihan & $periode diisi → dibuat
 *   saldo ≥ 0   → utang hilang: tagihan TL belum lunas tanpa pembayaran dihapus,
 *                 yang sudah dibayar dipatok = total bayar (lunas, riwayat utuh)
 * ========================================================= */
function tagihan_lain_sinkron(array &$db, string $santriId, string $periode = ''): array {
    $st = ['buat' => 0, 'ubah' => 0, 'hapus' => 0];
    $santriId = trim($santriId);
    if ($santriId === '') { return $st; }
    $raw = find_by_id($db['santri'], $santriId);
    if (!$raw) { return $st; }
    $saldo = saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $santriId, (string)($raw['nama'] ?? ''));
    $utang = $saldo < 0 ? abs($saldo) : 0.0;

    /* indeks tagihan TL milik santri + id jenisnya (key tagihan_lain / nama "Tagihan Lain") */
    $idx = []; $jid = '';
    foreach ($db['tagihan'] as $i => $t) {
        if ((string)($t['santri_id'] ?? '') !== $santriId) { continue; }
        $j = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
        if (!$j) { continue; }
        if ((string)($j['key'] ?? '') !== 'tagihan_lain' && strtolower((string)($j['nama'] ?? '')) !== 'tagihan lain') { continue; }
        $jid = (string)$j['id'];
        $idx[] = $i;
    }

    /* tutup satu tagihan: tanpa pembayaran → dihapus; sudah dibayar sebagian → nominal dipatok = total bayar */
    $tutup = function (array &$db, int $i) use (&$st) {
        $t     = $db['tagihan'][$i];
        $bayar = (float)$t['nominal'] - tagihan_sisa($db, $t);
        if ($bayar <= 0.01) {
            unset($db['tagihan'][$i]);
            $st['hapus']++;
        } elseif ($bayar < (float)$t['nominal'] - 0.01) {
            $db['tagihan'][$i]['nominal'] = $bayar;
            $st['ubah']++;
        }
    };

    if ($utang > 0) {
        if ($jid === '') { $jid = jenis_tagihan_untuk_nama($db, 'Tagihan Lain', 'tagihan_lain'); }
        $belum = [];
        foreach ($idx as $i) { if (tagihan_status($db, $db['tagihan'][$i]) !== 'lunas') { $belum[] = $i; } }
        if ($belum) {
            $utama = $belum[count($belum) - 1];          // tagihan belum lunas terbaru memegang utang
            foreach ($belum as $i) { if ($i !== $utama) { $tutup($db, $i); } }   // ganda lama ditutup
            if (abs((float)$db['tagihan'][$utama]['nominal'] - $utang) >= 0.5) {
                $db['tagihan'][$utama]['nominal'] = $utang;   // Data Santri berubah → nominal tagihan ikut
                $st['ubah']++;
            }
        } elseif ($periode !== '') {
            /* belum pernah ditagih → buat; periode ini sudah pernah (lunas) → jangan dobel */
            $adaPeriode = false;
            foreach ($idx as $i) {
                if ((string)($db['tagihan'][$i]['periode'] ?? '') === $periode) { $adaPeriode = true; break; }
            }
            if (!$adaPeriode) {
                $db['tagihan'][] = [
                    'id'        => uid($db, 'tagihan'),
                    'santri_id' => $santriId,
                    'periode'   => $periode,
                    'jenis_id'  => $jid,
                    'nominal'   => $utang,
                    'dibuat'    => date('c'),
                ];
                $st['buat']++;
            }
        }
    } else {
        /* saldo tak lagi minus → utang hilang, tagihan TL belum lunas ditutup */
        foreach ($idx as $i) {
            if (tagihan_status($db, $db['tagihan'][$i]) !== 'lunas') { $tutup($db, $i); }
        }
    }
    if ($st['hapus']) { $db['tagihan'] = array_values($db['tagihan']); }
    return $st;
}

/** Sinkron tagihan TL bila baris jurnal menyangkut akun/sumber "Tagihan Lain-lain" */
function sinkron_tl_jurnal(array &$db, array $j): array {
    $kosong = ['buat' => 0, 'ubah' => 0, 'hapus' => 0];
    $akun   = (string)($j['akun'] ?? '');
    $sumber = (string)($j['sumber_dana'] ?? '');
    if ($akun !== 'Tagihan Lain-lain' && $sumber !== 'Tagihan Lain-lain') { return $kosong; }
    $sid = trim((string)($j['santri_id'] ?? ''));
    if ($sid === '') {
        $nama = lower(trim((string)($j['nama'] ?? '')));
        if ($nama === '') { return $kosong; }
        foreach ($db['santri'] as $s) {
            if (lower(trim((string)($s['nama'] ?? ''))) === $nama) { $sid = (string)$s['id']; break; }
        }
    }
    if ($sid === '') { return $kosong; }
    return tagihan_lain_sinkron($db, $sid);
}

/** Teks pesan info transaksi utk wali (format: Nama/Tanggal/Waktu/Keterangan/Nominal/Sisa Saldo) */
function wa_pesan_kas(array $db, array $j, float $sisa): string {
    $sumber = (string)($j['sumber_dana'] ?? '');
    $lines   = [kas_khusus_judul($sumber), ''];
    $lines[] = str_pad('Nama', 11) . ': ' . (string)($j['nama'] ?? '-');
    $lines[] = str_pad('Tanggal', 11) . ': ' . tgl_panjang_id((string)($j['tanggal'] ?? ''));
    $ts = (int)strtotime((string)($j['dibuat'] ?? ''));
    $lines[] = str_pad('Waktu', 11) . ': ' . ($ts > 0 ? date('G:i:s', $ts) : date('G:i:s'));
    $ket = trim((string)($j['keterangan'] ?? ''));
    if ($ket === '') { $ket = (string)($j['akun'] ?? ''); }
    $lines[] = str_pad('Keterangan', 11) . ': ' . $ket;
    $lines[] = str_pad('Nominal', 11) . ': ' . rupiah((float)($j['nominal'] ?? 0));
    $lines[] = '';
    $lines[] = str_pad('Sisa Saldo', 11) . ': ' . ($sisa > 0 ? rupiah($sisa) : ($sisa == 0 ? 'Rp -' : rupiah($sisa)));
    $lines[] = '';
    $lines[] = 'Jazakumullahukhoiron';
    $lines[] = 'Pesan ini tidak perlu dibalas';
    return implode("\n", $lines);
}

/** Antrekan info kas keluar ke wali (No WA dari Data Santri) — true bila pesan dibuat.
    Sakelar `pengaturan.wa_keluar_otomatis` (Pengaturan → WA Bridge): mati = lewati semua
    pengeluaran akun khusus (entry, edit & batch). Default menyala bila belum pernah diatur. */
function wa_antre_kas_keluar(array &$db, array $j): bool {
    if (array_key_exists('wa_keluar_otomatis', $db['pengaturan']) && !$db['pengaturan']['wa_keluar_otomatis']) { return false; }
    if ((string)($j['arah'] ?? '') !== 'keluar') { return false; }
    $sumber = (string)($j['sumber_dana'] ?? '');
    if (!in_array($sumber, kas_khusus_akun_list(), true)) { return false; }

    $sid  = trim((string)($j['santri_id'] ?? ''));
    $nama = trim((string)($j['nama'] ?? ''));
    $raw  = $sid !== '' ? find_by_id($db['santri'], $sid) : null;
    if (!$raw && $nama !== '') {
        foreach ($db['santri'] as $sX) {
            if (lower(trim((string)($sX['nama'] ?? ''))) === lower($nama)) { $raw = $sX; break; }
        }
    }
    if (!$raw) { return false; }
    $s  = santri_bersih($raw, $db);
    $hp = wa_format_hp((string)($s['no_wa'] ?? ''));
    if ($hp === '') { return false; }

    $sisa = saldo_kas_khusus_santri($db, $sumber, $sid !== '' ? $sid : (string)($s['id'] ?? ''), $nama);
    $db['antre_wa'][] = [
        'id'        => uid($db, 'antre'),
        'tipe'      => 'kas',
        'ref'       => (string)($j['id'] ?? ''),
        'ref_tipe'  => 'jurnal',
        'no_bkm'    => (string)($j['no_bkk'] ?? ''),
        'nama'      => (string)($s['nama'] ?? $nama),
        'no_hp'     => $hp,
        'pesan'     => wa_pesan_kas($db, $j, $sisa),
        'gambar'    => '',
        'status'    => 'antre',
        'percobaan' => 0,
        'dibuat'    => date('c'),
    ];
    return true;
}

/** Antrean info wali (tipe kas) utk satu jurnal — dipakai utk ganti/batal saat edit/hapus */
function wa_pending_kas(array $db, string $jid): array {
    $out = [];
    foreach ($db['antre_wa'] as $i => $t) {
        if ((string)($t['ref'] ?? '') === $jid && (string)($t['ref_tipe'] ?? '') === 'jurnal'
            && (string)($t['tipe'] ?? '') === 'kas'
            && in_array((string)($t['status'] ?? ''), ['antre', 'proses'], true)) {
            $out[] = $i;
        }
    }
    return $out;
}

try {

/* =========================================================
 * AUTH — login ADMIN & WALI SANTRI
 * GET  p=auth                                  status sesi + profil publik (layar login)
 * POST p=auth {act:'login', username, sandi}   buat sesi → token
 * POST p=auth {act:'logout'}                   hapus sesi
 * POST p=auth {act:'ganti-sandi', sandi_lama, sandi_baru}
 * Token dikirim sebagai parameter ?auth= (tautan/unduh) atau header X-Auth.
 * ========================================================= */
function sandi_hash_baru(string $s): string { return password_hash($s, PASSWORD_DEFAULT); }

/** token sesi dari request — query ?auth= atau header X-Auth */
function auth_token_request(): string {
    $t = trim((string)($_GET['auth'] ?? ''));
    if ($t === '' && !empty($_SERVER['HTTP_X_AUTH'])) { $t = trim((string)$_SERVER['HTTP_X_AUTH']); }
    return $t;
}

/** sesi aktif dari token — token kedaluwarsa dibersihkan otomatis */
function auth_sesi(array &$db, string $token): ?array {
    if ($token === '') { return null; }
    $sesi = isset($db['sesi']) && is_array($db['sesi']) ? $db['sesi'] : [];
    if (!isset($sesi[$token])) { return null; }
    if ((int)($sesi[$token]['kadaluarsa'] ?? 0) < time()) {
        unset($sesi[$token]);
        $db['sesi'] = $sesi;
        db_save($db);
        return null;
    }
    return $sesi[$token];
}

/** akun admin — dibuat otomatis (admin / admin) bila belum pernah ada */
function auth_admin(array &$db): array {
    foreach (($db['pengguna'] ?? []) as $u) {
        if ((string)($u['peran'] ?? '') === 'admin') { return $u; }
    }
    $u = [
        'id'        => uid($db, 'pengguna'),
        'peran'     => 'admin',
        'username'  => 'admin',
        'sandi'     => sandi_hash_baru('admin'),
        'nama'      => 'Administrator',
        'santri_id' => '',
        'aktif'     => true,
        'dibuat'    => date('c'),
    ];
    $db['pengguna'][] = $u;
    db_save($db);
    return $u;
}

/** profil publik utk layar login (tanpa data keuangan) */
function auth_profil(array $db): array {
    $p = $db['pengaturan'];
    return [
        'nama_pesantren' => (string)($p['nama_pesantren'] ?? ''),
        'logo_teks'      => (string)($p['logo_teks'] ?? 'PP'),
        'logo'           => gambar_v((string)($p['logo'] ?? '')),
        'alamat'         => (string)($p['alamat'] ?? ''),
        'tahun_ajaran'   => (string)($p['tahun_ajaran'] ?? ''),
    ];
}

/** buat sesi login baru (berlaku 7 hari) + bersihkan sesi kadaluwarsa */
function auth_buat_sesi(array &$db, array $akun): string {
    foreach (($db['sesi'] ?? []) as $tL => $sL) {
        if ((int)($sL['kadaluarsa'] ?? 0) < time()) { unset($db['sesi'][$tL]); }
    }
    $token = bin2hex(random_bytes(24));
    $db['sesi'][$token] = [
        'peran'       => (string)($akun['peran'] ?? ''),
        'pengguna_id' => (string)($akun['id'] ?? ''),
        'santri_id'   => (string)($akun['santri_id'] ?? ''),
        'nama'        => (string)($akun['nama'] ?? ''),
        'username'    => (string)($akun['username'] ?? ''),
        'dibuat'      => date('c'),
        'kadaluarsa'  => time() + 604800,
    ];
    db_save($db);
    return $token;
}

/** endpoint yang boleh diakses tanpa login (layar login + bot WA) */
function auth_publik(string $p, string $method, ?string $act, array $body): bool {
    if ($p === 'auth') { return true; }
    /* sidik jari versi kode — halaman (termasuk layar login) perlu tahu ada pembaruan
       setelah git pull, jadi dibuka tanpa login & tanpa membaca data apa pun */
    if ($p === 'versi') { return true; }
    /* gambar bukti/nota/ttd — setara file statis assets/img, dipakai <img> tanpa sesi;
       bila file lokal sudah dipangkas, server mengambilnya lagi dari Google Drive */
    if ($p === 'aset' && $method === 'GET') { return true; }
    if ($p === 'wa') {
        if ($method === 'POST' && (string)($body['act'] ?? '') === 'rekap') { return false; }  // antre rekap = admin
        if ($method === 'GET' && $act === 'bridge') { return false; }                         // pakai key bridge
        return true;
    }
    if ($p === 'kwitansi') {
        if ($method === 'GET' && in_array($act, ['antre', 'gambar'], true)) { return true; }   // token bot dicek di handler
        /* 'ulang' = bot mengembalikan pesan gagal-koneksi ke antre (token dicek di handler) */
        if ($method === 'POST' && in_array((string)($body['act'] ?? ''), ['selesai', 'gagal', 'ulang'], true)) { return true; }
        if ($method === 'GET' && ($act === null || $act === '')) { return true; }             // bootstrap token bot (daftar disensor)
        return false;
    }
    /* halaman tanda tangan penerimaan slip gaji (link dikirim via WhatsApp — tanpa login) */
    if ($p === 'gaji' && $act === 'terima') { return true; }
    return false;
}

/** Validasi kunci server-to-server Portal Wali (header X-Portal-Key, min 16 karakter) */
function portal_key_valid(array $db): bool {
    $provided = trim((string)($_SERVER['HTTP_X_PORTAL_KEY'] ?? ''));
    if ($provided === '') { return false; }

    $candidates = [];
    $envKey = trim((string)getenv('PORTAL_WALI_KEY'));
    if ($envKey !== '') { $candidates[] = $envKey; }

    $keyFile = __DIR__ . '/data/.portal_key';
    if (is_file($keyFile) && is_readable($keyFile)) {
        $fileKey = trim((string)@file_get_contents($keyFile));
        if ($fileKey !== '') { $candidates[] = $fileKey; }
    }

    $cfgKey = trim((string)($db['pengaturan']['portal_wali_key'] ?? ''));
    if ($cfgKey !== '') { $candidates[] = $cfgKey; }

    foreach ($candidates as $expected) {
        if (strlen($expected) >= 16 && hash_equals($expected, $provided)) {
            return true;
        }
    }
    return false;
}

/** baris akun login tanpa hash sandi */
function pengguna_bersih(array $u, array $db): array {
    $sid = (string)($u['santri_id'] ?? '');
    $s   = $sid !== '' ? find_by_id($db['santri'], $sid) : null;
    $hp  = '';
    if ($s) { $hp = trim((string)($s['no_wa'] ?? '')); if ($hp === '') { $hp = trim((string)($s['telepon'] ?? '')); } }
    return [
        'id'          => (string)($u['id'] ?? ''),
        'peran'       => (string)($u['peran'] ?? 'wali'),
        'username'    => (string)($u['username'] ?? ''),
        'nama'        => (string)($u['nama'] ?? ''),
        'santri_id'   => $sid,
        'nama_santri' => $s ? (string)$s['nama'] : '',
        'kelas'       => $s ? (string)$s['kelas'] : '',
        'no_wa'       => $hp,
        'aktif'       => (bool)($u['aktif'] ?? true),
        'dibuat'      => (string)($u['dibuat'] ?? ''),
        'ubah'        => (string)($u['ubah'] ?? ''),
        'sandi_kirim' => (string)($u['sandi_kirim'] ?? ''),
        /* sandi plaintext terakhir (hanya utk ditampilkan admin di daftar akun wali) */
        'sandi_tampil' => (string)($u['sandi_tampil'] ?? ''),
    ];
}

/** samakan counter pengguna dgn id terbesar — cegah id ganda setelah restore/demo/reset */
function pengguna_sinkron_counter(array &$db): void {
    $n = (int)($db['counters']['pengguna'] ?? 0);
    foreach (($db['pengguna'] ?? []) as $u) {
        if (preg_match('/(\d+)$/', (string)($u['id'] ?? ''), $m)) { $n = max($n, (int)$m[1]); }
    }
    $db['counters']['pengguna'] = $n;
}

/** URL aplikasi (penyewaan dari host request) — utk tautan masuk di pesan WhatsApp */
function app_url(): string {
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https';
    $dir = str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? '/api.php')));
    $dir = ($dir === '/' || $dir === '.' || $dir === '') ? '' : rtrim($dir, '/');
    return ($https ? 'https' : 'http') . '://' . (string)($_SERVER['HTTP_HOST'] ?? 'localhost') . $dir . '/';
}

/** Isi pesan WhatsApp kredensial akun wali (nama pengguna + kata sandi + tautan masuk) */
function wa_pesan_akun(string $url, string $user, string $sandi, string $namaSantri, string $kelas): string {
    return implode("\n", [
        "Assalamu'alaikum warahmatullahi wabarakatuh.",
        '',
        'Yth. Bapak/Ibu Wali' . ($namaSantri !== '' ? ' dari ' . $namaSantri . ($kelas !== '' ? ' (' . $kelas . ')' : '') : ''),
        '',
        'Akun Portal Wali sudah dibuat:',
        '',
        'Nama pengguna : ' . $user,
        'Kata sandi    : ' . $sandi,
        '',
        'Silakan masuk di:',
        $url,
        '',
        'Setelah masuk, mohon ganti kata sandi Anda melalui menu Akun.',
        'Agar lebih mudah dibuka dari HP, pasang aplikasinya: buka menu Akun lalu pilih "Instal Aplikasi".',
        'Terima kasih.',
    ]);
}

/** Antre pesan kredensial akun wali ke bot (tipe akun, tanpa gambar) */
function wa_antre_akun(array &$db, string $hp, string $nama, string $pesan, string $ref = ''): void {
    $db['antre_wa'][] = [
        'id'        => uid($db, 'antre'),
        'tipe'      => 'akun',
        'ref'       => (string)$ref,
        'ref_tipe'  => 'pengguna',
        'no_bkm'    => '',
        'nama'      => (string)$nama,
        'no_hp'     => (string)$hp,
        'pesan'     => (string)$pesan,
        'gambar'    => '',
        'status'    => 'antre',
        'percobaan' => 0,
        'dibuat'    => date('c'),
    ];
}

/* ---------- status / login / logout / ganti sandi ---------- */
$SESI  = auth_sesi($db, auth_token_request());
$PERAN = $SESI ? (string)$SESI['peran'] : '';
/* salinan awal — dipertahankan saat reset / demo / restore agar tidak keluar sendiri */
$SESI_LAMA     = isset($db['sesi']) && is_array($db['sesi']) ? $db['sesi'] : [];
$PENGGUNA_LAMA = isset($db['pengguna']) && is_array($db['pengguna']) ? $db['pengguna'] : [];

/* ---------- versi kode (deteksi pembaruan setelah git pull / upload) ----------
   GET p=versi → {v, waktu}. Tanpa login, tidak membaca data. */
if ($p === 'versi') {
    if ($method !== 'GET') { fail('Method tidak diizinkan', 405); }
    out(['v' => versi_kode(), 'waktu' => date('c')]);
}

/* ---------- aset gambar (foto bukti transfer / foto nota / ttd penerima) ----------
   Setara file statis assets/img — dipakai <img> tanpa sesi. Bila file lokal sudah
   dipangkas cache, server mengambilnya kembali dari Google Drive dulu. */
if ($p === 'aset') {
    if ($method !== 'GET') { fail('Method tidak diizinkan', 405); }
    $fAset = str_replace('\\', '/', trim((string)($_GET['f'] ?? '')));
    if (!preg_match('#^assets/img/[A-Za-z0-9._-]+$#', $fAset)) { fail('File tidak diizinkan', 403); }
    $absAset = __DIR__ . '/' . $fAset;
    if (!is_file($absAset)) { gd_unduh($fAset, gd_setelan($db)); }
    if (!is_file($absAset)) { fail('Gambar tidak ditemukan', 404); }
    $lmAset = gmdate('D, d M Y H:i:s', (int)@filemtime($absAset)) . ' GMT';
    header('Last-Modified: ' . $lmAset);
    if (isset($_SERVER['HTTP_IF_MODIFIED_SINCE']) && trim((string)$_SERVER['HTTP_IF_MODIFIED_SINCE']) === $lmAset) {
        http_response_code(304);
        exit;
    }
    header('Content-Type: ' . (mime_content_type($absAset) ?: 'application/octet-stream'));
    header('Content-Length: ' . filesize($absAset));
    header('Cache-Control: private, must-revalidate');
    readfile($absAset);
    exit;
}

if ($p === 'auth') {
    if ($method === 'GET') {
        if (!$SESI) { out(['login' => false, 'profil' => auth_profil($db)]); }
        $rS = [
            'login'     => true,
            'peran'     => (string)$SESI['peran'],
            'nama'      => (string)$SESI['nama'],
            'username'  => (string)$SESI['username'],
            'santri_id' => (string)$SESI['santri_id'],
            'profil'    => auth_profil($db),
        ];
        if ((string)$SESI['peran'] === 'admin') {
            $admX = auth_admin($db);
            $rS['sandi_default'] = password_verify('admin', (string)$admX['sandi']);
        }
        out($rS);
    }

    if ($method === 'POST') {
        $actA = (string)($body['act'] ?? ($act !== null ? $act : ''));

        if ($actA === 'login') {
            $user = lower(trim((string)($body['username'] ?? '')));
            $sandi = (string)($body['sandi'] ?? '');
            if ($user === '' || $sandi === '') { fail('Nama pengguna & kata sandi wajib diisi'); }
            $akun = null;
            foreach (($db['pengguna'] ?? []) as $uL) {
                if (lower(trim((string)($uL['username'] ?? ''))) === $user) { $akun = $uL; break; }
            }
            if (!$akun && $user === 'admin') { $akun = auth_admin($db); }   // akun bawaan bila belum dibuat
            $gagal = !$akun || empty($akun['aktif']) || !password_verify($sandi, (string)($akun['sandi'] ?? ''));
            if ($gagal) {
                usleep(400000);   // jeda anti brute-force
                fail('Nama pengguna atau kata sandi salah', 401);
            }
            $token = auth_buat_sesi($db, $akun);
            out([
                'ok' => true, 'token' => $token,
                'peran' => (string)$akun['peran'], 'nama' => (string)$akun['nama'],
                'santri_id' => (string)($akun['santri_id'] ?? ''), 'profil' => auth_profil($db),
            ], 201);
        }

        if ($actA === 'logout') {
            $tk = auth_token_request();
            if ($tk === '' && isset($body['token'])) { $tk = trim((string)$body['token']); }
            if ($tk !== '' && isset($db['sesi'][$tk])) { unset($db['sesi'][$tk]); db_save($db); }
            out(['ok' => true, 'pesan' => 'Berhasil keluar']);
        }

        if ($actA === 'ganti-sandi') {
            if (!$SESI) { fail('Sesi berakhir — silakan login kembali', 401); }
            $lama = (string)($body['sandi_lama'] ?? '');
            $baru = (string)($body['sandi_baru'] ?? '');
            if (strlen($baru) < 4) { fail('Kata sandi baru minimal 4 karakter'); }
            $idxU = null;
            foreach (($db['pengguna'] ?? []) as $iU => $uU) {
                if ((string)($uU['id'] ?? '') === (string)$SESI['pengguna_id']) { $idxU = $iU; break; }
            }
            if ($idxU === null) { fail('Akun tidak ditemukan', 404); }
            if (!password_verify($lama, (string)$db['pengguna'][$idxU]['sandi'])) { fail('Kata sandi lama salah', 401); }
            $db['pengguna'][$idxU]['sandi'] = sandi_hash_baru($baru);
            $db['pengguna'][$idxU]['sandi_tampil'] = $baru;   /* tersimpan utk dilihat admin */
            $db['pengguna'][$idxU]['ubah']  = date('c');
            /* penanda sandi sudah diganti PEMILIKNYA — kirim-massal tak boleh menimpa */
            $db['pengguna'][$idxU]['ubah_sandi_wali'] = date('c');
            db_save($db);
            out(['ok' => true, 'pesan' => 'Kata sandi berhasil diganti']);
        }

        fail('act tidak dikenal (login | logout | ganti-sandi)', 400);
    }
    fail('Method tidak diizinkan', 405);
}

/* ---------- gerbang otorisasi untuk seluruh endpoint lain ---------- */
/**
 * HAK AKSES PERAN `upj` — Jurnal Kas Keluar saja (tanpa preset / sumber dana bebas).
 * Boleh: pengaturan/santri/akun/pembagian (baca), jurnal (hanya arah keluar —
 * sumber dana bebas, kas khusus maupun Kas/Bank dll.), mutasi (hanya sub kas
 * khusus), kaskus-keluar.
 * Sisanya (dashboard, laporan, rekap, pengguna, saldo-bank, kwitansi, …) ditolak.
 * Jurnal yang boleh diubah/dihapus harus baris yang DICATAT lewat halaman UPJ
 * (pencatat=upj) — baris milik pengurus tetap tertutup.
 */
$AKSES_UPJ = ($PERAN === 'upj');

function upj_endpoint_baca_saja(): array { return ['pengaturan', 'santri', 'akun', 'tahun']; }

/** jurnal termasuk lingkup Jurnal Kas Keluar UPJ? (arah keluar + dicatat lewat halaman UPJ — sumber dana bebas) */
function upj_jurnal_lingkup(array $j): bool {
    return ($j['arah'] ?? 'masuk') === 'keluar'
        && (string)($j['pencatat'] ?? '') === 'upj';
}

/** Gagal (403/404/405) bila permintaan di luar hak akses UPJ — tidak melempar bila lolos */
function upj_otorisasi(string $p, string $method, array $body, ?string $id, array $db): void {
    if (in_array($p, upj_endpoint_baca_saja(), true)) {
        if ($method !== 'GET') { fail('Akun UPJ hanya bisa membaca data ini', 403); }
        return;
    }
    if ($p === 'pembagian') {          // 💰 Pembagian Uang Saku = kas khusus keluar
        if (!in_array($method, ['GET', 'POST'], true)) { fail('Method tidak diizinkan', 405); }
        return;
    }
    if ($p === 'mutasi') {
        if ($method !== 'GET') { fail('Method tidak diizinkan', 405); }
        $sub = (string)($_GET['sub'] ?? '');
        if (!in_array($sub, ['uang-saku', 'tabungan', 'tagihan-lain'], true)) {
            fail('Akun UPJ hanya bisa membuka mutasi kas khusus', 403);
        }
        return;
    }
    if ($p === 'kaskus-keluar') {
        if (!in_array($method, ['GET', 'POST'], true)) { fail('Method tidak diizinkan', 405); }
        return;
    }
    if ($p === 'jurnal') {
        if ($method === 'GET') { $_GET['arah'] = 'keluar'; return; }   // sisi keluar saja
        if ($method === 'POST') {
            if ((string)($body['arah'] ?? 'masuk') !== 'keluar') {
                fail('Akun UPJ hanya bisa mencatat kas keluar', 403);
            }
            return;
        }
        if ($method === 'PUT' || $method === 'DELETE') {
            $jX = ($id !== null && $id !== '') ? find_by_id($db['jurnal'], $id) : null;
            if (!$jX) { fail('Jurnal tidak ditemukan', 404); }
            if (!upj_jurnal_lingkup($jX)) { fail('Hanya jurnal kas keluar yang dicatat lewat halaman ini yang bisa diubah / dihapus', 403); }
            return;
        }
        fail('Method tidak diizinkan', 405);
    }
    fail('Maaf, akun UPJ hanya dapat mengakses Kas Khusus Keluar', 403);
}

$publik = auth_publik($p, $method, $act, $body);
$PORTAL_SERVICE = ($p === 'wali' && portal_key_valid($db));
/* endpoint publik (bot WA / bootstrap kwitansi) tetap tertutup untuk sesi UPJ —
   tanpa sesi dibiarkan (memang untuk bot & layar login), dengan sesi UPJ ditolak */
if ($publik && $AKSES_UPJ && in_array($p, ['wa', 'kwitansi', 'gaji'], true)) {
    fail('Maaf, akun UPJ hanya dapat mengakses Kas Khusus Keluar', 403);
}
if (!$publik && !$PORTAL_SERVICE) {
    if (!$SESI) { fail('Sesi berakhir — silakan login kembali', 401); }
    if ($AKSES_UPJ) {
        upj_otorisasi($p, $method, $body, $id, $db);
    } elseif ((string)$SESI['peran'] !== 'admin' && $p !== 'wali' && !($p === 'tahun' && $method === 'GET')) {
        fail('Maaf, menu ini hanya untuk admin', 403);
    }
}

/* Rutin Google Drive (hanya admin, maksimal 1x tiap 60 detik): mengunggah berkas
   arsip yang belum masuk Drive lalu memangkas file lokal yang sudah lewat masa
   cache. Kegagalan di sini tidak boleh merusak request yang sedang berjalan.
   p=gdrive dikecualikan — pengaturannya sendiri sudah menjalankan rutin itu. */
if ($SESI && (string)($SESI['peran'] ?? '') === 'admin' && $p !== 'gdrive') {
    try { gd_jalan($db); } catch (\Throwable $eG) { /* abaikan */ }
}

/* =========================================================
 * AKUN LOGIN (ADMIN & WALI SANTRI) — kelola dari Pengaturan
 * GET    p=pengguna                       daftar akun (tanpa hash sandi; sertakan sandi_tampil utk wali)
 * POST   p=pengguna {peran, username, sandi, nama, santri_id, aktif}
 * POST   p=pengguna {act:'daftar-wali', kirim}          daftar login wali massal (username = no HP, sandi baku 12345678)
 * POST   p=pengguna {act:'kirim-akun', id|semua:true}   kirim kredensial via WhatsApp (sandi diset ulang ke 12345678)
 * POST   p=pengguna {act:'hapus-pilih', ids:[…]}        hapus massal akun wali yang ditandai (hanya peran wali)
 * PUT    p=pengguna&id=USN-00001 {…}      ubah (sandi opsional)
 * DELETE p=pengguna&id=USN-00001          hapus
 * ========================================================= */
if ($p === 'pengguna') {
    if ($PERAN !== 'admin') { fail('Hanya admin yang boleh mengelola akun', 403); }

    if ($method === 'GET') {
        auth_admin($db);
        $list = [];
        foreach (($db['pengguna'] ?? []) as $uG) { $list[] = pengguna_bersih($uG, $db); }
        usort($list, function ($a, $b) {
            if ($a['peran'] !== $b['peran']) { return $a['peran'] === 'admin' ? -1 : 1; }
            return strcasecmp($a['nama_santri'] ?: $a['nama'], $b['nama_santri'] ?: $b['nama']);
        });
        out(['list' => $list, 'jumlah' => count($list)]);
    }

    /* ---------- HAPUS MASSAL AKUN WALI (tandai di tabel) ----------
     * POST p=pengguna {act:'hapus-pilih', ids:[USN-…]} → hanya peran wali yang ikut terhapus;
     * id admin/UPJ dilewati; bila tak ada satu pun wali yang cocok → 400. */
    if ($method === 'POST' && (string)($body['act'] ?? '') === 'hapus-pilih') {
        auth_admin($db);
        $idsH = (isset($body['ids']) && is_array($body['ids'])) ? $body['ids'] : [];
        $setH = [];
        foreach ($idsH as $idH) { $setH[(string)$idH] = true; }
        if (!$setH) { fail('Belum ada akun wali yang ditandai'); }
        $sisaH = []; $dihapusH = 0;
        foreach (($db['pengguna'] ?? []) as $uH) {
            if (isset($setH[(string)($uH['id'] ?? '')]) && (string)($uH['peran'] ?? '') === 'wali') { $dihapusH++; continue; }
            $sisaH[] = $uH;
        }
        if ($dihapusH === 0) { fail('Tidak ada akun wali yang cocok dengan tandaan'); }
        $db['pengguna'] = $sisaH;
        db_save($db);
        out(['ok' => true, 'dihapus' => $dihapusH, 'pesan' => $dihapusH . ' akun wali dihapus']);
    }

    /* ---------- DAFTAR LOGIN WALI MASSAL + KIRIM KREDENSIAL WHATSAPP ----------
     * POST p=pengguna {act:'daftar-wali', kirim:true}
     *   buat akun untuk semua santri ber-no HP yang belum punya akun wali;
     *   username = angka no HP, kata sandi baku 12345678 (ikut disimpan ke sandi_tampil).
     * POST p=pengguna {act:'kirim-akun', id}         → 1 akun
     * POST p=pengguna {act:'kirim-akun', semua:true} → seluruh akun wali (kumulatif)
     *   sandi di-set ulang ke baku 12345678 lalu dikirim — akun yang sandinya sudah
     *   diganti pemiliknya sendiri dilewati saat kirim massal. */
    if ($method === 'POST' && in_array((string)($body['act'] ?? ''), ['daftar-wali', 'kirim-akun'], true)) {
        auth_admin($db);
        $actP  = (string)$body['act'];
        $urlP  = app_url();

        if ($actP === 'daftar-wali') {
            $kirim = !isset($body['kirim']) || (bool)$body['kirim'];
            $dibuat = []; $lewati = 0; $tanpaHp = 0; $antre = 0;
            $pakaiUser = []; $punyaAkun = [];
            foreach (($db['pengguna'] ?? []) as $uK) {
                $pakaiUser[lower(trim((string)($uK['username'] ?? '')))] = true;
                if ((string)($uK['peran'] ?? '') === 'wali' && (string)($uK['santri_id'] ?? '') !== '') {
                    $punyaAkun[(string)$uK['santri_id']] = true;
                }
            }
            foreach (($db['santri'] ?? []) as $sD) {
                $sidP = (string)($sD['id'] ?? '');
                if ($sidP === '' || isset($punyaAkun[$sidP])) { $lewati++; continue; }
                $hpRaw = trim((string)($sD['no_wa'] ?? ''));
                if ($hpRaw === '') { $hpRaw = trim((string)($sD['telepon'] ?? '')); }
                $userP = preg_replace('/[^0-9]/', '', $hpRaw);
                if ($userP === '' || strlen($userP) < 8) { $tanpaHp++; continue; }
                if (isset($pakaiUser[$userP])) { $lewati++; continue; }
                $namaSan  = (string)($sD['nama'] ?? '');
                $kelasSan = (string)($sD['kelas'] ?? '');
                $sandiP   = '12345678';   /* sandi baku akun wali */
                $recP = [
                    'id'          => uid($db, 'pengguna'),
                    'peran'       => 'wali',
                    'username'    => $userP,
                    'sandi'       => sandi_hash_baru($sandiP),
                    'sandi_tampil'=> $sandiP,
                    'nama'        => 'Wali ' . $namaSan,
                    'santri_id'   => $sidP,
                    'aktif'       => true,
                    'dibuat'      => date('c'),
                    'sandi_kirim' => '',
                ];
                $db['pengguna'][] = $recP;
                $pakaiUser[$userP] = true;
                $punyaAkun[$sidP] = true;
                $rowP = [
                    'id'          => (string)$recP['id'],
                    'nama'        => (string)$recP['nama'],
                    'nama_santri' => $namaSan,
                    'kelas'       => $kelasSan,
                    'username'    => $userP,
                    'sandi'       => $sandiP,
                    'no_hp'       => '',
                ];
                if ($kirim) {
                    $hpP = wa_format_hp($hpRaw);
                    if ($hpP !== '') {
                        wa_antre_akun($db, $hpP, $namaSan !== '' ? $namaSan : $recP['nama'],
                            wa_pesan_akun($urlP, $userP, $sandiP, $namaSan, $kelasSan), (string)$recP['id']);
                        $db['pengguna'][count($db['pengguna']) - 1]['sandi_kirim'] = date('c');
                        $rowP['no_hp'] = $hpP;
                        $antre++;
                    }
                }
                $dibuat[] = $rowP;
            }
            db_save($db);
            out([
                'ok'      => true,
                'dibuat'  => $dibuat,
                'lewati'  => $lewati,
                'tanpa_hp'=> $tanpaHp,
                'antre'   => $antre,
                'url'     => $urlP,
                'pesan'   => count($dibuat) . ' akun wali dibuat'
                    . ($kirim ? ', ' . $antre . ' pesan WhatsApp diantrekan' : '')
                    . ($tanpaHp ? ', ' . $tanpaHp . ' santri tanpa no. HP valid' : ''),
            ], 201);
        }

        $idK   = trim((string)($body['id'] ?? ''));
        $semua = !empty($body['semua']);
        if ($idK === '' && !$semua) { fail('Pilih akun yang akan dikirim'); }
        $listK = []; $antreK = 0; $tanpaHpK = 0; $lewatiK = 0; $ketemu = false;
        foreach (($db['pengguna'] ?? []) as $iK => $uK) {
            if ((string)($uK['peran'] ?? '') !== 'wali') { continue; }
            if ($idK !== '' && (string)$uK['id'] !== $idK) { continue; }
            $ketemu = true;
            if ($semua) {
                $kirimTerakhir = (string)($uK['sandi_kirim'] ?? '');
                $ubahWali      = (string)($uK['ubah_sandi_wali'] ?? '');
                if ($kirimTerakhir !== '' && $ubahWali !== '' && strcmp($ubahWali, $kirimTerakhir) > 0) { $lewatiK++; continue; }
            }
            $sidK = (string)($uK['santri_id'] ?? '');
            $sK   = $sidK !== '' ? find_by_id($db['santri'], $sidK) : null;
            $hpRawK = $sK ? trim((string)($sK['no_wa'] ?? '')) : '';
            if ($hpRawK === '' && $sK) { $hpRawK = trim((string)($sK['telepon'] ?? '')); }
            $hpK = wa_format_hp($hpRawK);
            if ($hpK === '') { $tanpaHpK++; continue; }
            $namaSanK = $sK ? (string)$sK['nama'] : '';
            $kelasK   = $sK ? (string)$sK['kelas'] : '';
            $sandiK   = '12345678';   /* sandi baku akun wali */
            $db['pengguna'][$iK]['sandi']        = sandi_hash_baru($sandiK);
            $db['pengguna'][$iK]['sandi_tampil'] = $sandiK;
            $db['pengguna'][$iK]['sandi_kirim']  = date('c');
            wa_antre_akun($db, $hpK, $namaSanK !== '' ? $namaSanK : (string)$uK['nama'],
                wa_pesan_akun($urlP, (string)$uK['username'], $sandiK, $namaSanK, $kelasK), (string)$uK['id']);
            $antreK++;
            $listK[] = [
                'id'          => (string)$uK['id'],
                'nama'        => (string)$uK['nama'],
                'nama_santri' => $namaSanK,
                'kelas'       => $kelasK,
                'username'    => (string)$uK['username'],
                'sandi'       => $sandiK,
                'no_hp'       => $hpK,
            ];
            if ($idK !== '') { break; }
        }
        if ($idK !== '' && !$ketemu) { fail('Akun tidak ditemukan', 404); }
        db_save($db);
        out([
            'ok'       => true,
            'dikirim'  => $listK,
            'antre'    => $antreK,
            'lewati'   => $lewatiK,
            'tanpa_hp' => $tanpaHpK,
            'url'      => $urlP,
            'pesan'    => $antreK . ' pesan WhatsApp diantrekan'
                . ($lewatiK ? ', ' . $lewatiK . ' dilewati (sandi sudah diganti pemiliknya)' : '')
                . ($tanpaHpK ? ', ' . $tanpaHpK . ' tanpa no. HP' : ''),
        ]);
    }

    if ($method === 'POST') {
        $peran   = (string)($body['peran'] ?? 'wali');
        $user    = lower(preg_replace('/\s+/', '', trim((string)($body['username'] ?? ''))));
        $sandi   = (string)($body['sandi'] ?? '');
        $nama    = trim((string)($body['nama'] ?? ''));
        $sidU    = trim((string)($body['santri_id'] ?? ''));
        $aktif   = !isset($body['aktif']) || (bool)$body['aktif'];
        if (!in_array($peran, ['admin', 'wali', 'upj'], true)) { fail('Peran tidak valid (admin | wali | upj)'); }
        if (strlen($user) < 3) { fail('Nama pengguna minimal 3 karakter — huruf/angka tanpa spasi'); }
        if (strlen($sandi) < 4) { fail('Kata sandi minimal 4 karakter'); }
        if ($peran === 'wali' && $sidU === '') { fail('Pilih santri untuk akun wali'); }
        foreach (($db['pengguna'] ?? []) as $uC) {
            if (lower(trim((string)($uC['username'] ?? ''))) === $user) { fail('Nama pengguna sudah dipakai', 409); }
        }
        if ($peran === 'wali') {
            if (!find_by_id($db['santri'], $sidU)) { fail('Santri tidak ditemukan', 404); }
            if ($nama === '') { $sW = find_by_id($db['santri'], $sidU); $nama = 'Wali ' . ($sW ? (string)$sW['nama'] : ''); }
        }
        if ($nama === '') { $nama = $user; }
        $rec = [
            'id'        => uid($db, 'pengguna'),
            'peran'     => $peran,
            'username'  => $user,
            'sandi'     => sandi_hash_baru($sandi),
            'sandi_tampil' => $sandi,
            'nama'      => $nama,
            'santri_id' => $peran === 'wali' ? $sidU : '',
            'aktif'     => $aktif,
            'dibuat'    => date('c'),
        ];
        $db['pengguna'][] = $rec;
        db_save($db);
        out(['ok' => true, 'pengguna' => pengguna_bersih($rec, $db), 'pesan' => 'Akun berhasil dibuat'], 201);
    }

    if ($method === 'PUT' && $id) {
        $idxU = null;
        foreach (($db['pengguna'] ?? []) as $iU => $uU) { if ((string)($uU['id'] ?? '') === $id) { $idxU = $iU; break; } }
        if ($idxU === null) { fail('Akun tidak ditemukan', 404); }
        $uU = $db['pengguna'][$idxU];

        if (isset($body['username'])) {
            $user = lower(preg_replace('/\s+/', '', trim((string)$body['username'])));
            if (strlen($user) < 3) { fail('Nama pengguna minimal 3 karakter'); }
            foreach (($db['pengguna'] ?? []) as $cek) {
                if ((string)$cek['id'] !== $id && lower(trim((string)($cek['username'] ?? ''))) === $user) {
                    fail('Nama pengguna sudah dipakai', 409);
                }
            }
            $uU['username'] = $user;
        }
        if (isset($body['nama']))       { $uU['nama'] = trim((string)$body['nama']); }
        if (isset($body['sandi']) && (string)$body['sandi'] !== '') {
            if (strlen((string)$body['sandi']) < 4) { fail('Kata sandi minimal 4 karakter'); }
            $uU['sandi'] = sandi_hash_baru((string)$body['sandi']);
            $uU['sandi_tampil'] = (string)$body['sandi'];   /* tersimpan utk dilihat admin */
        }
        if (isset($body['aktif']))      { $uU['aktif'] = (bool)$body['aktif']; }
        if (isset($body['santri_id']) && $uU['peran'] === 'wali') {
            $sidU = trim((string)$body['santri_id']);
            if ($sidU !== '' && !find_by_id($db['santri'], $sidU)) { fail('Santri tidak ditemukan', 404); }
            $uU['santri_id'] = $sidU;
        }
        if (isset($body['peran'])) {
            $peran = (string)$body['peran'];
            if (!in_array($peran, ['admin', 'wali', 'upj'], true)) { fail('Peran tidak valid'); }
            if ($peran === 'wali' && empty($uU['santri_id'])) { fail('Akun wali harus terhubung ke santri'); }
            if ($uU['peran'] === 'admin' && $peran !== 'admin') {
                $adm = 0;
                foreach (($db['pengguna'] ?? []) as $uK) { if ((string)($uK['peran'] ?? '') === 'admin' && !empty($uK['aktif'])) { $adm++; } }
                if ($adm <= 1) { fail('Tidak bisa menurunkan peran — tersisa satu admin aktif'); }
            }
            $uU['peran'] = $peran;
        }
        if ($uU['peran'] === 'wali' && empty($uU['santri_id'])) { fail('Akun wali harus terhubung ke santri'); }
        $uU['ubah'] = date('c');
        $db['pengguna'][$idxU] = $uU;
        db_save($db);
        out(['ok' => true, 'pengguna' => pengguna_bersih($uU, $db), 'pesan' => 'Akun diperbarui']);
    }

    if ($method === 'DELETE' && $id) {
        $idxU = null;
        foreach (($db['pengguna'] ?? []) as $iU => $uU) { if ((string)($uU['id'] ?? '') === $id) { $idxU = $iU; break; } }
        if ($idxU === null) { fail('Akun tidak ditemukan', 404); }
        $uU = $db['pengguna'][$idxU];
        if ((string)$uU['id'] === (string)($SESI['pengguna_id'] ?? '')) { fail('Tidak bisa menghapus akun yang sedang login'); }
        if ((string)$uU['peran'] === 'admin') {
            $adm = 0;
            foreach (($db['pengguna'] ?? []) as $uK) { if ((string)($uK['peran'] ?? '') === 'admin') { $adm++; } }
            if ($adm <= 1) { fail('Tidak bisa menghapus akun admin terakhir'); }
        }
        array_splice($db['pengguna'], $idxU, 1);
        foreach (($db['sesi'] ?? []) as $tD => $sD) {
            if ((string)($sD['pengguna_id'] ?? '') === $id) { unset($db['sesi'][$tD]); }
        }
        db_save($db);
        out(['ok' => true, 'pesan' => 'Akun dihapus']);
    }

    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * PORTAL WALI SANTRI — tagihan bulanan, saldo & mutasi kas khusus
 * GET p=wali                                    ringkas: santri, saldo 3 akun, tagihan bulan ini
 * GET p=wali&sub=tagihan&periode=&status=       daftar tagihan + rekap per periode
 * GET p=wali&sub=mutasi&akun=uang-saku|tabungan|tagihan-lain&dari=&sampai=&arah=
 * GET p=wali&sub=kepulangan                     status Kartu Kepulangan (rencana bayar/angsur/kesanggupan)
 * POST p=wali&sub=kepulangan {act:…}            simpan rencana bayar, angsur & surat kesanggupan
 * GET p=wali&tahun=<tahun>                      tampilkan informasi keuangan tahun tertentu
 *        (read-only: data tahun tsb dibaca dari file tahunnya, TAHUN AKTIF GLOBAL
 *         TIDAK berubah — wali bebas memilih tahun tanpa mengubah data pesantren)
 * Wali hanya melihat data santrinya sendiri — admin memakai &santri_id=
 * ========================================================= */
function wali_tagihan_row(array $db, array $t, bool $riwayat = false): array {
    $jn    = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
    $sisa  = tagihan_sisa($db, $t);
    $nom   = (float)($t['nominal'] ?? 0);
    $row   = [
        'id'      => (string)($t['id'] ?? ''),
        'periode' => (string)($t['periode'] ?? ''),
        'label'   => tagihan_label($jn, (string)($t['periode'] ?? '')),
        'jenis'   => $jn ? (string)$jn['nama'] : 'Tagihan',
        'nominal' => $nom,
        'dibayar' => $nom - $sisa,
        'sisa'    => $sisa,
        'tampil_sisa' => tagihan_tampil_sisa($db, $t),
        'status'  => tagihan_status($db, $t),
    ];
    if ($riwayat) {
        $bayar = [];
        foreach (($db['pembayaran'] ?? []) as $pb) {
            if ((string)($pb['tagihan_id'] ?? '') !== $row['id']) { continue; }
            $bayar[] = [
                'tanggal'     => (string)($pb['tanggal'] ?? ''),
                'jumlah'      => (float)($pb['jumlah'] ?? 0),
                'metode'      => (string)($pb['metode'] ?? ''),
                'keterangan'  => (string)($pb['keterangan'] ?? ''),
            ];
        }
        usort($bayar, function ($a, $b) { return strcmp((string)$b['tanggal'], (string)$a['tanggal']); });
        $row['riwayat'] = $bayar;
    }
    return $row;
}

/* =========================================================
 * KARTU KEPULANGAN — rencana bayar/janji wali + angsur & surat kesanggupan
 * Data PER TAHUN (kunci 'kepulangan'): array record per santri
 *   {santri_id, rencana:{tagihan_id:YYYY-MM-DD},
 *    angsur:{tagihan_id:[{tanggal:YYYY-MM-DD, nominal:…}]},   // entri lama: string tanggal
 *    kesanggupan:{batas,catatan,dibuat}|null, diubah}
 * Nominal tiap cicilan wajib menjumlah SAMA dengan sisa tagihan saat disimpan.
 * Acuan: pengaturan.tanggal_kepulangan (global YYYY-MM-DD; '' = tanpa batas)
 * ========================================================= */

/** tanggal kepulangan pengaturan ('' bila belum diisi) */
function kepulangan_tgl_kunci(array $db): string {
    $t = trim((string)($db['pengaturan']['tanggal_kepulangan'] ?? ''));
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $t) ? $t : '';
}

/** tanggal YYYY-MM-DD valid? */
function kepulangan_cek_tgl(string $t): bool {
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $t, $m)) { return false; }
    return checkdate((int)$m[2], (int)$m[3], (int)$m[1]);
}

/** jenis tagihan yang boleh diangsur (case-insensitive contains) */
function kepulangan_boleh_angsur(string $nama): bool {
    $n = strtolower(preg_replace('/\s+/', ' ', trim($nama)));
    foreach (['administrasi awal', 'wakaf', 'daftar ulang', 'bimbel'] as $k) {
        if (strpos($n, $k) !== false) { return true; }
    }
    return false;
}

function kepulangan_cari(array $db, string $sid): ?array {
    foreach (($db['kepulangan'] ?? []) as $r) {
        if ((string)($r['santri_id'] ?? '') === $sid) { return $r; }
    }
    return null;
}

/** tulis record kepulangan santri (upsert) */
function kepulangan_tulis(array &$db, string $sid, array $rec): void {
    if (!isset($db['kepulangan']) || !is_array($db['kepulangan'])) { $db['kepulangan'] = []; }
    foreach ($db['kepulangan'] as $i => $r) {
        if ((string)($r['santri_id'] ?? '') === $sid) { $db['kepulangan'][$i] = $rec; return; }
    }
    $db['kepulangan'][] = $rec;
}

/** validasi tanggal rencana/angsur/kesanggupan — wajib SETELAH tanggal kepulangan */
function kepulangan_cek_setelah(array $db, string $tgl, string $untuk): string {
    if (!kepulangan_cek_tgl($tgl)) { fail('Format tanggal harus YYYY-MM-DD yang valid'); }
    $kunci = kepulangan_tgl_kunci($db);
    if ($kunci !== '' && $tgl <= $kunci) {
        fail($untuk . ' harus setelah tanggal kepulangan (' . $kunci . ')', 400);
    }
    return $tgl;
}

/** status kepulangan satu santri — dipakai portal wali (boleh_unduh) & admin (siap) */
function kepulangan_eval(array $db, string $sid): array {
    $tg      = kepulangan_tgl_kunci($db);
    $hariIni = date('Y-m-d');
    $rec     = kepulangan_cari($db, $sid);
    $rencana = ($rec && is_array($rec['rencana'] ?? null)) ? $rec['rencana'] : [];
    $angsur  = ($rec && is_array($rec['angsur'] ?? null))  ? $rec['angsur']  : [];
    $kes     = ($rec && is_array($rec['kesanggupan'] ?? null) && $rec['kesanggupan']) ? $rec['kesanggupan'] : null;

    $rows = []; $sisaTotal = 0.0; $bayarTotal = 0.0; $nomTotal = 0.0;
    $lunas = true; $jumlahBelum = 0;
    foreach (($db['tagihan'] ?? []) as $t) {
        if ((string)($t['santri_id'] ?? '') !== $sid) { continue; }
        $r   = wali_tagihan_row($db, $t);
        $id  = $r['id'];
        $jnT = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
        $r['_tl'] = $jnT && ((string)($jnT['key'] ?? '') === 'tagihan_lain'
                            || strtolower((string)($jnT['nama'] ?? '')) === 'tagihan lain');
        $r['rencana']     = isset($rencana[$id]) ? (string)$rencana[$id] : null;
        /* angsur: entri lama = string tanggal; entri baru = {tanggal, nominal} */
        $per = [];
        if (isset($angsur[$id]) && is_array($angsur[$id])) {
            foreach ($angsur[$id] as $eA) {
                if (is_array($eA)) {
                    $tgA = trim((string)($eA['tanggal'] ?? ''));
                    $nmA = (float)($eA['nominal'] ?? 0);
                } else {
                    $tgA = trim((string)$eA); $nmA = 0.0;
                }
                if ($tgA === '') { continue; }
                $per[] = ['tanggal' => $tgA, 'nominal' => $nmA,
                          'lewat' => kepulangan_cek_tgl($tgA) && $tgA < $hariIni];
            }
        }
        usort($per, function ($a, $b) { return strcmp($a['tanggal'], $b['tanggal']); });
        $r['angsur']      = $per ? array_column($per, 'tanggal') : null;
        $r['angsur_able'] = kepulangan_boleh_angsur($r['jenis']);
        /* tanggal angsuran yang SUDAH lewat — daftar "muncul" sbg tagihan lewat batas */
        $lewat = false;
        foreach ($per as $pA) { $lewat = $lewat || $pA['lewat']; }
        $r['angsur_lewat'] = $lewat;
        $r['per_angsur']   = $per;
        $nomTotal   += $r['nominal'];
        $bayarTotal += $r['dibayar'];
        if ($r['sisa'] > 0) { $lunas = false; $sisaTotal += $r['sisa']; $jumlahBelum++; }
        $rows[] = $r;
    }

    /* Tagihan Lain dari saldo kas MINUS = utang wali — tampil sbg tagihan BELUM
       lunas di kartu ini. Bila baris TL ada → dipatok ke utang (sisa = utang);
       bila tidak ada → baris sintetis ditambahkan (id='' → tanpa tombol aksi). */
    $namaSan = '';
    $rawSan  = find_by_id($db['santri'], $sid);
    if ($rawSan) { $namaSan = (string)($rawSan['nama'] ?? ''); }
    $saldoTl = saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $sid, $namaSan);
    $utangTl = $saldoTl < -0.01 ? abs($saldoTl) : 0.0;
    if ($utangTl > 0) {
        $tlIdx = null;
        foreach ($rows as $iT => $rT) { if (!empty($rT['_tl'])) { $tlIdx = $iT; break; } }
        if ($tlIdx !== null) {
            $rT = $rows[$tlIdx];
            if ($utangTl > $rT['sisa'] + 0.01) {
                $lama           = $rT['sisa'];
                $rT['nominal']  = $rT['dibayar'] + $utangTl;
                $rT['sisa']     = $utangTl;
                $rT['status']   = $rT['dibayar'] <= 0 ? 'belum' : 'sebagian';
                $rows[$tlIdx]   = $rT;
                $sisaTotal     += $utangTl - $lama;
                if ($lama <= 0) { $jumlahBelum++; }
                $lunas = false;
            }
        } else {
            $jnTl = null;
            foreach (($db['jenis_tagihan'] ?? []) as $jX) {
                if ((string)($jX['key'] ?? '') === 'tagihan_lain'
                    || strtolower((string)($jX['nama'] ?? '')) === 'tagihan lain') { $jnTl = $jX; break; }
            }
            $rows[] = [
                'id'          => '',
                'periode'     => db_periode_sekarang($db),
                'label'       => $jnTl ? (string)$jnTl['nama'] : 'Tagihan Lain',
                'jenis'       => $jnTl ? (string)$jnTl['nama'] : 'Tagihan Lain',
                'nominal'     => $utangTl,
                'dibayar'     => 0.0,
                'sisa'        => $utangTl,
                'status'      => 'belum',
                'rencana'     => null,
                'angsur'      => null,
                'angsur_able' => false,
                'angsur_lewat' => false,
                'per_angsur'  => [],
            ];
            $nomTotal   += $utangTl;
            $sisaTotal  += $utangTl;
            $jumlahBelum++;
            $lunas = false;
        }
    }
    foreach ($rows as $iR => $rR) { unset($rows[$iR]['_tl']); }

    usort($rows, function ($a, $b) {
        $c = strcmp($b['periode'], $a['periode']);
        return $c !== 0 ? $c : strcmp($a['label'], $b['label']);
    });

    $rencanaOk = true;
    foreach ($rows as $r) {
        if ($r['sisa'] <= 0 || $r['id'] === '') { continue; }   // baris sintetis TL tanpa id — tanpa rencana
        if (!$r['rencana'] && !$r['angsur']) { $rencanaOk = false; break; }
    }
    $terkunci = !$lunas && $tg !== '' && $hariIni > $tg;
    $siap     = $lunas || $rencanaOk || $kes !== null;
    $boleh    = $siap && !$terkunci;

    if ($lunas)        { $alasan = 'Tagihan sudah lunas — kartu bisa diunduh'; }
    elseif ($terkunci) { $alasan = 'Lewat tanggal kepulangan — tagihan belum lunas, kartu terkunci sampai lunas'; }
    elseif (!$siap)    { $alasan = 'Lengkapi rencana bayar / angsur dulu'; }
    else               { $alasan = 'Rencana bayar lengkap — kartu siap diunduh'; }

    return [
        'tanggal_kepulangan' => $tg, 'hari_ini' => $hariIni,
        'rows' => $rows, 'lunas' => $lunas, 'siap' => $siap, 'boleh_unduh' => $boleh,
        'terkunci' => $terkunci, 'rencana_ok' => $rencanaOk, 'kesanggupan' => $kes,
        'sisa_total' => $sisaTotal, 'nominal_total' => $nomTotal, 'dibayar_total' => $bayarTotal,
        'jumlah_belum' => $jumlahBelum, 'jumlah_tagihan' => count($rows), 'alasan' => $alasan,
        'diubah' => (string)($rec['diubah'] ?? ''),
    ];
}

/** profil kartu (kop + tanda tangan bendahara) utk render Kartu Kepulangan */
function kepulangan_profil(array $db): array {
    $p = $db['pengaturan'];
    return [
        'nama_pesantren' => (string)($p['nama_pesantren'] ?? ''),
        'alamat'         => (string)($p['alamat'] ?? ''),
        'kota'           => (string)($p['kota'] ?? ''),
        'logo'           => gambar_v((string)($p['logo'] ?? '')),
        'logo_teks'      => (string)($p['logo_teks'] ?? 'PP'),
        'bendahara'      => (string)($p['nama_bendahara'] ?? ''),
        'ttd_bendahara'  => gambar_v((string)($p['ttd_bendahara'] ?? '')),
        'mudir'          => (string)($p['nama_mudir'] ?? ''),
        'ttd_mudir'      => gambar_v((string)($p['ttd_mudir'] ?? '')),
        'cap'            => gambar_v((string)($p['cap'] ?? '')),
        'tahun_ajaran'   => (string)($p['tahun_ajaran'] ?? ''),
    ];
}

/** payload portal wali — juga dipakai GET p=kepulangan&sid= utk admin (preview/unduh kartu) */
function kepulangan_payload(array $db, array $sW, string $sid): array {
    $ev = kepulangan_eval($db, $sid);
    return [
        'santri' => [
            'id' => $sid, 'nis' => (string)($sW['nis'] ?? ''), 'nama' => (string)($sW['nama'] ?? ''),
            'kelas' => (string)($sW['kelas'] ?? ''), 'asrama' => (string)($sW['asrama'] ?? ''),
            'no_wa' => (string)($sW['no_wa'] ?? ''), 'status' => (string)($sW['status'] ?? ''),
        ],
        'profil'             => kepulangan_profil($db),
        'tanggal_kepulangan' => $ev['tanggal_kepulangan'],
        'hari_ini'           => $ev['hari_ini'],
        'lunas'              => $ev['lunas'],
        'siap'               => $ev['siap'],
        'boleh_unduh'        => $ev['boleh_unduh'],
        'terkunci'           => $ev['terkunci'],
        'rencana_ok'         => $ev['rencana_ok'],
        'kesanggupan'        => $ev['kesanggupan'],
        'alasan'             => $ev['alasan'],
        'tagihan'            => $ev['rows'],
        'jumlah_tagihan'     => $ev['jumlah_tagihan'],
        'jumlah_belum'       => $ev['jumlah_belum'],
        'nominal_total'      => $ev['nominal_total'],
        'dibayar_total'      => $ev['dibayar_total'],
        'sisa_total'         => $ev['sisa_total'],
        'diubah'             => $ev['diubah'],
    ];
}

if ($p === 'wali') {
    $subW = (string)($sub ?? 'ringkas');
    /* POST hanya untuk simpan Kartu Kepulangan (sub=kepulangan) — sub lain baca-saja */
    if ($method !== 'GET' && !($method === 'POST' && $subW === 'kepulangan')) { fail('Method tidak diizinkan', 405); }

    /* pilihan tahun informasi keuangan wali — baca file tahun terpilih tanpa
       mengubah tahun aktif global (hanya admin yang boleh mengganti tahun aktif).
       Harus SEBELUM pencarian santri: santri ikut tersimpan per tahun. */
    $taunW = (int)($_GET['tahun'] ?? 0);
    if ($taunW > 0 && $taunW !== db_tahun()) {
        if (!in_array($taunW, db_tahun_daftar(), true)) { fail('Tahun tidak tersedia', 400); }
        $db = db_baca($taunW);
    }

    if ($subW === 'tahun') {
        out(['tahun_aktif' => db_tahun(), 'tahun_daftar' => db_tahun_daftar()]);
    }

    if ($subW === 'santri-list') {
        if (!$PORTAL_SERVICE && $PERAN !== 'admin') { fail('Hanya admin atau layanan portal yang boleh mengakses daftar santri', 403); }
        $listS = [];
        foreach (($db['santri'] ?? []) as $rawS) {
            $sItem = santri_bersih($rawS, $db);
            $listS[] = [
                'id'     => (string)$sItem['id'],
                'nis'    => (string)$sItem['nis'],
                'nama'   => (string)$sItem['nama'],
                'kelas'  => (string)$sItem['kelas'],
                'asrama' => (string)$sItem['asrama'],
                'no_wa'  => (string)$sItem['no_wa'],
                'status' => (string)$sItem['status'],
            ];
        }
        usort($listS, function ($a, $b) { return strcmp($a['nama'], $b['nama']); });
        out([
            'tahun_aktif'  => db_tahun(),
            'tahun_daftar' => db_tahun_daftar(),
            'jumlah'       => count($listS),
            'list'         => $listS,
        ]);
    }

    $isWaliSession = (!$PORTAL_SERVICE && $PERAN === 'wali');
    $sidW = $isWaliSession ? (string)$SESI['santri_id'] : trim((string)($_GET['santri_id'] ?? ''));
    $nisW = $isWaliSession ? '' : trim((string)($_GET['nis'] ?? ''));

    if ($sidW === '' && $nisW === '' && $isWaliSession) { fail('Akun wali ini belum terhubung ke santri — hubungi pengurus pesantren', 400); }
    if ($sidW === '' && $nisW === '') { fail('Parameter santri_id atau nis wajib diisi', 400); }

    $rawW = null;
    if ($sidW !== '') {
        $rawW = find_by_id($db['santri'], $sidW);
    } elseif ($nisW !== '') {
        foreach (($db['santri'] ?? []) as $candS) {
            if (trim((string)($candS['nis'] ?? '')) === $nisW) {
                $rawW = $candS;
                $sidW = (string)$candS['id'];
                break;
            }
        }
    }
    if (!$rawW) { fail('Data santri tidak ditemukan', 404); }
    $sW    = santri_bersih($rawW, $db);
    $namaW = (string)$sW['nama'];

    $profil = auth_profil($db);

    /* ---------- ringkas beranda ---------- */
    if ($subW === 'ringkas') {
        $periode = db_periode_sekarang($db, $taunW > 0 ? $taunW : null);
        $saldo = [
            'uang_saku'    => saldo_kas_khusus_santri($db, 'Uang Saku', $sidW, $namaW),
            'tabungan'     => saldo_kas_khusus_santri($db, 'Tabungan', $sidW, $namaW),
            'tagihan_lain' => saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $sidW, $namaW),
        ];
        $saldo['total'] = $saldo['uang_saku'] + $saldo['tabungan'] + $saldo['tagihan_lain'];

        $bulan = []; $tunggak = [];
        $totBulan = 0.0; $bayarBulan = 0.0; $tunggakTot = 0.0; $sisaSemua = 0.0;
        foreach (($db['tagihan'] ?? []) as $tW) {
            if ((string)($tW['santri_id'] ?? '') !== $sidW) { continue; }
            $r = wali_tagihan_row($db, $tW);
            $sisaSemua += $r['sisa'];
            if ($r['periode'] === $periode) {
                $bulan[]    = $r;
                $totBulan  += $r['nominal'];
                $bayarBulan += $r['dibayar'];
            } elseif ($r['sisa'] > 0 && $r['periode'] < $periode) {
                $tunggak[]   = $r;
                $tunggakTot += $r['sisa'];
            }
        }
        usort($bulan, function ($a, $b) { return strcmp($a['label'], $b['label']); });
        usort($tunggak, function ($a, $b) {
            $c = strcmp($b['periode'], $a['periode']);
            return $c !== 0 ? $c : strcmp($a['label'], $b['label']);
        });

        out([
            'santri' => [
                'id' => $sidW, 'nis' => (string)$sW['nis'], 'nama' => $namaW,
                'kelas' => (string)$sW['kelas'], 'asrama' => (string)$sW['asrama'],
                'no_wa' => (string)$sW['no_wa'], 'status' => (string)$sW['status'],
            ],
            'profil'         => $profil,
            'periode'        => $periode,
            'saldo'          => $saldo,
            'tagihan_bulan'  => [
                'periode' => $periode, 'jumlah' => count($bulan),
                'total' => $totBulan, 'dibayar' => $bayarBulan, 'sisa' => max(0, $totBulan - $bayarBulan),
                'persen' => $totBulan > 0 ? (int)round($bayarBulan / $totBulan * 100) : 100,
                'rows'   => $bulan,
            ],
            'tunggakan'      => ['jumlah' => count($tunggak), 'total' => $tunggakTot, 'rows' => array_slice($tunggak, 0, 8)],
            'sisa_semua'     => $sisaSemua,
        ]);
    }

    /* ---------- kartu kepulangan: rencana bayar, angsur & surat kesanggupan ---------- */
    if ($subW === 'kepulangan') {
        if ($method === 'GET') { out(kepulangan_payload($db, $sW, $sidW)); }

        $actK    = (string)($body['act'] ?? '');
        $recLama = kepulangan_cari($db, $sidW);
        $recK    = $recLama ?: ['santri_id' => $sidW, 'rencana' => [], 'angsur' => [], 'kesanggupan' => null];
        if (!is_array($recK['rencana'] ?? null)) { $recK['rencana'] = []; }
        if (!is_array($recK['angsur'] ?? null))  { $recK['angsur']  = []; }
        $tagIdK = (string)($body['tagihan_id'] ?? '');
        $tagK   = $tagIdK !== '' ? find_by_id($db['tagihan'], $tagIdK) : null;
        $perluTagihan = in_array($actK, ['rencana', 'hapus-rencana', 'angsur', 'hapus-angsur'], true);
        if ($perluTagihan) {
            if (!$tagK || (string)($tagK['santri_id'] ?? '') !== $sidW) { fail('Tagihan tidak ditemukan', 404); }
            if (tagihan_sisa($db, $tagK) <= 0) {
                /* Tagihan Lain dengan saldo kas MINUS tetap boleh direncanakan —
                   utangnya tampil sbg tagihan belum lunas di kartu walau baris
                   tagihannya sudah "lunas" (sinkron saldo belum jalan) */
                $jnG    = find_by_id($db['jenis_tagihan'], (string)($tagK['jenis_id'] ?? ''));
                $isTlG  = $jnG && ((string)($jnG['key'] ?? '') === 'tagihan_lain'
                                || strtolower((string)($jnG['nama'] ?? '')) === 'tagihan lain');
                $saldoG = $isTlG ? saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $sidW, $namaW) : 0.0;
                if (!($isTlG && $saldoG < -0.01)) {
                    fail('Tagihan sudah lunas — tidak perlu rencana/angsur', 400);
                }
            }
        }

        $simpan = function () use (&$db, $sidW, &$recK) {
            $recK['diubah'] = date('c');
            kepulangan_tulis($db, $sidW, $recK);
            db_save($db);
        };

        if ($actK === 'rencana') {
            $tglK = kepulangan_cek_setelah($db, trim((string)($body['tanggal'] ?? '')), 'Tanggal rencana bayar');
            $recK['rencana'][$tagIdK] = $tglK;
            unset($recK['angsur'][$tagIdK]);          // rencana tunggal menggantikan angsur lama
            $simpan();
            out(kepulangan_payload($db, $sW, $sidW));
        }
        if ($actK === 'hapus-rencana') {
            if ($recLama) { unset($recK['rencana'][$tagIdK]); $simpan(); }
            out(kepulangan_payload($db, $sW, $sidW));
        }
        if ($actK === 'angsur') {
            $jnK = find_by_id($db['jenis_tagihan'], (string)($tagK['jenis_id'] ?? ''));
            if (!kepulangan_boleh_angsur($jnK ? (string)$jnK['nama'] : '')) {
                fail('Angsur hanya untuk tagihan: Administrasi Awal, Wakaf, Daftar Ulang, Bimbel', 400);
            }
            $sisaK  = tagihan_sisa($db, $tagK);
            $barisK = [];
            if (is_array($body['angsur'] ?? null) && $body['angsur']) {
                /* format baru: [{tanggal, nominal}] — jumlah nominal wajib = sisa tagihan */
                foreach ($body['angsur'] as $iK => $eK) {
                    if (!is_array($eK)) { fail('Data angsuran tidak valid', 400); }
                    $tgK = trim((string)($eK['tanggal'] ?? ''));
                    $nmK = (float)($eK['nominal'] ?? 0);
                    if ($tgK === '' && $nmK <= 0) { continue; }          // baris kosong diabaikan
                    if ($nmK <= 0) { fail('Nominal angsuran ke-' . ($iK + 1) . ' harus lebih dari 0', 400); }
                    $barisK[] = ['tanggal' => $tgK, 'nominal' => $nmK];
                }
            } elseif (is_array($body['tanggal'] ?? null)) {
                /* format lama: daftar tanggal saja — nominal dibagi rata dari sisa tagihan */
                $tglsK = array_values(array_unique(array_filter(array_map(function ($x) { return trim((string)$x); }, $body['tanggal']), function ($x) { return $x !== ''; })));
                $nK = count($tglsK);
                if ($nK > 36) { fail('Maksimal 36 angsuran', 400); }
                $perK = $nK > 0 ? $sisaK / $nK : 0.0;
                $sumK = 0.0;
                foreach ($tglsK as $iK => $tgK) {
                    $nmK = ($iK === $nK - 1) ? round($sisaK - $sumK, 2) : round($perK, 2);
                    if ($iK !== $nK - 1) { $sumK += $nmK; }
                    $barisK[] = ['tanggal' => $tgK, 'nominal' => $nmK];
                }
            }
            if (!$barisK || count($barisK) > 36) { fail('Isi angsuran (1–36 baris: tanggal + nominal)', 400); }
            $tglSeenK = [];
            foreach ($barisK as $iK => $bK) {
                $bK['tanggal'] = kepulangan_cek_setelah($db, $bK['tanggal'], 'Tanggal angsuran ke-' . ($iK + 1));
                if (isset($tglSeenK[$bK['tanggal']])) { fail('Tanggal angsuran tidak boleh kembar (' . $bK['tanggal'] . ')', 400); }
                $tglSeenK[$bK['tanggal']] = true;
                $barisK[$iK] = $bK;
            }
            $totalK = 0.0;
            foreach ($barisK as $bK) { $totalK += $bK['nominal']; }
            if (abs($totalK - $sisaK) > 0.5) {
                fail('Total nominal angsuran (' . rupiah($totalK) . ') harus sama dengan sisa tagihan (' . rupiah($sisaK) . ')', 400);
            }
            usort($barisK, function ($a, $b) { return strcmp($a['tanggal'], $b['tanggal']); });
            $recK['angsur'][$tagIdK] = $barisK;
            unset($recK['rencana'][$tagIdK]);          // angsur menggantikan rencana tunggal
            $simpan();
            out(kepulangan_payload($db, $sW, $sidW));
        }
        if ($actK === 'hapus-angsur') {
            if ($recLama) { unset($recK['angsur'][$tagIdK]); $simpan(); }
            out(kepulangan_payload($db, $sW, $sidW));
        }
        if ($actK === 'kesanggupan') {
            $batasK = kepulangan_cek_setelah($db, trim((string)($body['batas'] ?? '')), 'Tanggal batas kesanggupan');
            $recK['kesanggupan'] = [
                'batas'   => $batasK,
                'catatan' => mb_substr(trim((string)($body['catatan'] ?? '')), 0, 500),
                'dibuat'  => date('c'),
            ];
            $simpan();
            out(kepulangan_payload($db, $sW, $sidW));
        }
        if ($actK === 'hapus-kesanggupan') {
            if ($recLama) { $recK['kesanggupan'] = null; $simpan(); }
            out(kepulangan_payload($db, $sW, $sidW));
        }
        fail('Aksi tidak dikenal', 400);
    }

    /* ---------- daftar tagihan ---------- */
    if ($subW === 'tagihan') {
        $periodeF = trim((string)($_GET['periode'] ?? ''));
        $statusF  = trim((string)($_GET['status'] ?? ''));
        $semua = [];
        foreach (($db['tagihan'] ?? []) as $tW) {
            if ((string)($tW['santri_id'] ?? '') !== $sidW) { continue; }
            $semua[] = wali_tagihan_row($db, $tW, true);
        }
        /* rekap per periode (selalu utuh — dipakai pilihan filter) */
        $rekap = [];
        foreach ($semua as $rW) {
            $p = $rW['periode'];
            if (!isset($rekap[$p])) {
                $rekap[$p] = ['periode' => $p, 'jumlah' => 0, 'total' => 0.0, 'dibayar' => 0.0, 'sisa' => 0.0,
                              'lunas' => 0, 'belum' => 0, 'sebagian' => 0];
            }
            $rekap[$p]['jumlah']++;
            $rekap[$p]['total']   += $rW['nominal'];
            $rekap[$p]['dibayar'] += $rW['dibayar'];
            $rekap[$p]['sisa']    += $rW['sisa'];
            $rekap[$p][$rW['status']] = ($rekap[$p][$rW['status']] ?? 0) + 1;
        }
        $rekapList = array_values($rekap);
        usort($rekapList, function ($a, $b) { return strcmp($b['periode'], $a['periode']); });

        $rows = $semua;
        if ($periodeF !== '') { $rows = array_values(array_filter($rows, function ($r) use ($periodeF) { return $r['periode'] === $periodeF; })); }
        if ($statusF !== '' && $statusF !== 'semua') {
            $rows = array_values(array_filter($rows, function ($r) use ($statusF) { return $r['status'] === $statusF; }));
        }
        usort($rows, function ($a, $b) {
            $c = strcmp($b['periode'], $a['periode']);
            return $c !== 0 ? $c : strcmp($a['label'], $b['label']);
        });

        $tot = 0.0; $bayarTot = 0.0; $sisaTot = 0.0;
        foreach ($semua as $rW) { $tot += $rW['nominal']; $bayarTot += $rW['dibayar']; $sisaTot += $rW['sisa']; }

        out([
            'santri'       => ['id' => $sidW, 'nama' => $namaW, 'kelas' => (string)$sW['kelas']],
            'profil'       => $profil,
            'periode_aktif'=> db_periode_sekarang($db, $taunW > 0 ? $taunW : null),
            'filter'       => ['periode' => $periodeF, 'status' => $statusF],
            'rekap'        => $rekapList,
            'ringkas'      => ['jumlah' => count($semua), 'total' => $tot, 'dibayar' => $bayarTot, 'sisa' => $sisaTot],
            'jumlah'       => count($rows),
            'list'         => $rows,
        ]);
    }

    /* ---------- mutasi uang saku / tabungan / tagihan lain ---------- */
    if ($subW === 'mutasi') {
        $petaAkun = ['uang-saku' => 'Uang Saku', 'tabungan' => 'Tabungan', 'tagihan-lain' => 'Tagihan Lain-lain'];
        $kodeW = (string)($_GET['akun'] ?? 'uang-saku');
        $akunW = $petaAkun[$kodeW] ?? '';
        if ($akunW === '') { fail('Jenis mutasi tidak dikenal', 404); }
        $dariW   = trim((string)($_GET['dari'] ?? ''));
        $sampaiW = trim((string)($_GET['sampai'] ?? ''));
        $arahW   = trim((string)($_GET['arah'] ?? ''));
        $namaKey = lower(trim($namaW));

        $kumpul = [];
        foreach (($db['jurnal'] ?? []) as $ordW => $xW) {
            $arahX = ($xW['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            $cocok = ($arahX === 'masuk' && (string)($xW['akun'] ?? '') === $akunW)
                  || ($arahX === 'keluar' && (string)($xW['sumber_dana'] ?? '') === $akunW);
            if (!$cocok) { continue; }
            $sidX = trim((string)($xW['santri_id'] ?? ''));
            if ($sidX !== '') { if ($sidX !== $sidW) { continue; } }
            elseif (lower(trim((string)($xW['nama'] ?? ''))) !== $namaKey) { continue; }
            $kumpul[] = ['ord' => $ordW, 'j' => $xW, 'arah' => $arahX];
        }
        usort($kumpul, function ($a, $b) {
            $c = strcmp((string)$a['j']['tanggal'], (string)$b['j']['tanggal']);
            return $c !== 0 ? $c : ($a['ord'] <=> $b['ord']);
        });

        $jalan  = saldo_awal_kas_khusus_santri($db, $akunW, $sidW, $namaW);
        $awalW  = $jalan;
        $listW  = []; $masukW = 0.0; $keluarW = 0.0;
        foreach ($kumpul as $mW) {
            $xW = $mW['j'];
            $tg = (string)$xW['tanggal'];
            $n  = (float)$xW['nominal'];
            if ($dariW !== '' && $tg < $dariW) { $jalan += $mW['arah'] === 'masuk' ? $n : -$n; $awalW = $jalan; continue; }
            if ($sampaiW !== '' && $tg > $sampaiW) { continue; }
            $jalan += $mW['arah'] === 'masuk' ? $n : -$n;

            $akunX = (string)($xW['akun'] ?? '');
            if ($akunX === '' && $mW['arah'] === 'masuk') { $akunX = akun_dari_tagihan((string)($xW['tagihan_jenis'] ?? ''), $db); }
            $rowW = array_merge($xW, [
                'arah'          => $mW['arah'],
                'akun'          => $akunX,
                'label_tagihan' => jurnal_label_full($db, $xW),
                'saldo'         => $jalan,
            ]);
            if ($arahW !== '' && $arahW !== 'semua' && $rowW['arah'] !== $arahW) { continue; }
            if ($rowW['arah'] === 'masuk') { $masukW += $n; } else { $keluarW += $n; }
            $listW[] = $rowW;
        }

        out([
            'akun'         => $akunW,
            'kode'         => $kodeW,
            'santri'       => ['id' => $sidW, 'nama' => $namaW, 'kelas' => (string)$sW['kelas']],
            'profil'       => $profil,
            'saldo_awal'   => $awalW,
            'saldo_akhir'  => $jalan,
            'total_masuk'  => $masukW,
            'total_keluar' => $keluarW,
            'jumlah'       => count($listW),
            'list'         => $listW,
        ]);
    }

    fail('Sub-resources tidak dikenal (ringkas | tagihan | mutasi | kepulangan)', 404);
}

/* =========================================================
 * KARTU KEPULANGAN (ADMIN) — daftar status seluruh santri + preview/unduh kartu
 * GET p=kepulangan              daftar santri + status kepulangan (boleh_unduh = siap,
 *                               admin tidak terkunci tanggal kepulangan)
 * GET p=kepulangan&sid=<id>     payload 1 santri utk render/unduh kartu
 * ========================================================= */
if ($p === 'kepulangan') {
    if ($method !== 'GET') { fail('Method tidak diizinkan', 405); }

    $sidK = trim((string)($_GET['sid'] ?? ''));
    if ($sidK !== '') {
        $rawK = find_by_id($db['santri'], $sidK);
        if (!$rawK) { fail('Data santri tidak ditemukan', 404); }
        out(kepulangan_payload($db, santri_bersih($rawK, $db), $sidK));
    }

    $listK = [];
    foreach (($db['santri'] ?? []) as $rawK) {
        $sK = santri_bersih($rawK, $db);
        $ev = kepulangan_eval($db, (string)$sK['id']);
        $listK[] = [
            'santri' => [
                'id' => (string)$sK['id'], 'nis' => (string)$sK['nis'], 'nama' => (string)$sK['nama'],
                'kelas' => (string)$sK['kelas'], 'asrama' => (string)$sK['asrama'],
                'status' => (string)$sK['status'],
            ],
            'lunas'          => $ev['lunas'],
            'siap'           => $ev['siap'],
            'boleh_unduh'    => $ev['siap'],          /* admin: unduh tanpa terkunci tanggal */
            'terkunci'       => $ev['terkunci'],
            'rencana_ok'     => $ev['rencana_ok'],
            'kesanggupan'    => $ev['kesanggupan'],
            'jumlah_tagihan' => $ev['jumlah_tagihan'],
            'jumlah_belum'   => $ev['jumlah_belum'],
            'sisa_total'     => $ev['sisa_total'],
            'alasan'         => $ev['alasan'],
            'angsur_lewat'   => count(array_filter($ev['rows'], function ($r) { return !empty($r['angsur_lewat']); })),
        ];
    }
    usort($listK, function ($a, $b) { return strcmp($a['santri']['nama'], $b['santri']['nama']); });
    out([
        'tanggal_kepulangan' => kepulangan_tgl_kunci($db),
        'hari_ini'           => date('Y-m-d'),
        'jumlah'             => count($listK),
        'list'               => $listK,
    ]);
}

/* =========================================================
 * PENGATURAN
 * ========================================================= */
/** Simpan gambar base64 (data URI) ke assets/img/ — kembalikan path relatif.
    Tipe & ekstensi ditentukan dari ISI biner (bukan dari string mime di data URI),
    supaya SVG/BMP/HEIC yang salah ekstensi tidak ditulis sebagai .png (ikon rusak). */
function simpan_gambar(string $dataUri, string $namaFile): string {
    if ($dataUri === '') { return ''; }
    $koma = strpos($dataUri, ',');
    $bin  = base64_decode($koma !== false ? substr($dataUri, $koma + 1) : $dataUri, true);
    if ($bin === false || $bin === '') { fail('Data gambar tidak valid (bukan base64 yang benar)'); }
    if (strlen($bin) > 4 * 1024 * 1024) { fail('Ukuran gambar maksimal 4 MB'); }

    $info = @getimagesizefromstring($bin);
    if ($info === false || empty($info[2])) { fail('File bukan gambar yang valid — pakai PNG, JPG, GIF, WebP, atau BMP (foto HP berformat HEIC/AVIF harus diubah dulu)'); }
    $extMap = [
        IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_GIF => 'gif',
        IMAGETYPE_WEBP => 'webp', IMAGETYPE_BMP => 'bmp',
    ];
    if (defined('IMAGETYPE_AVIF')) { $extMap[IMAGETYPE_AVIF] = 'avif'; }
    if (!isset($extMap[$info[2]])) { fail('Format gambar tidak didukung — pakai PNG, JPG, GIF, WebP, atau BMP'); }
    $ext = $extMap[$info[2]];

    $dir = __DIR__ . '/assets/img';
    if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) { fail('Folder assets/img tidak bisa dibuat'); }

    /* tulis dulu, baru hapus yang lama — kalau tulis gagal logo lama tetap utuh */
    $path = $dir . '/' . $namaFile . '.' . $ext;
    $tmp  = $path . '.' . uniqid('', true) . '.tmp';
    if (@file_put_contents($tmp, $bin) === false) { fail('Gagal menyimpan gambar (folder assets/img tidak bisa ditulis)'); }
    if (!@rename($tmp, $path)) {
        if (@copy($tmp, $path) === false) { @unlink($tmp); fail('Gagal menyimpan gambar (folder assets/img tidak bisa ditulis)'); }
        @unlink($tmp);
    }
    foreach (['png', 'jpg', 'gif', 'webp', 'bmp', 'avif'] as $e) {
        $lama = $dir . '/' . $namaFile . '.' . $e;
        if ($lama !== $path && is_file($lama)) { @unlink($lama); }
    }
    return 'assets/img/' . $namaFile . '.' . $ext;
}

/** Simpan bukti jurnal (foto transfer / foto nota / tanda tangan penerima) — nama file mengikuti nomor voucher */
function bukti_simpan(string $dataUri, string $prefix, string $nomor): string {
    if ($dataUri === '') { return ''; }
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '_', $nomor);
    $path = simpan_gambar($dataUri, $prefix . '_' . ($safe !== '' ? $safe : 'tanpa-nomor'));
    global $db;
    gd_simpan_lokal($path, $db);          // ikut diarsipkan ke Google Drive
    return $path;
}
/** Hapus file bukti jurnal hanya bila tidak lagi dipakai jurnal lain */
function bukti_hapus(array $db, string $path): void {
    if ($path === '') { return; }
    foreach (($db['jurnal'] ?? []) as $x) {
        foreach (['bukti_transfer', 'bukti_nota', 'ttd_penerima'] as $f) {
            if ((string)($x[$f] ?? '') === $path) { return; }
        }
    }
    gd_hapus_arsip($path, gd_setelan($db));   // hapus juga salinan di Drive
    $f = __DIR__ . '/' . ltrim($path, '/');
    if (is_file($f)) { @unlink($f); }
}

/* =========================================================
 * LOGIN WHATSAPP BOT — state QR barcode & kode pairing (data/wa.json)
 * Dipakai bot eksternal (Baileys / whatsapp-web.js):
 *   POST p=wa {"act":"qr","qr":"..."}          -> QR baru / refresh
 *   POST p=wa {"act":"pair","no":"628.."}      -> aplikasi minta kode pairing (input nomor di Pengaturan)
 *   POST p=wa {"act":"kodepair","kode":"......"} -> bot mengirim kode resmi (requestPairingCode)
 *   POST p=wa {"act":"status","status":"login","no":"628.."}
 *   POST p=wa {"act":"logout"}                 -> reset sesi
 *   GET  p=wa                                  -> state utk ditampilkan di Pengaturan
 * ========================================================= */
/* =========================================================
 * WA BRIDGE — proxy status bridge (Node) dari server + antre rekap
 * GET  p=wa&act=bridge          → GET wa_bridge_url (header X-WA-Key) — server ke server
 * POST p=wa {act:'rekap', santri_ids[]|santri_id, semua} → antre pesan rekap tagihan
 * ========================================================= */

/** GET sederhana ke bridge — cURL bila tersedia, else stream allow_url_fopen */
function bridge_http_get(string $url, string $key): array {
    $url = trim($url);
    if ($url === '') { fail('URL Bridge belum diisi — isi dulu kolom URL Bridge'); }
    if (!preg_match('#^https?://#i', $url)) { fail('URL Bridge harus diawali http:// atau https://'); }
    $header = ['Accept: application/json'];
    if ($key !== '') { $header[] = 'X-WA-Key: ' . $key; }
    $t0   = microtime(true);
    $body = ''; $http = 0; $err = '';
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT         => 6,
            CURLOPT_CONNECTTIMEOUT  => 4,
            CURLOPT_HTTPHEADER      => $header,
            CURLOPT_FOLLOWLOCATION  => true,
            CURLOPT_MAXREDIRS       => 2,
        ]);
        $hasil = curl_exec($ch);
        $http  = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($hasil === false) { $err = curl_error($ch); } else { $body = (string)$hasil; }
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => [
            'method'        => 'GET',
            'header'        => implode("\r\n", $header),
            'timeout'       => 6,
            'ignore_errors' => true,
        ]]);
        $hasil = @file_get_contents($url, false, $ctx);
        if ($hasil === false) {
            $err = 'gagal terhubung ke bridge (URL salah / bot tidak berjalan / allow_url_fopen mati)';
        } else {
            $body = (string)$hasil;
            if (isset($http_response_header[0]) && preg_match('#HTTP/\S+\s+(\d{3})#', $http_response_header[0], $m)) {
                $http = (int)$m[1];
            }
        }
    }
    return ['http' => $http, 'body' => $body, 'error' => $err, 'rtt_ms' => (int)round((microtime(true) - $t0) * 1000)];
}

/** Sisa tagihan per santri — label + sisa (utk pesan rekap WhatsApp) */
function sisa_tagihan(array $db, string $sid): array {
    $bayarPer = [];
    foreach ($db['pembayaran'] as $pb) {
        $tid = (string)($pb['tagihan_id'] ?? '');
        if ($tid === '') { continue; }
        $bayarPer[$tid] = ($bayarPer[$tid] ?? 0.0) + (float)($pb['jumlah'] ?? 0);
    }
    $rows = []; $total = 0.0;
    foreach ($db['tagihan'] as $t) {
        if ((string)($t['santri_id'] ?? '') !== $sid) { continue; }
        $sisa = max(0.0, (float)($t['nominal'] ?? 0) - ($bayarPer[(string)$t['id']] ?? 0.0));
        if ($sisa <= 0) { continue; }
        $jn = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
        $rows[] = ['label' => tagihan_label($jn, (string)($t['periode'] ?? '')), 'sisa' => $sisa];
        $total += $sisa;
    }
    return ['rows' => $rows, 'total' => $total];
}

/** Teks pesan rekap tagihan utk WhatsApp wali */
function rekap_pesan(array $db, array $s, array $sisa): string {
    $bln = bulan_nama();
    $p   = explode('-', db_tanggal_sekarang($db));
    $tgl = (int)($p[2] ?? date('j')) . ' ' . $bln[(int)($p[1] ?? date('n')) - 1] . ' ' . ($p[0] ?? date('Y'));
    $kelas = (string)($s['kelas'] ?? '');
    $lines = ['Assalamualaikum Wr. Wb.'];
    $lines[] = 'Rekap tagihan ' . (string)($s['nama'] ?? '') . ($kelas !== '' ? ' (' . $kelas . ')' : '') . ' per ' . $tgl . ':';
    if (!$sisa['rows']) {
        $lines[] = 'Saat ini tidak ada tagihan yang belum lunas — semua tagihan LUNAS. Terima kasih.';
    } else {
        foreach ($sisa['rows'] as $r) { $lines[] = '• ' . $r['label'] . ' — ' . rupiah($r['sisa']); }
        $lines[] = 'Total sisa: ' . rupiah($sisa['total']);
    }
    $lines[] = 'Terima kasih.';
    $lines[] = '- ' . (string)($db['pengaturan']['nama_pesantren'] ?? '');
    return implode("\n", $lines);
}

if ($p === 'wa') {
    $fileWa = __DIR__ . '/data/wa.json';
    $state  = ['status' => 'logout', 'qr' => '', 'kode' => '', 'no' => '', 'mintakode' => 0, 'diperbarui' => ''];
    if (is_file($fileWa)) {
        $isi = json_decode((string)@file_get_contents($fileWa), true);
        if (is_array($isi)) { $state = array_merge($state, $isi); }
    }

    /* ---------- proxy status bridge (server → bridge, bukan dari browser) ---------- */
    if ($method === 'GET' && $act === 'bridge') {
        $r    = bridge_http_get((string)($db['pengaturan']['wa_bridge_url'] ?? ''), (string)($db['pengaturan']['wa_bridge_key'] ?? ''));
        $data = json_decode((string)$r['body'], true);
        out([
            'ok'      => $r['http'] >= 200 && $r['http'] < 300,
            'http'    => $r['http'],
            'rtt_ms'  => $r['rtt_ms'],
            'error'   => $r['error'],
            'data'    => is_array($data) ? $data : null,
            'teks'    => substr(preg_replace('/\s+/', ' ', strip_tags((string)$r['body'])), 0, 240),
        ]);
    }

    /* ---------- antre pesan rekap tagihan per santri ---------- */
    if ($method === 'POST' && (string)($body['act'] ?? '') === 'rekap') {
        $semua = !empty($body['semua']);
        $ids   = [];
        if (is_array($body['santri_ids'] ?? null)) {
            foreach ($body['santri_ids'] as $x) { $x = trim((string)$x); if ($x !== '') { $ids[] = $x; } }
        }
        if (!$ids) {
            $one = trim((string)($body['santri_id'] ?? ''));
            if ($one !== '') { $ids[] = $one; }
        }
        if ($semua) {
            $ids = [];
            foreach ($db['santri'] as $sX) { $ids[] = (string)$sX['id']; }
        }
        if (!$ids) { fail('Pilih santri dulu'); }

        $dibuat = 0; $lewat = 0;
        foreach (array_values(array_unique($ids)) as $sid) {
            $raw = find_by_id($db['santri'], $sid);
            if (!$raw) { $lewat++; continue; }
            $s  = santri_bersih($raw, $db);
            $hp = wa_format_hp((string)($s['no_wa'] ?? ''));
            if ($hp === '') { $lewat++; continue; }
            $sisa = sisa_tagihan($db, $sid);
            /* mode "Semua" hanya santri yang masih punya tagihan sisa */
            if ($semua && !$sisa['rows']) { $lewat++; continue; }
            $db['antre_wa'][] = [
                'id'        => uid($db, 'antre'),
                'tipe'      => 'rekap',
                'ref'       => $sid,
                'no_bkm'    => '',
                'nama'      => (string)$s['nama'],
                'no_hp'     => $hp,
                'pesan'     => rekap_pesan($db, $s, $sisa),
                'gambar'    => '',
                'status'    => 'antre',
                'percobaan' => 0,
                'dibuat'    => date('c'),
            ];
            $dibuat++;
        }
        db_save($db);
        out(['ok' => true, 'dibuat' => $dibuat, 'dilewati' => $lewat], 201);
    }

    if ($method === 'GET') {
        /* QR & kode pairing hanya utk admin login — pembaca tanpa sesi (poll bot) cukup
           melihat status/mintakode, sehingga QR tidak bisa dibajak pihak luar */
        if (!$SESI) { $state['qr'] = ''; $state['kode'] = ''; }
        out($state);
    }
    if ($method === 'POST') {
        $actW = (string)($body['act'] ?? '');
        if ($actW === 'qr') {
            $state['qr']     = (string)($body['qr'] ?? '');
            $state['status'] = $state['qr'] !== '' ? 'menunggu_scan' : 'logout';
            if ($state['qr'] === '') { $state['kode'] = ''; }
        } elseif ($actW === 'pair') {
            /* minta KODE PAIRING RESMI dari WhatsApp — diproses bot (Baileys requestPairingCode) */
            $no = preg_replace('/[^0-9]/', '', (string)($body['no'] ?? ''));
            if (strncmp($no, '0', 1) === 0) { $no = '62' . substr($no, 1); }
            elseif (strncmp($no, '8', 1) === 0) { $no = '62' . $no; }
            if (strlen($no) < 10 || strlen($no) > 15) { fail('Nomor telepon tidak valid (mis. 081234567890)'); }
            $state['no']        = $no;
            $state['mintakode'] = time();     // penanda permintaan — dibaca bot
            $state['kode']      = '';
            $state['status']    = 'meminta_kode';
        } elseif ($actW === 'kodepair') {
            /* kode resmi hasil requestPairingCode dari bot */
            $kode = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)($body['kode'] ?? '')));
            if (strlen($kode) < 4) { fail('Kode pairing tidak valid'); }
            $state['kode']      = $kode;
            $state['mintakode'] = 0;
            $state['status']    = 'kode_aktif';
        } elseif ($actW === 'status') {
            $state['status'] = (string)($body['status'] ?? $state['status']);
            if (array_key_exists('no', $body)) { $state['no'] = (string)$body['no']; }
            if (array_key_exists('qr', $body)) { $state['qr'] = (string)$body['qr']; }
        } elseif ($actW === 'logout') {
            $state = ['status' => 'logout', 'qr' => '', 'kode' => '', 'no' => '', 'diperbarui' => ''];
        } else {
            fail('act tidak dikenal (qr | kode | status | logout)');
        }
        $state['diperbarui'] = date('c');
        if (@file_put_contents($fileWa, json_encode($state, JSON_PRETTY_PRINT)) === false) {
            fail('Gagal menyimpan state WhatsApp (folder data tidak bisa ditulis)');
        }
        out($state);
    }
    fail('Method tidak diizinkan', 405);
}

if ($p === 'pengaturan') {
    if ($method === 'GET') { out(pengaturan_versi($db['pengaturan'])); }
    if ($method === 'PUT') {
        foreach (['nama_pesantren', 'alamat', 'kota', 'tahun_ajaran', 'logo_teks', 'nama_mudir', 'nama_bendahara', 'web', 'telp', 'wa_bridge_url', 'wa_bridge_key', 'tanggal_kepulangan'] as $k) {
            if (isset($body[$k])) { $db['pengaturan'][$k] = (string)$body[$k]; }
        }
        if (isset($body['saldo_awal'])) { $db['pengaturan']['saldo_awal'] = (float)$body['saldo_awal']; }
        /* sakelar on/off WA otomatis pengeluaran akun khusus (kirim ke wali) */
        if (array_key_exists('wa_keluar_otomatis', $body)) { $db['pengaturan']['wa_keluar_otomatis'] = (bool)$body['wa_keluar_otomatis']; }
        /* hapus gambar: kirim field gambar (logo, ttd_mudir, ttd_bendahara, cap, cover_*) = '' — upload tak pernah mengirim nilai kosong */
        foreach (array_merge(['logo', 'ttd_mudir', 'ttd_bendahara', 'cap'], cover_lap()) as $g) {
            if (array_key_exists($g, $body) && (string)$body[$g] === '' && (string)($db['pengaturan'][$g] ?? '') !== '') {
                $db['pengaturan'][$g] = '';
                foreach (['png', 'jpg', 'gif', 'webp', 'bmp', 'avif'] as $e) {
                    $f = __DIR__ . '/assets/img/' . $g . '.' . $e;
                    if (is_file($f)) { @unlink($f); }
                }
            }
        }
        /* upload gambar: logo, TTD mudir, TTD bendahara, cap & cover cetak-semua — global + per-laporan (data URI base64) */
        $uploads = ['logo_b64' => 'logo', 'ttd_mudir_b64' => 'ttd_mudir', 'ttd_bendahara_b64' => 'ttd_bendahara', 'cap_b64' => 'cap'];
        foreach (cover_lap() as $g) { $uploads[$g . '_b64'] = $g; }
        foreach ($uploads as $field => $namaFile) {
            if (isset($body[$field]) && is_string($body[$field]) && $body[$field] !== '') {
                $db['pengaturan'][$namaFile] = simpan_gambar($body[$field], $namaFile);
            }
        }
        db_save($db);
        out(pengaturan_versi($db['pengaturan']));
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * GOOGLE DRIVE (ARSIP GAMBAR KWITANSI & BUKTI JURNAL)
 * GET    p=gdrive                       status
 * POST   p=gdrive {act:'simpan', folder, cache_hari, aktif, base?}
 * POST   p=gdrive {act:'sa', json}       unggah kunci service account (JSON)
 * POST   p=gdrive {act:'uji'}            tes token + folder
 * POST   p=gdrive {act:'folder'}         daftar folder di root Drive
 * POST   p=gdrive {act:'pangkas'}        jalankan unggah + pangkas sekarang
 * ========================================================= */
if ($p === 'gdrive') {
    if ($PERAN !== 'admin') { fail('Hanya admin yang boleh mengatur Google Drive', 403); }

    if ($method === 'GET') { out(gd_status($db)); }

    if ($method === 'POST') {
        $actGd = (string)($body['act'] ?? '');

        if ($actGd === 'simpan') {
            $folderBaru = array_key_exists('folder', $body) ? trim((string)$body['folder']) : null;
            if ($folderBaru !== null) {
                $folderLama = trim((string)($db['pengaturan']['gdrive_folder'] ?? ''));
                if ($folderBaru !== $folderLama) {
                    /* id file di folder lama tak berlaku di folder baru — indeks dibuang
                       agar unggah ulang ke folder baru & pangkas tidak menghapus lokal
                       yang salinannya masih menempel di folder lama */
                    @unlink(GD_DATA . '/gdrive-index.json');
                }
                $db['pengaturan']['gdrive_folder'] = $folderBaru;
            }
            if (array_key_exists('cache_hari', $body)) { $db['pengaturan']['gdrive_cache_hari'] = max(0, (int)$body['cache_hari']); }
            if (array_key_exists('aktif', $body))      { $db['pengaturan']['gdrive_aktif'] = ((string)$body['aktif'] === '1' || $body['aktif'] === true) ? '1' : '0'; }
            if (array_key_exists('base', $body))       { $db['pengaturan']['gdrive_base'] = trim((string)$body['base']); }
            @unlink(GD_DATA . '/gdrive-token.json');   // setelan berubah → token lama dibuang
            db_save($db);
            out(gd_status($db));
        }

        if ($actGd === 'sa') {
            $r = gd_simpan_sa((string)($body['json'] ?? ''));
            if (!$r['ok']) { fail($r['err']); }
            out(['ok' => true, 'email' => $r['email']] + gd_status($db));
        }

        if ($actGd === 'uji') { out(gd_uji($db)); }

        if ($actGd === 'folder') { out(gd_daftar_folder($db)); }

        if ($actGd === 'pangkas') { out(gd_jalan($db, true)); }

        fail('Perintah tidak dikenal', 400);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * TAHUN AKTIF (dropdown pojok kanan atas) — data per tahun
 * GET    p=tahun              {aktif, daftar[], periode, tanggal}
 * POST   p=tahun {tahun}      ganti tahun aktif GLOBAL (admin)
 * ========================================================= */
if ($p === 'tahun') {
    if ($method === 'GET') {
        out([
            'aktif'   => db_tahun(),
            'daftar'  => db_tahun_daftar(),
            /* tahun yang punya file data — pilihan informasi keuangan wali */
            'ada'     => db_tahun_ada(),
            'periode' => db_periode_sekarang($db),
            'tanggal' => db_tanggal_sekarang($db),
            /* jam server (WIB) — browser memakainya utk chip jam & fallback tanggal
               supaya tidak ikut zona/jam perangkat yang bisa beda */
            'waktu'   => date('c'),
            /* true = tahun ini memakai saldo awal carry-over (2027 dst) →
               kolom saldo awal di Data Santri dihitung server, input disembunyikan */
            'carry'   => isset($db['saldo_awal_tahun']),
        ]);
    }
    if ($method === 'POST') {
        if ((string)$SESI['peran'] !== 'admin') { fail('Hanya admin yang boleh mengganti tahun aktif', 403); }
        $tahun = (int)($body['tahun'] ?? 0);
        if ($tahun < TAHUN_PERTAMA) { fail('Tahun tidak valid'); }
        if (!in_array($tahun, db_tahun_daftar(), true)) { fail('Tahun tidak tersedia'); }
        db_tahun_set($tahun);
        $db = db_load();   // muat ulang: tahun aktif baru + saldo awal carry-over
        /* tahun baru yang belum ada file-nya → tulis sekarang berisi salinan
           santri/kreditur/rekap insentif (tanpa dialog, langsung otomatis) */
        db_tahun_siapkan($tahun, $db);
        out([
            'aktif'   => db_tahun(),
            'daftar'  => db_tahun_daftar(),
            'ada'     => db_tahun_ada(),
            'periode' => db_periode_sekarang($db),
            'tanggal' => db_tanggal_sekarang($db),
            'waktu'   => date('c'),
            'carry'   => isset($db['saldo_awal_tahun']),
        ]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * KATEGORI
 * ========================================================= */
if ($p === 'kategori') {
    if ($method === 'GET') { out($db['kategori']); }
    if ($method === 'POST') {
        $nama  = trim((string)($body['nama'] ?? ''));
        $jenis = (string)($body['jenis'] ?? '');
        if ($nama === '' || !in_array($jenis, ['masuk', 'keluar'], true)) {
            fail('nama & jenis wajib diisi');
        }
        $k = [
            'id'    => uid($db, 'kategori'),
            'nama'  => $nama,
            'jenis' => $jenis,
            'warna' => (string)($body['warna'] ?? ($jenis === 'masuk' ? '#16a34a' : '#ef4444')),
        ];
        $db['kategori'][] = $k;
        db_save($db);
        out($k, 201);
    }
    if ($method === 'DELETE' && $id) {
        foreach ($db['transaksi'] as $t) {
            if (($t['kategori_id'] ?? '') === $id) { fail('Kategori dipakai transaksi, tidak bisa dihapus'); }
        }
        $db['kategori'] = array_values(array_filter($db['kategori'], function ($k) use ($id) { return $k['id'] !== $id; }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * AKUN PEMASUKAN / PENGELUARAN
 * GET                      → {pemasukan[], pengeluaran[], peta{}, sistem[], terikat[]}
 * POST {jenis,nama}        → tambah akun baru
 * PUT  {nama_lama,nama_baru} → ubah nama (cascade ke jurnal/pembagian/transaksi)
 * DELETE {nama}            → hapus akun (diblokir bila sistem/terikat/terpakai)
 * ========================================================= */
if ($p === 'akun') {
    /** Jumlah pemakaian sebuah nama akun di jurnal & pembagian */
    $akun_dipakai = function (array $db, string $nama): int {
        $n = 0;
        foreach ($db['jurnal'] as $j) {
            if ((string)($j['akun'] ?? '') === $nama || (string)($j['sumber_dana'] ?? '') === $nama) { $n++; }
        }
        foreach ($db['pembagian'] as $b) {
            if ((string)($b['akun'] ?? '') === $nama || (string)($b['sumber_dana'] ?? '') === $nama) { $n++; }
        }
        return $n;
    };
    /** Nama akun sudah ada (case-insensitive) di kedua daftar? */
    $akun_ada = function (array $db, string $nama): bool {
        foreach (array_merge(akun_pemasukan_list($db), akun_pengeluaran_list($db)) as $a) {
            if (strcasecmp($a, $nama) === 0) { return true; }
        }
        return false;
    };
    /** Cari rekaman db['akun'] utk sebuah nama tampilan (nama saat ini / nama asli bawaan) */
    $akun_rekaman = function (array $db, string $nama): ?array {
        foreach (($db['akun'] ?? []) as $a) {
            if (strcasecmp((string)($a['nama'] ?? ''), $nama) === 0) { return $a; }
            if ((string)($a['asli'] ?? '') !== '' && strcasecmp((string)$a['asli'], $nama) === 0) { return $a; }
        }
        return null;
    };
    /** Bangun ulang keterangan transaksi kas dari jurnal terkait (setelah rename akun) */
    $transaksi_ulang = function (array &$db, array $jurnalIds): void {
        foreach ($db['transaksi'] as $i => $t) {
            if (($t['ref_tipe'] ?? '') !== 'jurnal' || !isset($jurnalIds[(string)($t['ref'] ?? '')])) { continue; }
            $j = find_by_id($db['jurnal'], (string)$t['ref']);
            if (!$j) { continue; }
            if (($j['arah'] ?? 'masuk') === 'keluar') {
                $kt  = (string)($j['no_bkk'] ?? '') . ' • ' . (string)($j['akun'] ?? '') . ' ← ' . (string)($j['sumber_dana'] ?? '');
                $pnh = trim((string)($j['nama'] ?? ''));
                $ket = trim((string)($j['keterangan'] ?? ''));
                $db['transaksi'][$i]['keterangan'] = $kt . ($pnh !== '' ? ' • ' . $pnh : '') . ($ket !== '' ? ' • ' . $ket : '');
            } else {
                $lbl   = jurnal_label_full($db, $j);
                $pnh   = trim((string)($j['nama'] ?? ''));
                $ketR  = trim((string)($j['keterangan'] ?? ''));
                $db['transaksi'][$i]['keterangan'] = (string)($j['no_bkm'] ?? '') . ' • ' . $pnh . ($lbl !== '' ? ' • ' . $lbl : '') . ($ketR !== '' ? ' • ' . $ketR : '');
            }
        }
    };

    if ($method === 'GET') {
        $baru = [];
        $saldo = [];
        foreach (($db['akun'] ?? []) as $a) {
            if ((string)($a['asli'] ?? '') === '' && (bool)($a['aktif'] ?? true)) { $baru[] = (string)$a['nama']; }
            if ((bool)($a['aktif'] ?? true)) {
                $nA = trim((string)($a['nama'] ?? ''));
                if ($nA !== '' && array_key_exists('saldo_awal', $a)) { $saldo[$nA] = (float)$a['saldo_awal']; }
            }
        }
        out([
            'pemasukan'   => akun_pemasukan_list($db),
            'pengeluaran' => akun_pengeluaran_list($db),
            'peta'        => akun_peta($db),
            'sistem'      => akun_sistem(),
            'terikat'     => akun_terikat_tagihan(),
            'baru'        => $baru,
            'saldo'       => $saldo,
        ]);
    }

    /* ---- Tambah akun baru ---- */
    if ($method === 'POST' && ($act === null || $act === '')) {
        $jenis = (string)($body['jenis'] ?? '');
        $nama  = trim((string)($body['nama'] ?? ''));
        if ($jenis !== 'masuk' && $jenis !== 'keluar') { fail('Jenis akun tidak valid (masuk/keluar)'); }
        if ($nama === '') { fail('Nama akun wajib diisi'); }
        if (strlen($nama) > 180) { fail('Nama akun maksimal 60 karakter'); }
        if ($akun_ada($db, $nama)) { fail('Nama akun sudah dipakai'); }
        if (in_array($nama, akun_sistem(), true)) { fail('Nama akun sistem tidak bisa dipakai'); }
        $rec = [
            'id'     => uid($db, 'akun'),
            'jenis'  => $jenis,
            'nama'   => $nama,
            'asli'   => '',
            'aktif'  => true,
            'dibuat' => date('c'),
        ];
        if (array_key_exists('saldo_awal', $body)) { $rec['saldo_awal'] = (float)$body['saldo_awal']; }
        $db['akun'][] = $rec;
        db_save($db);
        out(['ok' => true, 'nama' => $nama, 'jenis' => $jenis,
             'pemasukan' => akun_pemasukan_list($db), 'pengeluaran' => akun_pengeluaran_list($db)], 201);
    }

    /* ---- Ubah nama akun dan/atau saldo awal ---- */
    if ($method === 'PUT') {
        $lama      = trim((string)($body['nama_lama'] ?? ''));
        $baru      = trim((string)($body['nama_baru'] ?? ''));
        $adaSaldo  = array_key_exists('saldo_awal', $body);
        $saldoBaru = $adaSaldo ? (float)$body['saldo_awal'] : 0.0;
        if ($lama === '') { fail('Nama lama wajib diisi'); }
        if ($baru === '' && !$adaSaldo) { fail('Nama baru & saldo awal wajib diisi'); }
        if (!$akun_ada($db, $lama)) { fail('Akun ' . $lama . ' tidak ditemukan', 404); }
        $gantiNama = ($baru !== '' && $baru !== $lama);
        if ($baru !== '' && !$gantiNama && !$adaSaldo) { fail('Nama baru berbeda dari nama lama'); }

        if ($gantiNama) {
            if (strlen($baru) > 180) { fail('Nama akun maksimal 60 karakter'); }
            if (in_array($lama, akun_sistem(), true)) { fail('Akun sistem (kas khusus) tidak bisa diubah namanya'); }
            if ($akun_ada($db, $baru)) { fail('Nama akun sudah dipakai'); }

            $rek = $akun_rekaman($db, $lama);
            if ($rek) {
                foreach ($db['akun'] as $i => $a) {
                    if ((string)($a['id'] ?? '') === (string)$rek['id'] && (string)$rek['id'] !== '') {
                        $db['akun'][$i]['nama'] = $baru;
                        $db['akun'][$i]['aktif'] = true;
                        break;
                    }
                }
            } else {
                /* bawaan yang belum pernah disentuh — buat rekaman rename */
                $jenisRek = in_array($lama, akun_pengeluaran_bawaan(), true) ? 'keluar' : 'masuk';
                $db['akun'][] = [
                    'id'     => uid($db, 'akun'),
                    'jenis'  => $jenisRek,
                    'nama'   => $baru,
                    'asli'   => $lama,
                    'aktif'  => true,
                    'dibuat' => date('c'),
                ];
            }

            /* cascade: jurnal (akun & sumber_dana), pembagian, lalu bangun ulang keterangan transaksi */
            $ids = [];
            foreach ($db['jurnal'] as $i => $j) {
                $ubah = false;
                if ((string)($j['akun'] ?? '') === $lama)        { $db['jurnal'][$i]['akun'] = $baru; $ubah = true; }
                if ((string)($j['sumber_dana'] ?? '') === $lama) { $db['jurnal'][$i]['sumber_dana'] = $baru; $ubah = true; }
                if ($ubah) { $ids[(string)$j['id']] = true; }
            }
            foreach ($db['pembagian'] as $i => $b) {
                if ((string)($b['akun'] ?? '') === $lama)        { $db['pembagian'][$i]['akun'] = $baru; }
                if ((string)($b['sumber_dana'] ?? '') === $lama) { $db['pembagian'][$i]['sumber_dana'] = $baru; }
            }
            $transaksi_ulang($db, $ids);
        }

        if ($adaSaldo) {
            /* saldo awal per akun — rekaman lazily dibuat utk bawaan yang belum punya rekaman */
            $kunci = $gantiNama ? $baru : $lama;
            $rekS  = $akun_rekaman($db, $kunci);
            if ($rekS && (string)($rekS['id'] ?? '') !== '') {
                foreach ($db['akun'] as $i => $a) {
                    if ((string)($a['id'] ?? '') === (string)$rekS['id']) { $db['akun'][$i]['saldo_awal'] = $saldoBaru; break; }
                }
            } else {
                $jenisRek = in_array($kunci, akun_pemasukan_list($db), true) ? 'masuk'
                          : (in_array($kunci, akun_pengeluaran_list($db), true) ? 'keluar' : 'masuk');
                $db['akun'][] = [
                    'id'         => uid($db, 'akun'),
                    'jenis'      => $jenisRek,
                    'nama'       => $kunci,
                    'asli'       => in_array($kunci, akun_pemasukan_bawaan(), true) || in_array($kunci, akun_pengeluaran_bawaan(), true) ? $kunci : '',
                    'aktif'      => true,
                    'saldo_awal' => $saldoBaru,
                    'dibuat'     => date('c'),
                ];
            }
        }

        db_save($db);
        out(['ok' => true, 'nama_lama' => $lama, 'nama_baru' => $gantiNama ? $baru : $lama, 'jurnal' => $gantiNama ? count($ids ?? []) : 0,
             'saldo_awal' => $adaSaldo ? $saldoBaru : null,
             'pemasukan' => akun_pemasukan_list($db), 'pengeluaran' => akun_pengeluaran_list($db), 'saldo' => (function () use ($db) {
                 $s = [];
                 foreach (($db['akun'] ?? []) as $a) {
                     if ((bool)($a['aktif'] ?? true)) {
                         $nA = trim((string)($a['nama'] ?? ''));
                         if ($nA !== '' && array_key_exists('saldo_awal', $a)) { $s[$nA] = (float)$a['saldo_awal']; }
                     }
                 }
                 return $s;
             })()]);
    }

    /* ---- Hapus akun ---- */
    if ($method === 'DELETE') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { $nama = trim((string)($_GET['nama'] ?? '')); }
        if ($nama === '') { fail('Nama akun wajib diisi'); }
        if (in_array($nama, akun_sistem(), true)) { fail('Akun sistem (kas khusus) tidak bisa dihapus'); }
        if (in_array($nama, akun_terikat_tagihan(), true)) { fail('Akun ini dipakai pemetaan tagihan iuran — tidak bisa dihapus'); }
        if (!$akun_ada($db, $nama)) { fail('Akun ' . $nama . ' tidak ditemukan', 404); }
        $dipakai = $akun_dipakai($db, $nama);
        if ($dipakai > 0) { fail('Akun masih dipakai ' . $dipakai . ' transaksi — tidak bisa dihapus'); }

        $rek = $akun_rekaman($db, $nama);
        if ($rek && (string)($rek['asli'] ?? '') !== '' && (string)$rek['id'] !== '') {
            /* bawaan pernah rename → tandai nonaktif agar tidak muncul lagi */
            foreach ($db['akun'] as $i => $a) {
                if ((string)$a['id'] === (string)$rek['id']) { $db['akun'][$i]['aktif'] = false; break; }
            }
        } elseif ($rek && (string)$rek['id'] !== '') {
            foreach ($db['akun'] as $i => $a) {
                if ((string)$a['id'] === (string)$rek['id']) { unset($db['akun'][$i]); }
            }
            $db['akun'] = array_values($db['akun']);
        } else {
            /* bawaan yang belum punya rekaman → tandai nonaktif dgn nama aslinya */
            $jenisRek = in_array($nama, akun_pengeluaran_bawaan(), true) ? 'keluar' : 'masuk';
            $db['akun'][] = [
                'id'     => uid($db, 'akun'),
                'jenis'  => $jenisRek,
                'nama'   => $nama,
                'asli'   => $nama,
                'aktif'  => false,
                'dibuat' => date('c'),
            ];
        }
        db_save($db);
        out(['ok' => true, 'nama' => $nama,
             'pemasukan' => akun_pemasukan_list($db), 'pengeluaran' => akun_pengeluaran_list($db)]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * SANTRI (kolom tagihan lengkap)
 * ========================================================= */
if ($p === 'santri') {
    /* ---------- Import Excel ---------- */
    if ($method === 'POST' && $act === 'import') {
        $rows      = isset($body['rows']) && is_array($body['rows']) ? $body['rows'] : [];
        $overwrite = (bool)($body['overwrite'] ?? true);
        if (!$rows) { fail('Tidak ada baris untuk diimport'); }
        $peta      = import_peta_header($db);
        $dibuat    = 0; $diperbarui = 0; $dilewati = 0; $kolomBaru = [];
        $noUrut    = count($db['santri']);
        $idsSinkron = [];

        foreach ($rows as $row) {
            if (!is_array($row)) { $dilewati++; continue; }
            $isi   = ['nama' => '', 'kelas' => '', 'no_wa' => '', 'nis' => ''];
            $tagih = []; $custom = []; $adaIsi = false;

            foreach ($row as $h => $v) {
                $nk = norm_header((string)$h);
                if ($nk === '') { continue; }
                if (!isset($peta[$nk])) {
                    // header baru -> jadikan kolom custom
                    $asli  = trim((string)$h);
                    $key   = uid($db, 'kolom_custom');
                    $db['kolom_custom'][] = ['key' => $key, 'nama' => $asli];
                    $peta[$nk] = $key;
                    $kolomBaru[] = $asli;
                }
                $target = $peta[$nk];
                if ($target === '__abaikan__') { continue; }

                if (in_array($target, ['nama', 'kelas', 'no_wa', 'nis'], true)) {
                    $t = trim((string)$v);
                    if ($t !== '') { $isi[$target] = $t; $adaIsi = true; }
                } else {
                    $n = angka_import($v);
                    if ($n !== null) { $tagih[$target] = $n; $adaIsi = true; }
                }
            }
            if ($isi['nama'] === '' || !$adaIsi) { $dilewati++; continue; }

            $idx = null;
            foreach ($db['santri'] as $i => $s) {
                if (lower(trim((string)$s['nama'])) === lower($isi['nama'])) { $idx = $i; break; }
            }

            if ($idx === null) {
                $noUrut++;
                $s = santri_bersih([
                    'id'     => uid($db, 'santri'),
                    'no'     => $noUrut,
                    'nis'    => $isi['nis'] !== '' ? $isi['nis'] : 'SAN' . str_pad((string)$db['counters']['santri'], 5, '0', STR_PAD_LEFT),
                    'nama'   => $isi['nama'],
                    'kelas'  => $isi['kelas'] !== '' ? $isi['kelas'] : '-',
                    'no_wa'  => $isi['no_wa'],
                    'status' => 'aktif',
                    'dibuat' => date('c'),
                ], $db);
                foreach ($tagih as $k => $v) {
                    if (isset($s[$k])) { $s[$k] = $v; } else { $s['custom'][$k] = $v; }
                }
                foreach ($custom as $k => $v) { $s['custom'][$k] = $v; }
                $db['santri'][] = $s;
                $dibuat++;
            } elseif ($overwrite) {
                $s = santri_bersih($db['santri'][$idx], $db);
                if ($isi['kelas'] !== '')  { $s['kelas'] = $isi['kelas']; }
                if ($isi['no_wa'] !== '')  { $s['no_wa'] = $isi['no_wa']; $s['telepon'] = $isi['no_wa']; }
                if ($isi['nis'] !== '')    { $s['nis'] = $isi['nis']; }
                foreach ($tagih as $k => $v) {
                    if (isset($s[$k])) { $s[$k] = $v; } else { $s['custom'][$k] = $v; }
                }
                foreach ($custom as $k => $v) { $s['custom'][$k] = $v; }
                $db['santri'][$idx] = $s;
                $idsSinkron[] = (string)$s['id'];   // saldo awal tagihan lain bisa berubah → tagihan TL ikut
                $diperbarui++;
            } else {
                $dilewati++;
            }
        }
        foreach (array_unique($idsSinkron) as $sidTl) { tagihan_lain_sinkron($db, $sidTl); }
        db_save($db);
        $pesan = $dibuat . ' santri baru, ' . $diperbarui . ' diperbarui';
        if ($kolomBaru) { $pesan .= ', ' . count($kolomBaru) . ' kolom baru (' . implode(', ', $kolomBaru) . ')'; }
        if ($dilewati)  { $pesan .= ', ' . $dilewati . ' baris dilewati'; }
        out(['ok' => true, 'dibuat' => $dibuat, 'diperbarui' => $diperbarui, 'dilewati' => $dilewati, 'kolom_baru' => $kolomBaru, 'pesan' => $pesan]);
    }

    if ($method === 'GET') {
        $q      = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $status = isset($_GET['status']) ? (string)$_GET['status'] : '';
        $kelas  = isset($_GET['kelas']) ? trim((string)$_GET['kelas']) : '';
        /* saldo berjalan kas khusus per santri — utk pemilihan pembagian & validasi kas keluar */
        $saldoUS  = saldo_kas_khusus_semua($db, 'Uang Saku');
        $saldoTab = saldo_kas_khusus_semua($db, 'Tabungan');
        $saldoLain= saldo_kas_khusus_semua($db, 'Tagihan Lain-lain');
        $out = []; $no = 0;
        foreach ($db['santri'] as $raw) {
            $no++;
            $s = santri_bersih($raw, $db);
            $s['no'] = $no;
            if ($q !== '' && stripos($s['nama'], $q) === false && stripos($s['nis'], $q) === false && stripos($s['no_wa'], $q) === false) { continue; }
            if ($status !== '' && $status !== 'semua' && $s['status'] !== $status) { continue; }
            if ($kelas !== '' && $kelas !== 'semua' && strcasecmp($s['kelas'], $kelas) !== 0) { continue; }
            $s['saldo_us']   = (float)($saldoUS[$s['id']] ?? 0);
            $s['saldo_tab']  = (float)($saldoTab[$s['id']] ?? 0);
            $s['saldo_lain'] = (float)($saldoLain[$s['id']] ?? 0);
            /* Tahun carry (2027 dst): saldo awal kas khusus dihitung server dari
               saldo akhir tahun sebelumnya — nilai tersimpan diabaikan supaya
               tampilan = angka yang benar. Tahun dasar tidak disentuh (sudah benar). */
            if (isset($db['saldo_awal_tahun'])) {
                $s['saldo_awal_us']   = saldo_awal_kas_khusus_santri($db, 'Uang Saku', $s['id'], $s['nama']);
                $s['saldo_awal_tab']  = saldo_awal_kas_khusus_santri($db, 'Tabungan', $s['id'], $s['nama']);
                $s['saldo_awal_lain'] = saldo_awal_kas_khusus_santri($db, 'Tagihan Lain-lain', $s['id'], $s['nama']);
            }
            /* saldo Tagihan Lain-lain MINUS = utang santri → ditampilkan sbg tagihan plus (positif) di Data Santri */
            $s['tagihan_lain'] = $s['saldo_lain'] < 0 ? abs($s['saldo_lain']) : 0.0;
            $s['total_tagihan'] = santri_total_tagihan($s, $db) + $s['tagihan_lain'];
            $out[] = $s;
        }
        usort($out, function ($a, $b) { return strcmp($a['nama'], $b['nama']); });
        out($out);
    }

    if ($method === 'POST') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { fail('Nama wajib diisi'); }
        $s = santri_bersih([
            'id'     => uid($db, 'santri'),
            'no'     => count($db['santri']) + 1,
            'nis'    => trim((string)($body['nis'] ?? '')) !== '' ? trim((string)$body['nis']) : 'SAN' . str_pad((string)$db['counters']['santri'], 5, '0', STR_PAD_LEFT),
            'nama'   => $nama,
            'kelas'  => (string)($body['kelas'] ?? '-'),
            'no_wa'  => (string)($body['no_wa'] ?? ($body['telepon'] ?? '')),
            'telepon'=> (string)($body['no_wa'] ?? ($body['telepon'] ?? '')),
            'status' => (string)($body['status'] ?? 'aktif'),
            'dibuat' => date('c'),
        ], $db);
        foreach (jenis_tagihan_list($db) as $k) {
            if (isset($body[$k['key']])) {
                $v = angka_import($body[$k['key']]);
                if ($v !== null) {
                    if (isset($s[$k['key']])) { $s[$k['key']] = $v; } else { $s['custom'][$k['key']] = $v; }
                }
            }
        }
        foreach (kas_khusus_kolom() as $k) {
            if (array_key_exists($k['key'], $body)) {
                $v = angka_import($body[$k['key']]);
                if ($v !== null) { $s[$k['key']] = $v; }
            }
        }
        if (isset($body['custom']) && is_array($body['custom'])) {
            foreach ($body['custom'] as $k => $v) {
                $n = angka_import($v);
                if ($n !== null) { $s['custom'][(string)$k] = $n; }
            }
        }
        $db['santri'][] = $s;
        db_save($db);
        out($s, 201);
    }

    if ($method === 'PUT' && $id) {
        $idx = null;
        foreach ($db['santri'] as $i => $x) { if ($x['id'] === $id) { $idx = $i; break; } }
        if ($idx === null) { fail('Santri tidak ditemukan', 404); }
        $s = santri_bersih($db['santri'][$idx], $db);
        foreach (['nama', 'kelas', 'no_wa', 'nis', 'status'] as $k) {
            if (isset($body[$k])) { $s[$k] = (string)$body[$k]; }
        }
        if (isset($body['no_wa'])) { $s['telepon'] = (string)$body['no_wa']; }
        foreach (jenis_tagihan_list($db) as $k) {
            if (array_key_exists($k['key'], $body)) {
                $v = angka_import($body[$k['key']]);
                if ($v !== null) {
                    if (isset($s[$k['key']])) { $s[$k['key']] = $v; } else { $s['custom'][$k['key']] = $v; }
                }
            }
        }
        foreach (kas_khusus_kolom() as $k) {
            if (array_key_exists($k['key'], $body)) {
                $v = angka_import($body[$k['key']]);
                if ($v !== null) { $s[$k['key']] = $v; }
            }
        }
        if (isset($body['custom']) && is_array($body['custom'])) {
            foreach ($body['custom'] as $k => $v) {
                $n = angka_import($v);
                if ($n !== null) { $s['custom'][(string)$k] = $n; }
            }
        }
        $db['santri'][$idx] = $s;   // simpan dulu — saldo awal kas khusus baru terbaca di bawah
        $utangTl = saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $s['id'], $s['nama']);
        $s['tagihan_lain'] = $utangTl < 0 ? abs($utangTl) : 0.0;
        $s['total_tagihan'] = santri_total_tagihan($s, $db) + $s['tagihan_lain'];
        /* Data Santri berubah → tagihan "Tagihan Lain" (salinan utang) ikut diselaraskan */
        $rTl = tagihan_lain_sinkron($db, $s['id']);
        db_save($db);
        $s['sinkron_tagihan_lain'] = $rTl;
        out($s);
    }

    if ($method === 'DELETE' && $id) {
        foreach ($db['tagihan'] as $t) {
            if (($t['santri_id'] ?? '') === $id) { fail('Santri memiliki riwayat tagihan, tidak bisa dihapus'); }
        }
        $db['santri'] = array_values(array_filter($db['santri'], function ($x) use ($id) { return $x['id'] !== $id; }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * KOLOM CUSTOM (Data Santri)
 * ========================================================= */
if ($p === 'kolom-custom') {
    if ($method === 'GET') { out($db['kolom_custom']); }
    if ($method === 'POST') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { fail('Nama kolom wajib diisi'); }
        foreach ($db['kolom_custom'] as $c) {
            if (strcasecmp($c['nama'], $nama) === 0) { fail('Nama kolom sudah ada'); }
        }
        foreach (tagihan_kolom() as $k) {
            if (strcasecmp($k['nama'], $nama) === 0) { fail('Nama kolom sudah dipakai kolom bawaan'); }
        }
        $c = ['key' => uid($db, 'kolom_custom'), 'nama' => $nama];
        $db['kolom_custom'][] = $c;
        db_save($db);
        out($c, 201);
    }
    if ($method === 'PUT' && $id) {
        foreach ($db['kolom_custom'] as $i => $c) {
            if ($c['key'] === $id) {
                $nama = trim((string)($body['nama'] ?? ''));
                if ($nama === '') { fail('Nama kolom wajib diisi'); }
                $db['kolom_custom'][$i]['nama'] = $nama;
                db_save($db);
                out($db['kolom_custom'][$i]);
            }
        }
        fail('Kolom tidak ditemukan', 404);
    }
    if ($method === 'DELETE' && $id) {
        $db['kolom_custom'] = array_values(array_filter($db['kolom_custom'], function ($c) use ($id) { return $c['key'] !== $id; }));
        foreach ($db['santri'] as $i => $s) {
            if (isset($s['custom'][$id])) { unset($db['santri'][$i]['custom'][$id]); }
        }
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * JURNAL PEMASUKAN
 * ========================================================= */
if ($p === 'jurnal') {
    if ($method === 'GET') {
        if ($act === 'next') {
            $arahNext   = isset($_GET['arah']) ? (string)$_GET['arah'] : 'masuk';
            $sumberNext = isset($_GET['sumber']) ? (string)$_GET['sumber'] : '';
            if ($arahNext === 'keluar') { out(['no_bkk' => bkk_nomor($db, false, $sumberNext)]); }
            out(['no_bkm' => bkm_nomor($db)]);
        }

        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $q      = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $jt     = isset($_GET['jenis_transaksi']) ? (string)$_GET['jenis_transaksi'] : '';
        $arah   = isset($_GET['arah']) ? (string)$_GET['arah'] : '';
        $list   = $db['jurnal'];
        if ($arah !== '' && $arah !== 'semua') {
            $list = array_values(array_filter($list, function ($x) use ($arah) {
                return (($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk') === $arah;
            }));
        }
        /* hak akses UPJ — kas keluar kas khusus (tetap terlihat utk sinkronisasi) + seluruh yang dicatat lewat halaman UPJ (sumber dana bebas) */
        if ($AKSES_UPJ) {
            $list = array_values(array_filter($list, function ($x) {
                return ($x['arah'] ?? 'masuk') === 'keluar'
                    && (in_array(trim((string)($x['sumber_dana'] ?? '')), kas_khusus_akun_list(), true)
                        || (string)($x['pencatat'] ?? '') === 'upj');
            }));
        }
        if ($dari !== '')   { $list = array_values(array_filter($list, function ($x) use ($dari) { return $x['tanggal'] >= $dari; })); }
        if ($sampai !== '') { $list = array_values(array_filter($list, function ($x) use ($sampai) { return $x['tanggal'] <= $sampai; })); }
        if ($jt !== '' && $jt !== 'semua') { $list = array_values(array_filter($list, function ($x) use ($jt) { return $x['jenis_transaksi'] === $jt; })); }
        if ($q !== '') {
            $list = array_values(array_filter($list, function ($x) use ($q) {
                foreach (['nama', 'no_bkm', 'no_bkk', 'akun', 'sumber_dana', 'keterangan'] as $fld) {
                    if (stripos((string)($x[$fld] ?? ''), $q) !== false) { return true; }
                }
                return false;
            }));
        }
        /* ringkasan utk kartu statistik Entry Jurnal — satu pass, tanpa mengirim seluruh baris */
        if ($act === 'stat') {
            $totalS = 0.0; $jumlahS = 0;
            $perS = ['Cas' => 0, 'BRI' => 0, 'BSI' => 0, 'BPD' => 0];
            foreach ($list as $xS) {
                $nS = (float)($xS['nominal'] ?? 0);
                $totalS += $nS;
                $jumlahS++;
                $jtS = (string)($xS['jenis_transaksi'] ?? 'Cas');
                if (isset($perS[$jtS])) { $perS[$jtS] += $nS; }
            }
            out(['total' => $totalS, 'jumlah' => $jumlahS, 'per' => $perS]);
        }
        $out = [];
        foreach ($list as $x) {
            $arahX = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            $akun  = (string)($x['akun'] ?? '');
            if ($akun === '' && $arahX === 'masuk') { $akun = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
            $out[] = array_merge($x, [
                'arah'          => $arahX,
                'akun'          => $akun,
                'label_tagihan' => jurnal_label_full($db, $x),
            ]);
        }
        usort($out, function ($a, $b) {
            $c = strcmp($b['tanggal'], $a['tanggal']);
            return $c !== 0 ? $c : strcmp((string)($b['id'] ?? ''), (string)($a['id'] ?? ''));
        });
        out($out);
    }

    if ($method === 'POST') {
        $arah   = (string)($body['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
        $tanggal = (string)($body['tanggal'] ?? '');
        $jt      = (string)($body['jenis_transaksi'] ?? '');
        /* pengguna UPJ: Jenis Transaksi selalu Cas — field disembunyikan di form */
        if ($AKSES_UPJ) { $jt = 'Cas'; }
        $nominal = angka_import($body['nominal'] ?? null);
        $akun    = trim((string)($body['akun'] ?? ''));
        $sumber  = trim((string)($body['sumber_dana'] ?? ''));
        $ket     = trim((string)($body['keterangan'] ?? ''));
        if ($tanggal === '') { fail('Tanggal wajib diisi'); }
        if (!in_array($jt, ['Cas', 'BRI', 'BSI', 'BPD'], true)) { fail('Jenis transaksi tidak valid'); }

        $items  = (isset($body['items']) && is_array($body['items'])) ? $body['items'] : [];
        $kaskus = (isset($body['kaskus']) && is_array($body['kaskus'])) ? $body['kaskus'] : [];

        /* ---- Multi: entry beberapa tagihan iuran + setoran kas khusus sekaligus ---- */
        if ($arah === 'masuk' && ($items || $kaskus)) {
            /* kas khusus bukan akun pembayaran tagihan iuran — buang sebagai fallback */
            if (in_array($akun, kas_khusus_akun_list(), true)) { $akun = ''; }
            if ($akun !== '' && !in_array($akun, akun_pemasukan_list($db), true)) { fail('Akun pemasukan tidak valid'); }
            $santriId = (string)($body['santri_id'] ?? '');
            $nama     = trim((string)($body['nama'] ?? ''));
            $kelas    = (string)($body['kelas'] ?? '');
            if ($santriId !== '') {
                $s = find_by_id($db['santri'], $santriId);
                if ($s) { $nama = $s['nama']; if ($kelas === '') { $kelas = $s['kelas']; } }
            }
            if ($nama === '') { fail('Nama wajib diisi'); }

            /* validasi setoran kas khusus — akun wajib dari daftar kas khusus, nominal > 0 */
            $kkSiap = [];
            foreach ($kaskus as $k) {
                $ka = is_array($k) ? trim((string)($k['akun'] ?? '')) : '';
                $kn = (is_array($k) && isset($k['nominal'])) ? (float)$k['nominal'] : 0;
                if (!in_array($ka, kas_khusus_akun_list(), true)) { fail('Akun kas khusus tidak valid'); }
                if ($kn <= 0) { fail('Nominal kas khusus harus > 0'); }
                $kkSiap[] = ['akun' => $ka, 'nominal' => $kn];
            }

            // validasi semua tagihan dulu — belum ada data ditulis
            $siap = [];
            foreach ($items as $it) {
                $tid = is_array($it) ? (string)($it['tagihan_id'] ?? '') : (string)$it;
                if ($tid === '') { continue; }
                $t = find_by_id($db['tagihan'], $tid);
                if (!$t) { fail('Tagihan tidak ditemukan (' . $tid . ')', 404); }
                if ($santriId !== '' && (string)$t['santri_id'] !== $santriId) { fail('Tagihan bukan milik santri yang dipilih'); }
                $sisa = tagihan_sisa($db, $t);
                if ($sisa <= 0) { fail('Tagihan sudah terbayar: ' . jurnal_label_full($db, ['tagihan_id' => $t['id']])); }
                /* nominal bayar boleh diedit (cicil) — kosong = sisa penuh */
                $bayar = $sisa;
                if (is_array($it) && array_key_exists('nominal', $it) && $it['nominal'] !== '' && $it['nominal'] !== null) {
                    $bayar = (float)$it['nominal'];
                    if ($bayar <= 0) { fail('Nominal pembayaran harus > 0'); }
                    if ($bayar > $sisa + 0.001) {
                        fail('Nominal melebihi sisa tagihan (' . rupiah($sisa) . ')');
                    }
                }
                foreach ($siap as $ada) { if ($ada['t']['id'] === $t['id']) { fail('Ada tagihan terpilih ganda'); } }
                $siap[] = ['t' => $t, 'sisa' => $sisa, 'bayar' => $bayar];
            }
            if (!$siap && !$kkSiap) { fail('Tidak ada tagihan atau setoran dipilih'); }

            $kat  = kategori_jurnal($db);
            $noBkm = bkm_nomor($db, true);   // satu entry multi-tagihan = SATU nomor BKM
            /* foto bukti transfer bank — dipakai utk kwitansi BKM */
            $buktiTransfer = bukti_simpan((string)($body['bukti_transfer_b64'] ?? ''), 'bukti_transfer', $noBkm);
            $buat = [];
            $tot  = 0.0;
            foreach ($siap as $row) {
                $t     = $row['t'];
                $sisa  = $row['sisa'];
                $bayar = $row['bayar'];   // nominal dibayar (bisa kurang dari sisa → cicil)
                $jn  = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
                $akunItem = akun_dari_jenis_iuran($jn ? (string)$jn['nama'] : '', $db);
                if ($akunItem === '') { $akunItem = $akun; }
                $label = jurnal_label_full($db, ['tagihan_id' => $t['id']]);

                $j = [
                    'id'              => uid($db, 'jurnal'),
                    'tanggal'         => $tanggal,
                    'no_bkm'          => $noBkm,
                    'arah'            => 'masuk',
                    'santri_id'       => $santriId,
                    'nama'            => $nama,
                    'kelas'           => $kelas !== '' ? $kelas : '-',
                    'jenis_transaksi' => $jt,
                    'tagihan_jenis'   => '',
                    'tagihan_id'      => $t['id'],
                    'akun'            => $akunItem,
                    'nominal'         => $bayar,
                    'keterangan'      => $ket,
                    'dibuat'          => date('c'),
                ];
                if ($buktiTransfer !== '') { $j['bukti_transfer'] = $buktiTransfer; }
                $db['jurnal'][] = $j;

                // catat pembayaran (terhubung ke jurnal ini) — sisa tagihan menyusut, status bisa 'sebagian'
                $db['pembayaran'][] = [
                    'id'         => uid($db, 'pembayaran'),
                    'tagihan_id' => $t['id'],
                    'tanggal'    => $tanggal,
                    'jumlah'     => $bayar,
                    'metode'     => $jt,
                    'petugas'    => '',
                    'keterangan' => $noBkm,
                    'jurnal_id'  => $j['id'],
                ];

                $db['transaksi'][] = [
                    'id'          => uid($db, 'transaksi'),
                    'tanggal'     => $tanggal,
                    'jenis'       => 'masuk',
                    'kategori_id' => $kat['id'],
                    'jumlah'      => $bayar,
                    'keterangan'  => $noBkm . ' • ' . $nama . ($label !== '' ? ' • ' . $label : '') . ($ket !== '' ? ' • ' . $ket : ''),
                    'ref'         => $j['id'],
                    'ref_tipe'    => 'jurnal',
                    'dibuat'      => date('c'),
                ];

                $j['label_tagihan'] = $label;
                $buat[] = $j;
                $tot   += $bayar;
            }

            /* setoran kas khusus — jurnal masuk tanpa tagihan (menambah saldo kas khusus santri) */
            $dibuatKk = 0;
            foreach ($kkSiap as $k) {
                $j = [
                    'id'              => uid($db, 'jurnal'),
                    'tanggal'         => $tanggal,
                    'no_bkm'          => $noBkm,
                    'arah'            => 'masuk',
                    'santri_id'       => $santriId,
                    'nama'            => $nama,
                    'kelas'           => $kelas !== '' ? $kelas : '-',
                    'jenis_transaksi' => $jt,
                    'tagihan_jenis'   => '',
                    'tagihan_id'      => '',
                    'akun'            => $k['akun'],
                    'nominal'         => $k['nominal'],
                    'keterangan'      => $ket,
                    'dibuat'          => date('c'),
                ];
                if ($buktiTransfer !== '') { $j['bukti_transfer'] = $buktiTransfer; }
                $db['jurnal'][] = $j;

                $db['transaksi'][] = [
                    'id'          => uid($db, 'transaksi'),
                    'tanggal'     => $tanggal,
                    'jenis'       => 'masuk',
                    'kategori_id' => $kat['id'],
                    'jumlah'      => $k['nominal'],
                    'keterangan'  => $noBkm . ' • ' . $nama . ' • Setor ' . $k['akun'] . ($ket !== '' ? ' • ' . $ket : ''),
                    'ref'         => $j['id'],
                    'ref_tipe'    => 'jurnal',
                    'dibuat'      => date('c'),
                ];

                $j['label_tagihan'] = '';
                $buat[] = $j;
                $tot   += $k['nominal'];
                $dibuatKk++;
            }
            /* baris sumber/akun Tagihan Lain-lain → tagihan TL santri diselaraskan dgn saldo terkini */
            foreach ($buat as $jrTl) { sinkron_tl_jurnal($db, $jrTl); }
            db_save($db);
            out(['ok' => true, 'dibuat' => count($buat) - $dibuatKk, 'dibuat_kk' => $dibuatKk, 'total' => $tot, 'jurnal' => $buat], 201);
        }

        if ($nominal === null || $nominal <= 0) { fail('Nominal harus > 0'); }

        if ($arah === 'masuk') {
            $santriId = (string)($body['santri_id'] ?? '');
            $nama     = trim((string)($body['nama'] ?? ''));
            $kelas    = (string)($body['kelas'] ?? '');
            if ($santriId !== '') {
                $s = find_by_id($db['santri'], $santriId);
                if ($s) { $nama = $s['nama']; if ($kelas === '') { $kelas = $s['kelas']; } }
            }
            if ($nama === '') { fail('Nama wajib diisi'); }

            $noBkm = trim((string)($body['no_bkm'] ?? ''));
            if ($noBkm === '') { $noBkm = bkm_nomor($db, true); }
            else { nomor_sinkron($db, $noBkm); }

            $tagihanKey = (string)($body['tagihan_jenis'] ?? '');
            $label      = jurnal_label_tagihan($db, $tagihanKey);
            if ($akun === '') { $akun = akun_dari_tagihan($tagihanKey, $db); }
            if ($akun !== '' && !in_array($akun, akun_pemasukan_list($db), true)) { fail('Akun pemasukan tidak valid'); }

            $j = [
                'id'              => uid($db, 'jurnal'),
                'tanggal'         => $tanggal,
                'no_bkm'          => $noBkm,
                'arah'            => 'masuk',
                'santri_id'       => $santriId,
                'nama'            => $nama,
                'kelas'           => $kelas !== '' ? $kelas : '-',
                'jenis_transaksi' => $jt,
                'tagihan_jenis'   => $tagihanKey,
                'akun'            => $akun,
                'nominal'         => $nominal,
                'keterangan'      => $ket,
                'dibuat'          => date('c'),
            ];
            $buktiTransfer = bukti_simpan((string)($body['bukti_transfer_b64'] ?? ''), 'bukti_transfer', $noBkm);
            if ($buktiTransfer !== '') { $j['bukti_transfer'] = $buktiTransfer; }
            $db['jurnal'][] = $j;

            $kat = kategori_jurnal($db);
            $kt  = $noBkm . ' • ' . $nama . ($label !== '' ? ' • ' . $label : '') . ($ket !== '' ? ' • ' . $ket : '');
            $db['transaksi'][] = [
                'id'          => uid($db, 'transaksi'),
                'tanggal'     => $tanggal,
                'jenis'       => 'masuk',
                'kategori_id' => $kat['id'],
                'jumlah'      => $nominal,
                'keterangan'  => $kt,
                'ref'         => $j['id'],
                'ref_tipe'    => 'jurnal',
                'dibuat'      => date('c'),
            ];
            sinkron_tl_jurnal($db, $j);
            db_save($db);
            $j['label_tagihan'] = $label;
            out($j, 201);
        }

        // ---- kas keluar ----
        if ($akun === '' || !in_array($akun, akun_pengeluaran_list($db), true)) { fail('Akun pengeluaran wajib dipilih'); }
        if ($sumber === '' || !in_array($sumber, akun_pemasukan_list($db), true)) { fail('Sumber dana (akun pemasukan) wajib dipilih'); }

        // penerima (santri) — opsional, dipakai mutasi uang saku / tabungan / tagihan lain
        $santriIdK = (string)($body['santri_id'] ?? '');
        $namaK     = trim((string)($body['nama'] ?? ''));
        $kelasK    = (string)($body['kelas'] ?? '');
        if ($santriIdK !== '') {
            $s = find_by_id($db['santri'], $santriIdK);
            if ($s) { $namaK = $s['nama']; if ($kelasK === '') { $kelasK = $s['kelas']; } }
        }

        // uang saku: saldo santri Rp 0 → tidak boleh ada jurnal kas keluar
        if ($sumber === 'Uang Saku' && ($santriIdK !== '' || $namaK !== '')) {
            $sisaUS = saldo_kas_khusus_santri($db, 'Uang Saku', $santriIdK, $namaK);
            if ($sisaUS <= 0) {
                fail('Saldo uang saku ' . ($namaK !== '' ? $namaK : 'santri') . ' Rp 0 — tidak bisa mencatat kas keluar uang saku');
            }
        }

        $noBkk = trim((string)($body['no_bkk'] ?? ''));
        if ($noBkk === '') { $noBkk = bkk_nomor($db, true, $sumber); }
        else { nomor_sinkron($db, $noBkk); }

        $j = [
            'id'              => uid($db, 'jurnal'),
            'tanggal'         => $tanggal,
            'no_bkk'          => $noBkk,
            'arah'            => 'keluar',
            'santri_id'       => $santriIdK,
            'nama'            => $namaK,
            'kelas'           => $kelasK !== '' ? $kelasK : '-',
            'jenis_transaksi' => $jt,
            'tagihan_jenis'   => '',
            'akun'            => $akun,
            'sumber_dana'     => $sumber,
            'nominal'         => $nominal,
            'keterangan'      => $ket,
            'dibayarkan'      => trim((string)($body['dibayarkan'] ?? '')),
            'dibuat'          => date('c'),
        ];
        /* foto bukti nota & tanda tangan penerima (bila tanpa nota) — utk kwitansi BKK */
        $nota = bukti_simpan((string)($body['bukti_nota_b64'] ?? ''), 'bukti_nota', $noBkk);
        $ttdP = bukti_simpan((string)($body['ttd_b64'] ?? ''), 'ttd_penerima', $noBkk);
        if ($nota !== '') { $j['bukti_nota'] = $nota; }
        if ($ttdP !== '') { $j['ttd_penerima'] = $ttdP; }
        if ($AKSES_UPJ) { $j['pencatat'] = 'upj'; }   // penanda: dicatat lewat halaman UPJ
        $db['jurnal'][] = $j;

        $kat = kategori_jurnal_keluar($db);
        $kt  = $noBkk . ' • ' . $akun . ' ← ' . $sumber . ($namaK !== '' ? ' • ' . $namaK : '') . ($ket !== '' ? ' • ' . $ket : '');
        $db['transaksi'][] = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tanggal,
            'jenis'       => 'keluar',
            'kategori_id' => $kat['id'],
            'jumlah'      => $nominal,
            'keterangan'  => $kt,
            'ref'         => $j['id'],
            'ref_tipe'    => 'jurnal',
            'dibuat'      => date('c'),
        ];
        $waAntre        = wa_antre_kas_keluar($db, $j);
        sinkron_tl_jurnal($db, $j);
        db_save($db);
        $j['wa_antre']  = $waAntre;
        out($j, 201);
    }

    if ($method === 'PUT' && $id) {
        $idx = null;
        foreach ($db['jurnal'] as $i => $x) { if ($x['id'] === $id) { $idx = $i; break; } }
        if ($idx === null) { fail('Jurnal tidak ditemukan', 404); }
        $j    = $db['jurnal'][$idx];
        $jLama = $j;          // utk sinkron tagihan TL bila santri/akun ikut berubah
        $arah = ($j['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';

        $tanggal = isset($body['tanggal']) ? (string)$body['tanggal'] : $j['tanggal'];
        $jt      = isset($body['jenis_transaksi']) ? (string)$body['jenis_transaksi'] : $j['jenis_transaksi'];
        if ($AKSES_UPJ) { $jt = 'Cas'; }   /* pengguna UPJ selalu Cas */
        $nominal = array_key_exists('nominal', $body) ? angka_import($body['nominal']) : (float)$j['nominal'];
        if ($tanggal === '') { fail('Tanggal wajib diisi'); }
        if (!in_array($jt, ['Cas', 'BRI', 'BSI', 'BPD'], true)) { fail('Jenis transaksi tidak valid'); }
        if ($nominal === null || $nominal <= 0) { fail('Nominal harus > 0'); }

        $nama = isset($body['nama']) ? trim((string)$body['nama']) : (string)$j['nama'];
        if ($arah === 'masuk' && $nama === '') { fail('Nama wajib diisi'); }

        $j['tanggal']         = $tanggal;
        $j['jenis_transaksi'] = $jt;
        $j['nominal']         = $nominal;
        $hapusLama = [];   // file bukti lama yang boleh dihapus (bila tak dipakai jurnal lain)

        if ($arah === 'masuk') {
            $j['nama'] = $nama;
            if (array_key_exists('no_bkm', $body))     { $j['no_bkm'] = trim((string)$body['no_bkm']) !== '' ? trim((string)$body['no_bkm']) : $j['no_bkm']; }
            nomor_sinkron($db, (string)$j['no_bkm']);
            if (array_key_exists('kelas', $body))      { $j['kelas'] = (string)$body['kelas']; }
            if (array_key_exists('santri_id', $body))  { $j['santri_id'] = (string)$body['santri_id']; }
            if (array_key_exists('tagihan_jenis', $body)) { $j['tagihan_jenis'] = (string)$body['tagihan_jenis']; }
            if (array_key_exists('akun', $body)) {
                $akun = trim((string)$body['akun']);
                if ($akun === '') { $akun = akun_dari_tagihan((string)($j['tagihan_jenis'] ?? ''), $db); }
                if ($akun !== '' && !in_array($akun, akun_pemasukan_list($db), true)) { fail('Akun pemasukan tidak valid'); }
                $j['akun'] = $akun;
            } elseif (array_key_exists('tagihan_jenis', $body)) {
                $j['akun'] = akun_dari_tagihan((string)$j['tagihan_jenis'], $db);
            }
            /* foto bukti transfer bank (untuk kwitansi BKM) */
            if (array_key_exists('bukti_transfer_b64', $body) && is_string($body['bukti_transfer_b64']) && $body['bukti_transfer_b64'] !== '') {
                $baru = bukti_simpan((string)$body['bukti_transfer_b64'], 'bukti_transfer', (string)$j['no_bkm']);
                $lama = (string)($j['bukti_transfer'] ?? '');
                if ($baru !== '' && $lama !== '' && $lama !== $baru) { $hapusLama[] = $lama; }
                if ($baru !== '') { $j['bukti_transfer'] = $baru; }
            }
            if (!empty($body['hapus_bukti_transfer'])) {
                $lama = (string)($j['bukti_transfer'] ?? '');
                if ($lama !== '') { $hapusLama[] = $lama; }
                unset($j['bukti_transfer']);
            }
        } else {
            $noBkkLama = (string)($jLama['no_bkk'] ?? '');
            if (array_key_exists('no_bkk', $body))    { $j['no_bkk'] = trim((string)$body['no_bkk']) !== '' ? trim((string)$body['no_bkk']) : $j['no_bkk']; }
            if (array_key_exists('akun', $body)) {
                $akun = trim((string)$body['akun']);
                if ($akun === '' || !in_array($akun, akun_pengeluaran_list($db), true)) { fail('Akun pengeluaran wajib dipilih'); }
                $j['akun'] = $akun;
            }
            if (array_key_exists('sumber_dana', $body)) {
                $sumber = trim((string)$body['sumber_dana']);
                if ($sumber === '' || !in_array($sumber, akun_pemasukan_list($db), true)) { fail('Sumber dana (akun pemasukan) wajib dipilih'); }
                $j['sumber_dana'] = $sumber;
            }
            /* sumber dana pindah antar seri BKK (kas khusus ↔ kas biasa) & nomor tidak diubah user
               → terbitkan nomor pada seri baru (nomor ketikan user tetap dihormati) */
            if (array_key_exists('sumber_dana', $body)
                && trim((string)$body['sumber_dana']) !== (string)($jLama['sumber_dana'] ?? '')
                && (string)$j['no_bkk'] === $noBkkLama
                && preg_match('#^BKK/(?:US/|TAB/|TL/)?\d{4}/\d+$#', $noBkkLama)
                && bkk_seri_dari_nomor($noBkkLama) !== bkk_seri((string)($j['sumber_dana'] ?? ''))) {
                $j['no_bkk'] = bkk_nomor($db, true, (string)($j['sumber_dana'] ?? ''));
            } else {
                nomor_sinkron($db, (string)$j['no_bkk']);
            }
            if (array_key_exists('nama', $body)) {
                $j['nama']      = trim((string)$body['nama']);
                $j['santri_id'] = array_key_exists('santri_id', $body) ? (string)$body['santri_id'] : (string)($j['santri_id'] ?? '');
                if ($j['santri_id'] !== '') {
                    $s = find_by_id($db['santri'], $j['santri_id']);
                    if ($s) { $j['nama'] = $s['nama']; $j['kelas'] = $s['kelas']; }
                }
                if (array_key_exists('kelas', $body) && trim((string)$body['kelas']) !== '') { $j['kelas'] = (string)$body['kelas']; }
            }
            /* foto bukti nota & tanda tangan penerima (bila tanpa nota) — utk kwitansi BKK */
            if (array_key_exists('bukti_nota_b64', $body) && is_string($body['bukti_nota_b64']) && $body['bukti_nota_b64'] !== '') {
                $baru = bukti_simpan((string)$body['bukti_nota_b64'], 'bukti_nota', (string)$j['no_bkk']);
                $lama = (string)($j['bukti_nota'] ?? '');
                if ($baru !== '' && $lama !== '' && $lama !== $baru) { $hapusLama[] = $lama; }
                if ($baru !== '') { $j['bukti_nota'] = $baru; }
            }
            if (array_key_exists('ttd_b64', $body) && is_string($body['ttd_b64']) && $body['ttd_b64'] !== '') {
                $baru = bukti_simpan((string)$body['ttd_b64'], 'ttd_penerima', (string)$j['no_bkk']);
                $lama = (string)($j['ttd_penerima'] ?? '');
                if ($baru !== '' && $lama !== '' && $lama !== $baru) { $hapusLama[] = $lama; }
                if ($baru !== '') { $j['ttd_penerima'] = $baru; }
            }
            if (!empty($body['hapus_bukti_nota'])) {
                $lama = (string)($j['bukti_nota'] ?? '');
                if ($lama !== '') { $hapusLama[] = $lama; }
                unset($j['bukti_nota']);
            }
            if (!empty($body['hapus_ttd_penerima'])) {
                $lama = (string)($j['ttd_penerima'] ?? '');
                if ($lama !== '') { $hapusLama[] = $lama; }
                unset($j['ttd_penerima']);
            }
            /* "Dibayarkan kepada" — teks manual, bukan diambil dari data santri */
            if (array_key_exists('dibayarkan', $body)) { $j['dibayarkan'] = trim((string)$body['dibayarkan']); }
        }
        if (array_key_exists('keterangan', $body)) { $j['keterangan'] = (string)$body['keterangan']; }
        $db['jurnal'][$idx] = $j;
        foreach (array_unique($hapusLama) as $pathLama) { bukti_hapus($db, $pathLama); }
        $label = jurnal_label_full($db, $j);

        // sinkronkan pembayaran iuran yang dibuat dari jurnal ini
        foreach ($db['pembayaran'] as $i => $pb) {
            if (($pb['jurnal_id'] ?? '') === $id) {
                $db['pembayaran'][$i]['tanggal'] = $tanggal;
                $db['pembayaran'][$i]['jumlah']  = $nominal;
            }
        }

        // sinkronkan transaksi kas terkait
        foreach ($db['transaksi'] as $i => $t) {
            if (($t['ref'] ?? '') === $id) {
                if ($arah === 'keluar') {
                    $no  = (string)($j['no_bkk'] ?? '');
                    $kt  = $no . ' • ' . (string)$j['akun'] . ' ← ' . (string)($j['sumber_dana'] ?? '');
                    $pnh = trim((string)($j['nama'] ?? ''));
                    $ket = trim((string)($j['keterangan'] ?? ''));
                    $db['transaksi'][$i]['keterangan'] = $kt . ($pnh !== '' ? ' • ' . $pnh : '') . ($ket !== '' ? ' • ' . $ket : '');
                } else {
                    $ketM = trim((string)($j['keterangan'] ?? ''));
                    $db['transaksi'][$i]['keterangan'] = $j['no_bkm'] . ' • ' . $nama . ($label !== '' ? ' • ' . $label : '') . ($ketM !== '' ? ' • ' . $ketM : '');
                }
                $db['transaksi'][$i]['tanggal'] = $tanggal;
                $db['transaksi'][$i]['jumlah']  = $nominal;
                break;
            }
        }
        /* info wali (kas khusus): bila pesannya masih antre, ganti dgn pesan terbaru */
        $pendingWa = wa_pending_kas($db, $id);
        if ($pendingWa) {
            foreach (array_reverse($pendingWa) as $pi) { unset($db['antre_wa'][$pi]); }
            $db['antre_wa'] = array_values($db['antre_wa']);
            wa_antre_kas_keluar($db, $j);
        }
        /* tagihan TL: baris lama & baru bisa sama-sama menyangkut akun Tagihan Lain-lain */
        sinkron_tl_jurnal($db, $jLama);
        sinkron_tl_jurnal($db, $j);
        db_save($db);
        $j['label_tagihan'] = $label;
        out($j);
    }

    if ($method === 'DELETE' && $id) {
        $j = find_by_id($db['jurnal'], $id);
        if (!$j) { fail('Jurnal tidak ditemukan', 404); }
        $db['jurnal']     = array_values(array_filter($db['jurnal'], function ($x) use ($id) { return $x['id'] !== $id; }));
        $db['transaksi']  = array_values(array_filter($db['transaksi'], function ($t) use ($id) {
            return !(($t['ref'] ?? '') === $id && ($t['ref_tipe'] ?? '') === 'jurnal');
        }));
        // pembayaran iuran yang dibuat dari jurnal ini ikut dibatalkan
        $db['pembayaran'] = array_values(array_filter($db['pembayaran'], function ($pb) use ($id) {
            return ($pb['jurnal_id'] ?? '') !== $id;
        }));
        // file bukti (foto transfer / nota / tanda tangan) ikut dihapus bila tak dipakai jurnal lain
        foreach (['bukti_transfer', 'bukti_nota', 'ttd_penerima'] as $fB) {
            bukti_hapus($db, (string)($j[$fB] ?? ''));
        }
        // antrean info wali utk jurnal ini ikut dibatalkan (belum terkirim)
        $pendingWa = wa_pending_kas($db, $id);
        foreach (array_reverse($pendingWa) as $pi) { unset($db['antre_wa'][$pi]); }
        if ($pendingWa) { $db['antre_wa'] = array_values($db['antre_wa']); }
        sinkron_tl_jurnal($db, $j);   // jurnal TL dihapus → saldo turun → tagihan TL diselaraskan
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * PEMBAGIAN UANG SAKU KUMULATIF — 1 tombol utk banyak santri
 * GET  p=pembagian                     riwayat batch (terbaru dulu)
 * GET  p=pembagian&id=..&act=pdf       unduh / regenerate PDF daftar pembagian
 * POST p=pembagian {tanggal, jenis_transaksi, kelompok, keterangan,
 *                   items:[{santri_id, nominal}]}
 *      -> SATU nomor BKK utk semua baris jurnal kas keluar, tersimpan sebagai
 *         file PDF (data/pembagian/<id>.pdf, format tabel spt cetak) +
 *         info transaksi diantre otomatis ke wali tiap santri
 * ========================================================= */
if ($p === 'pembagian') {

    if ($method === 'GET' && $id !== null && $act === 'pdf') {
        $b = find_by_id($db['pembagian'], (string)$id);
        if (!$b) { fail('Pembagian tidak ditemukan', 404); }
        $f = __DIR__ . '/data/pembagian/' . (string)$b['id'] . '.pdf';
        if (!is_file($f)) {                                   // file hilang — buat ulang dari record
            $isi = pdf_pembagian($b, $db['pengaturan']);
            $d   = dirname($f);
            if (!is_dir($d)) { @mkdir($d, 0775, true); }
            if (@file_put_contents($f, $isi) === false) { fail('Folder data/pembagian tidak bisa ditulis (permission 755/775)'); }
        }
        header('Content-Type: application/pdf');
        header('Content-Length: ' . filesize($f));
        header('Content-Disposition: inline; filename="Pembagian-Uang-Saku-' . preg_replace('/[^0-9-]/', '', (string)$b['tanggal']) . '.pdf"');
        readfile($f);
        exit;
    }

    if ($method === 'GET') {
        $list = [];
        foreach (array_reverse($db['pembagian']) as $b) {
            $list[] = [
                'id'        => (string)$b['id'],
                'no_bkk'    => (string)($b['no_bkk'] ?? ''),
                'tanggal'   => (string)($b['tanggal'] ?? ''),
                'kelompok'  => (string)($b['kelompok'] ?? ''),
                'keterangan'=> (string)($b['keterangan'] ?? ''),
                'jenis_transaksi' => (string)($b['jenis_transaksi'] ?? ''),
                'jumlah'    => count((array)($b['items'] ?? [])),
                'total'     => (float)($b['total'] ?? 0),
                'wa_antre'  => (int)($b['wa_antre'] ?? 0),
                'dibuat'    => (string)($b['dibuat'] ?? ''),
                'pdf'       => 'api.php?p=pembagian&id=' . urlencode((string)$b['id']) . '&act=pdf',
            ];
        }
        out(['list' => $list, 'jumlah' => count($list)]);
    }

    if ($method === 'POST') {
        $tanggal = trim((string)($body['tanggal'] ?? ''));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $tanggal)) { fail('Tanggal wajib diisi (format YYYY-MM-DD)'); }
        $jt = (string)($body['jenis_transaksi'] ?? 'Cas');
        if ($AKSES_UPJ) { $jt = 'Cas'; }   /* pengguna UPJ: field disembunyikan — selalu Cas */
        if (!in_array($jt, ['Cas', 'BRI', 'BSI', 'BPD'], true)) { fail('Jenis transaksi tidak valid'); }

        $sumber = trim((string)($body['sumber_dana'] ?? ''));
        if ($sumber === '') { $sumber = 'Uang Saku'; }
        elseif (!in_array($sumber, akun_pemasukan_list($db), true)) { fail('Sumber dana tidak valid'); }
        $akun = trim((string)($body['akun'] ?? ''));
        if ($akun === '') { $akun = 'Penarikan Uang Saku'; }
        elseif (!in_array($akun, akun_pengeluaran_list($db), true)) { fail('Akun pengeluaran tidak valid'); }

        $kelompok = (string)preg_replace('/[^A-Za-z0-9 \/\\\\-]/', '', trim((string)($body['kelompok'] ?? '')));
        if (strlen($kelompok) > 40) { $kelompok = substr($kelompok, 0, 40); }

        $itemsIn = is_array($body['items'] ?? null) ? $body['items'] : [];
        if (!$itemsIn) { fail('Belum ada santri dipilih'); }

        // validasi seluruh baris dulu — belum ada data yang ditulis
        $siap = []; $ada = []; $lewati = [];
        foreach ($itemsIn as $it) {
            if (!is_array($it)) { continue; }
            $sid = trim((string)($it['santri_id'] ?? ''));
            if ($sid === '') { continue; }
            $n = angka_import($it['nominal'] ?? null);
            if ($n === null || $n <= 0) { fail('Nominal pembagian harus > 0'); }
            if (isset($ada[$sid])) { fail('Ada santri terpilih ganda'); }
            $raw = find_by_id($db['santri'], $sid);
            if (!$raw) { fail('Santri tidak ditemukan (' . $sid . ')', 404); }
            $ada[$sid] = true;
            $s = santri_bersih($raw, $db);
            /* saldo 0 → tidak dibagikan; saldo kurang dari nominal → dibagikan sisa saldo terakhir */
            $sisa = saldo_kas_khusus_santri($db, $sumber, $sid, (string)$s['nama']);
            if ($sisa <= 0) { $lewati[] = (string)$s['nama']; continue; }
            if ($n > $sisa) { $n = $sisa; }
            $siap[] = ['s' => $s, 'nominal' => $n];
        }
        if (!$siap) {
            fail($lewati
                ? 'Semua santri terpilih saldo uang sakunya 0 — tidak ada yang bisa dibagikan'
                : 'Tidak ada santri dipilih');
        }

        $ket = trim((string)($body['keterangan'] ?? ''));
        if ($ket === '') {
            $pT = explode('-', $tanggal);
            $ket = $akun . ' ' . $pT[2] . ' - ' . $pT[1] . ' - ' . $pT[0];   // spt "Penarikan Uang Saku 02 - 11 - 2026"
        }

        $batchId = uid($db, 'pembagian');
        $noBkk   = bkk_nomor($db, true, $sumber);   // satu pembagian kumulatif = SATU nomor BKK (seri sumber dana)
        $kat     = kategori_jurnal_keluar($db);
        $baris = []; $rowsJ = []; $total = 0.0;
        foreach ($siap as $row) {
            $s = $row['s'];
            $j = [
                'id'              => uid($db, 'jurnal'),
                'tanggal'         => $tanggal,
                'no_bkk'          => $noBkk,
                'arah'            => 'keluar',
                'santri_id'       => (string)$s['id'],
                'nama'            => (string)$s['nama'],
                'kelas'           => (string)($s['kelas'] !== '' ? $s['kelas'] : '-'),
                'jenis_transaksi' => $jt,
                'tagihan_jenis'   => '',
                'akun'            => $akun,
                'sumber_dana'     => $sumber,
                'nominal'         => $row['nominal'],
                'keterangan'      => $ket,
                'dibayarkan'      => '',
                'pembagian'       => $batchId,
                'dibuat'          => date('c'),
            ];
            if ($AKSES_UPJ) { $j['pencatat'] = 'upj'; }   // penanda: dicatat lewat halaman UPJ
            $db['jurnal'][] = $j;
            $kt = $noBkk . ' • ' . $akun . ' ← ' . $sumber . ' • ' . $s['nama'] . ' • ' . $ket;
            $db['transaksi'][] = [
                'id'          => uid($db, 'transaksi'),
                'tanggal'     => $tanggal,
                'jenis'       => 'keluar',
                'kategori_id' => $kat['id'],
                'jumlah'      => $row['nominal'],
                'keterangan'  => $kt,
                'ref'         => $j['id'],
                'ref_tipe'    => 'jurnal',
                'dibuat'      => date('c'),
            ];
            $rowsJ[]  = $j;
            $baris[]  = [
                'santri_id' => (string)$s['id'],
                'nama'      => (string)$s['nama'],
                'kelas'     => (string)$s['kelas'],
                'kode'      => (string)($s['nis'] !== '' ? $s['nis'] : $s['no']),
                'nominal'   => $row['nominal'],
                'jurnal_id' => (string)$j['id'],
            ];
            $total += $row['nominal'];
        }

        // info otomatis ke wali — saldonya sudah mencakup seluruh baris pembagian ini
        $waA = 0; $waL = 0;
        foreach ($rowsJ as $jr) {
            if (wa_antre_kas_keluar($db, $jr)) { $waA++; } else { $waL++; }
        }

        $batch = [
            'id'        => $batchId,
            'no_bkk'    => $noBkk,
            'tanggal'   => $tanggal,
            'kelompok'  => $kelompok,
            'keterangan'=> $ket,
            'jenis_transaksi' => $jt,
            'akun'      => $akun,
            'sumber_dana'=> $sumber,
            'items'     => $baris,
            'total'     => $total,
            'wa_antre'  => $waA,
            'wa_lewat'  => $waL,
            'dibuat'    => date('c'),
        ];

        // simpan daftar pembagian sebagai file PDF
        $d = __DIR__ . '/data/pembagian';
        if (!is_dir($d)) { @mkdir($d, 0775, true); }
        $f = $d . '/' . $batchId . '.pdf';
        if (@file_put_contents($f, pdf_pembagian($batch, $db['pengaturan'])) === false) {
            fail('Folder data/pembagian tidak bisa ditulis (permission 755/775)');
        }

        $db['pembagian'][] = $batch;
        db_save($db);
        out([
            'ok' => true, 'id' => $batchId, 'no_bkk' => $noBkk,
            'dibuat' => count($baris), 'total' => $total, 'dilewati' => count($lewati),
            'wa_antre' => $waA, 'wa_lewat' => $waL,
            'pdf' => 'api.php?p=pembagian&id=' . urlencode($batchId) . '&act=pdf',
        ], 201);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * DATA GURU & KARYAWAN — sumber orang utk pembayaran gaji
 * GET    p=guru&q=&aktif=1           daftar guru (urut nama)
 * POST   p=guru {nama, jabatan, no_wa, gaji_pokok, gaji_pokok_vol, gaji_pokok_sat,
 *                gaji_pokok_sma, gaji_pokok_sma_vol,
 *                tunjangan, tunjangan_vol, tunjangan_sat, insentif_rinci[], insentif,
 *                potongan, potongan_vol, potongan_sat, aktif}
 * PUT    p=guru&id=GR-00001 {…}      ubah (hanya field yang dikirim)
 * DELETE p=guru&id=GR-00001          hapus — riwayat slip gaji lama tetap tersimpan
 * POST   p=guru&act=import           import Excel/CSV {rows[], overwrite} — header tak
 *          dikenal bernilai angka → jenis insentif auto-buat (spt import santri)
 * ========================================================= */
/** Angka nominal utk komponen gaji — kosong/negatif → 0 */
function gaji_angka($v): float {
    $n = angka_import($v);
    return ($n !== null && $n > 0) ? $n : 0.0;
}
/** Volume komponen gaji (mis. 30 juz, 12 jam) — kosong/negatif → 0, boleh desimal */
function gaji_vol($v): float {
    $n = angka_import($v);
    return ($n !== null && $n > 0) ? (float)$n : 0.0;
}
/** Satuan komponen gaji (juz, jam, bulan, …) — maks 30 karakter */
function gaji_sat($v): string {
    $s = preg_replace('/\s+/', ' ', trim((string)($v ?? '')));
    return substr($s, 0, 30);
}
/** Jumlah 1 komponen: volume > 0 → volume × nominal (nominal = tarif per satuan),
 *  selain itu nominal sudah berupa jumlah total (kompatibel data lama) */
function gaji_jumlah(float $nominal, float $vol): float {
    return $vol > 0 ? round($vol * $nominal) : $nominal;
}
/** Baris data guru dinormalkan utk respon API */
/** Kelompok guru — nilai bebas (kosong = tanpa kelompok), salah ejaan & nama lama diseragamkan */
function guru_kelompok($v): string {
    $s = trim((string)$v);
    if ($s === '') { return ''; }
    static $peta = ['smp' => 'SMP dan SMA', 'mts' => 'SMP dan SMA', 'sma' => 'SMP dan SMA', 'smp dan sma' => 'SMP dan SMA',
                    'kepondokan' => 'Kepondokan', 'ke pondokan' => 'Kepondokan', 'pondok' => 'Kepondokan',
                    'upj' => 'Karyawan', 'karyawan' => 'Karyawan', 'keryawan' => 'Karyawan',
                    'pengabdian' => 'Pengabdian', 'pengabdian guru' => 'Pengabdian'];
    return $peta[lower($s)] ?? $s;
}

function guru_bersih(array $g): array {
    $rinci = [];
    foreach ((is_array($g['insentif_rinci'] ?? null) ? $g['insentif_rinci'] : []) as $e) {
        $n = (float)($e['nominal'] ?? 0);
        if ($n <= 0) { continue; }
        $rinci[] = [
            'jenis_id' => (string)($e['jenis_id'] ?? ''),
            'nama'     => trim((string)($e['nama'] ?? '')),
            'nominal'  => $n,
            'volume'   => gaji_vol($e['volume'] ?? null),
            'satuan'   => gaji_sat($e['satuan'] ?? ''),
        ];
    }
    if (!$rinci && (float)($g['insentif'] ?? 0) > 0) {
        $rinci = rinci_dari_total((float)$g['insentif']);
    }
    return [
        'id'         => (string)($g['id'] ?? ''),
        'nama'       => trim((string)($g['nama'] ?? '')),
        'jabatan'    => trim((string)($g['jabatan'] ?? '')),
        'jabatan_2'  => trim((string)($g['jabatan_2'] ?? '')),
        'kelompok'   => guru_kelompok($g['kelompok'] ?? ''),
        'no_wa'      => trim((string)($g['no_wa'] ?? '')),
        'gaji_pokok' => (float)($g['gaji_pokok'] ?? 0),
        'gaji_pokok_vol' => gaji_vol($g['gaji_pokok_vol'] ?? null),
        'gaji_pokok_sat' => gaji_sat($g['gaji_pokok_sat'] ?? ''),
        'gaji_pokok_sma' => (float)($g['gaji_pokok_sma'] ?? 0),
        'gaji_pokok_sma_vol' => gaji_vol($g['gaji_pokok_sma_vol'] ?? null),
        'tunjangan'  => (float)($g['tunjangan'] ?? 0),
        'tunjangan_vol'  => gaji_vol($g['tunjangan_vol'] ?? null),
        'tunjangan_sat'  => gaji_sat($g['tunjangan_sat'] ?? ''),
        'insentif'   => $rinci ? rinci_total($rinci) : (float)($g['insentif'] ?? 0),
        'insentif_rinci' => $rinci,
        'potongan'   => (float)($g['potongan'] ?? 0),
        'potongan_vol'   => gaji_vol($g['potongan_vol'] ?? null),
        'potongan_sat'   => gaji_sat($g['potongan_sat'] ?? ''),
        'potongan_jenis' => trim((string)($g['potongan_jenis'] ?? '')),
        'aktif'      => (bool)($g['aktif'] ?? true),
        'dibuat'     => (string)($g['dibuat'] ?? ''),
        'ubah'       => (string)($g['ubah'] ?? ''),
    ];
}
/** Rincian insentif dinormalkan utk disimpan: buang baris tanpa nama / nominal ≤ 0,
 *  nama master jenis menang bila jenis_id dikenal — volume & satuan ikut disimpan */
function rinci_bersih($v, array $db): array {
    if (!is_array($v)) { return []; }
    $petaJenis = [];
    foreach (($db['jenis_insentif'] ?? []) as $j) { $petaJenis[(string)($j['id'] ?? '')] = (string)($j['nama'] ?? ''); }
    $out = [];
    foreach ($v as $e) {
        if (!is_array($e)) { continue; }
        $jid  = trim((string)($e['jenis_id'] ?? ''));
        $nama = trim((string)($e['nama'] ?? ''));
        if ($jid !== '' && isset($petaJenis[$jid])) { $nama = $petaJenis[$jid]; }
        $nom = gaji_angka($e['nominal'] ?? null);
        if ($nama === '' || $nom <= 0) { continue; }
        $out[] = [
            'jenis_id' => $jid,
            'nama'     => $nama,
            'nominal'  => $nom,
            'volume'   => gaji_vol($e['volume'] ?? null),
            'satuan'   => gaji_sat($e['satuan'] ?? ''),
        ];
    }
    return $out;
}
/** Total nominal seluruh rincian insentif — nominal jadi tarif bila volume > 0 */
function rinci_total(array $rinci): float {
    $t = 0.0;
    foreach ($rinci as $e) { $t += gaji_jumlah((float)($e['nominal'] ?? 0), (float)($e['volume'] ?? 0)); }
    return $t;
}
/** Rincian utk data lama / API lama yang hanya punya total insentif satu angka */
function rinci_dari_total(float $n): array {
    return $n > 0 ? [['jenis_id' => '', 'nama' => 'Insentif', 'nominal' => $n]] : [];
}
/** Sinkron baris kanvas → data guru — REKAP/KANVAS MENANG TOTAL: sel yang kosong
 *  ikut mengosongkan field guru. $denganIdentitas = kanvas Data Guru (No WA/Kelompok/
 *  Status ikut disimpan); false = Rekap Insentif (identitas tidak disentuh).
 *  Mengubah $db (upsert guru + jenis_insentif auto-buat) → db_save() sekali sesudahnya.
 *  $baris ikut diperbarui: tiap baris yang cocok mendapat id guru (baris rekap tersimpan
 *  ber-id → penyimpanan ulang cocok by id, tidak dobel walau namanya sudah diubah).
 *  Mengembalikan ['guru_baru', 'guru_diperbarui', 'dilewati', 'jenis_baru'] */
function baris_sync_guru(array &$db, array &$baris, bool $denganIdentitas): array {
    $dibuat = 0; $diperbarui = 0; $dilewati = 0; $jenisBaru = [];
    if (!isset($db['guru']) || !is_array($db['guru'])) { $db['guru'] = []; }
    if (!isset($db['jenis_insentif']) || !is_array($db['jenis_insentif'])) { $db['jenis_insentif'] = []; }

    /* kolom tetap → nama rincian (kolom selain pokok/tunjangan/i1–i4/potongan jadi rincian) */
    static $kolomRincian = [
        'musrif'  => 'Musrif/fah',
        'gurual'  => "Guru Al-Qur'an",
        'rapot'   => 'Rapot',
        'asat'    => 'ASAT',
        'didik'   => 'Pendidikan',
        'piket'   => 'Piket',
        'masaker' => 'Masa Kerja',
        'tamb'    => 'Tambahan',
        'kel'     => 'Keluarga',
        'ekstrak' => 'Ekstrak urikuler',
    ];
    $num = function (array $c, string $k): float {
        $v = $c[$k] ?? null;
        if (is_int($v) || is_float($v)) { return $v > 0 ? (float)$v : 0.0; }
        if (is_string($v)) { $n = angka_import($v); return ($n !== null && $n > 0) ? (float)$n : 0.0; }
        return 0.0;
    };
    $teks = function (array $c, string $k): string {
        $v = $c[$k] ?? null;
        if (is_string($v)) { return trim($v); }
        if (is_int($v) || is_float($v)) { return (string)$v; }
        return '';
    };
    $sentuh = [];

    foreach ($baris as $iB => $bX) {
        if (!is_array($bX)) { $dilewati++; continue; }
        $nama = trim((string)($bX['nama'] ?? ''));
        if ($nama === '') { $dilewati++; continue; }
        $c = (isset($bX['c']) && is_array($bX['c'])) ? $bX['c'] : [];

        /* pokok SMP & SMA disimpan TERPISAH (tidak digabung):
           vol > 0 → kolom = tarif per satuan + vol; vol = 0 → kolom sudah jumlah total */
        $pokok = $num($c, 'psms');       $pokokVol = $num($c, 'psmv');
        $pokokSma = $num($c, 'psas');    $pokokSmaVol = $num($c, 'psav');

        $jabatan   = $teks($c, 'jbt1n');
        $tunjangan = $num($c, 'jbt1j');   /* total — vol & satuan dikosongkan */
        $potongan  = $num($c, 'potn');
        $potonganJenis = $teks($c, 'potj');   /* Jenis potongan ikut tersinkron — sama persis Rekap ↔ Data Guru */

        /* rincian: kolom tetap → Kehadiran (vol+tarif) → Jabatan 2 → slot i1–i4 → sisa */
        $rinci = [];
        $tambahRinci = function (string $namaR, float $nom, float $vol) use (&$db, &$rinci, &$jenisBaru) {
            $namaR = trim($namaR);
            if ($namaR === '') { $namaR = 'Insentif'; }
            if ($nom <= 0) { return; }
            $vol = $vol > 0 ? $vol : 0.0;
            $jid = '';
            foreach (($db['jenis_insentif'] ?? []) as $jX) {
                if (lower((string)($jX['nama'] ?? '')) === lower($namaR)) { $jid = (string)($jX['id'] ?? ''); break; }
            }
            if ($jid === '') {
                $jid = uid($db, 'insentif_jenis');
                $db['jenis_insentif'][] = ['id' => $jid, 'nama' => $namaR, 'akun_pemasukan' => '', 'aktif' => true, 'dibuat' => date('c'), 'ubah' => ''];
                $jenisBaru[] = $namaR;
            }
            $rinci[] = ['jenis_id' => $jid, 'nama' => $namaR, 'nominal' => $nom, 'volume' => $vol, 'satuan' => ''];
        };
        foreach ($kolomRincian as $kKol => $namaR) { $tambahRinci($namaR, $num($c, $kKol), 0.0); }
        /* Kehadiran menyimpan Vol + Satuan (tarif) — syarat satuan > 0 */
        if ($num($c, 'khs') > 0) { $tambahRinci('Kehadiran', $num($c, 'khs'), $num($c, 'khv')); }
        /* Jabatan 2: nama kolom jadi nama rincian (kosong → 'Jabatan 2') */
        if ($num($c, 'jbt2j') > 0) { $tambahRinci($teks($c, 'jbt2n') !== '' ? $teks($c, 'jbt2n') : 'Jabatan 2', $num($c, 'jbt2j'), 0.0); }
        foreach ([1, 2, 3, 4] as $iS) {
            $tambahRinci($teks($c, 'i' . $iS . 'j'), $num($c, 'i' . $iS . 's'), $num($c, 'i' . $iS . 'v'));
        }
        foreach ((isset($bX['sisa']) && is_array($bX['sisa']) ? $bX['sisa'] : []) as $sX) {
            if (!is_array($sX)) { continue; }
            $tambahRinci((string)($sX['nama'] ?? ''), gaji_angka($sX['nominal'] ?? null), gaji_vol($sX['volume'] ?? null));
        }

        /* cocokkan baris → guru: id dulu, lalu nama (skip index tersentuh batch ini) */
        $idx = null;
        $idBaris = trim((string)($bX['id'] ?? ''));
        if ($idBaris !== '') {
            foreach ($db['guru'] as $iG => $gX) {
                if ((string)($gX['id'] ?? '') === $idBaris && !in_array($iG, $sentuh, true)) { $idx = $iG; break; }
            }
        }
        if ($idx === null) {
            $nl = lower($nama);
            foreach ($db['guru'] as $iG => $gX) {
                if (in_array($iG, $sentuh, true)) { continue; }
                if (lower(trim((string)($gX['nama'] ?? ''))) === $nl) { $idx = $iG; break; }
            }
        }

        /* Status (aktif) hanya bila kanvas membawa kolomnya & key-nya ada */
        $aktifBaru = null;
        if ($denganIdentitas && array_key_exists('aktif', $c)) {
            $aktifBaru = !in_array(lower($teks($c, 'aktif')), ['nonaktif', 'non aktif', '0', 'tidak', 'no', 'false', 'inactive'], true);
        }

        if ($idx === null) {
            $g = guru_bersih([
                'id'         => uid($db, 'guru'),
                'nama'       => $nama,
                'jabatan'    => $jabatan,
                'jabatan_2'  => $teks($c, 'jbt2n'),
                'kelompok'   => $denganIdentitas ? guru_kelompok($teks($c, 'kelompok')) : '',
                'no_wa'      => $denganIdentitas ? $teks($c, 'nowa') : '',
                'gaji_pokok' => $pokok,
                'gaji_pokok_vol' => $pokokVol,
                'gaji_pokok_sat' => '',
                'gaji_pokok_sma' => $pokokSma,
                'gaji_pokok_sma_vol' => $pokokSmaVol,
                'tunjangan'  => $tunjangan,
                'tunjangan_vol'  => 0.0,
                'tunjangan_sat'  => '',
                'insentif'   => rinci_total($rinci),
                'insentif_rinci' => $rinci,
                'potongan'   => $potongan,
                'potongan_vol'   => 0.0,
                'potongan_sat'   => '',
                'potongan_jenis' => $potonganJenis,
                'aktif'      => $aktifBaru === null ? true : $aktifBaru,
                'dibuat'     => date('c'),
                'ubah'       => '',
            ]);
            $db['guru'][] = $g;
            $sentuh[] = count($db['guru']) - 1;
            $dibuat++;
            $baris[$iB]['id'] = (string)($g['id'] ?? '');
        } else {
            $g = guru_bersih($db['guru'][$idx]);
            $g['nama'] = $nama;
            $g['jabatan'] = $jabatan;
            $g['jabatan_2'] = $teks($c, 'jbt2n');
            $g['gaji_pokok'] = $pokok;
            $g['gaji_pokok_vol'] = $pokokVol;
            $g['gaji_pokok_sma'] = $pokokSma;
            $g['gaji_pokok_sma_vol'] = $pokokSmaVol;
            /* gaji_pokok_sat tidak disentuh (data lama) */
            $g['tunjangan'] = $tunjangan;
            $g['tunjangan_vol'] = 0.0;
            $g['tunjangan_sat'] = '';
            $g['insentif'] = rinci_total($rinci);
            $g['insentif_rinci'] = $rinci;
            $g['potongan'] = $potongan;
            $g['potongan_vol'] = 0.0;
            $g['potongan_sat'] = '';
            $g['potongan_jenis'] = $potonganJenis;
            if ($denganIdentitas) {
                $g['kelompok'] = guru_kelompok($teks($c, 'kelompok'));
                $g['no_wa'] = $teks($c, 'nowa');
            }
            if ($aktifBaru !== null) { $g['aktif'] = $aktifBaru; }
            $g['ubah'] = date('c');
            $db['guru'][$idx] = $g;
            $sentuh[] = $idx;
            $diperbarui++;
            $baris[$iB]['id'] = (string)($g['id'] ?? '');
        }
    }

    return ['guru_baru' => $dibuat, 'guru_diperbarui' => $diperbarui, 'dilewati' => $dilewati, 'jenis_baru' => $jenisBaru];
}
/** Akun pemasukan satu jenis insentif — kosong / tak dikenal → fallback (sumber dana batch) */
function gaji_akun_jenis(array $db, string $jenisId, string $fallback): string {
    if ($jenisId === '') { return $fallback; }
    foreach (($db['jenis_insentif'] ?? []) as $jX) {
        if ((string)($jX['id'] ?? '') !== $jenisId) { continue; }
        $ak = trim((string)($jX['akun_pemasukan'] ?? ''));
        if ($ak === '' || !in_array($ak, akun_pemasukan_list($db), true)) { return $fallback; }
        return $ak;
    }
    return $fallback;
}

/** Folder slip gaji (JPG hasil render browser — dikirim ke guru via WhatsApp) */
function gaji_dir(): string {
    $d = __DIR__ . '/data/gaji';
    if (!is_dir($d)) { @mkdir($d, 0755, true); }
    return $d;
}
/** File slip gaji satu orang: <id-batch>#<id-guru> → GAJ-00001_GUR-00001.jpg */
function gaji_file(string $ref): string {
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '_', $ref);
    return gaji_dir() . '/' . $safe . '.jpg';
}

/* =========================================================
 * JENIS INSENTIF — daftar kolom dinamis utk form bayar gaji guru
 * GET    p=jenis-insentif             daftar semua → {list[]}
 * POST   p=jenis-insentif {nama, akun_pemasukan?}   tambah (duplikat → 409)
 * PUT    p=jenis-insentif&id=… {nama?, aktif?, akun_pemasukan?}   ubah
 *        akun_pemasukan = akun kas masuk yang ditarik saat bayar gaji
 *        (dipecah per akun di jurnal); kosong → ikut sumber dana batch
 * DELETE p=jenis-insentif&id=…        hapus — ditolak (409) bila masih
 *                                     dipakai rincian data guru (nonaktifkan saja)
 * Akses admin (diluar daftar publik/UPJ → otomatis 403 utk lainnya)
 * ========================================================= */
if ($p === 'jenis-insentif') {
    $listJ = isset($db['jenis_insentif']) && is_array($db['jenis_insentif']) ? $db['jenis_insentif'] : [];
    if ($method === 'GET') { out(['list' => $listJ, 'jumlah' => count($listJ)]); }

    if ($method === 'POST') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { fail('Nama jenis insentif wajib diisi'); }
        $akunP = trim((string)($body['akun_pemasukan'] ?? ''));
        if ($akunP !== '' && !in_array($akunP, akun_pemasukan_list($db), true)) { fail('Akun pemasukan tidak dikenal'); }
        foreach ($listJ as $jX) { if (lower((string)($jX['nama'] ?? '')) === lower($nama)) { fail('Jenis insentif sudah ada', 409); } }
        $rec = [
            'id'     => uid($db, 'insentif_jenis'),
            'nama'   => $nama,
            'akun_pemasukan' => $akunP,
            'aktif'  => true,
            'dibuat' => date('c'),
            'ubah'   => '',
        ];
        $db['jenis_insentif'][] = $rec;
        db_save($db);
        out(['ok' => true, 'jenis' => $rec, 'pesan' => 'Jenis insentif ditambahkan'], 201);
    }

    if ($method === 'PUT' && $id) {
        $idxJ = null;
        foreach (($db['jenis_insentif'] ?? []) as $iJ => $jX) { if ((string)($jX['id'] ?? '') === $id) { $idxJ = $iJ; break; } }
        if ($idxJ === null) { fail('Jenis insentif tidak ditemukan', 404); }
        if (array_key_exists('nama', $body)) {
            $nama = trim((string)$body['nama']);
            if ($nama === '') { fail('Nama jenis insentif wajib diisi'); }
            foreach ($db['jenis_insentif'] as $iJ2 => $jY) {
                if ($iJ2 !== $idxJ && lower((string)($jY['nama'] ?? '')) === lower($nama)) { fail('Jenis insentif sudah ada', 409); }
            }
            $db['jenis_insentif'][$idxJ]['nama'] = $nama;
            foreach ($db['guru'] as $iG => $gX) {
                if (isset($gX['insentif_rinci']) && is_array($gX['insentif_rinci'])) {
                    foreach ($gX['insentif_rinci'] as $iR => $rX) {
                        if ((string)($rX['jenis_id'] ?? '') === $id) {
                            $db['guru'][$iG]['insentif_rinci'][$iR]['nama'] = $nama;
                        }
                    }
                }
            }
        }
        if (array_key_exists('akun_pemasukan', $body)) {
            $akunP = trim((string)$body['akun_pemasukan']);
            if ($akunP !== '' && !in_array($akunP, akun_pemasukan_list($db), true)) { fail('Akun pemasukan tidak dikenal'); }
            $db['jenis_insentif'][$idxJ]['akun_pemasukan'] = $akunP;
        }
        if (array_key_exists('aktif', $body)) { $db['jenis_insentif'][$idxJ]['aktif'] = (bool)$body['aktif']; }
        $db['jenis_insentif'][$idxJ]['ubah'] = date('c');
        db_save($db);
        out(['ok' => true, 'jenis' => $db['jenis_insentif'][$idxJ], 'pesan' => 'Jenis insentif diperbarui']);
    }

    if ($method === 'DELETE' && $id) {
        $dipakai = 0;
        foreach (($db['guru'] ?? []) as $gX) {
            foreach ((is_array($gX['insentif_rinci'] ?? null) ? $gX['insentif_rinci'] : []) as $rX) {
                if ((string)($rX['jenis_id'] ?? '') === $id) { $dipakai++; break 2; }
            }
        }
        if ($dipakai > 0) { fail('Masih dipakai data guru — nonaktifkan saja (kotak Status) supaya nilai lama tidak hilang', 409); }
        $db['jenis_insentif'] = array_values(array_filter($db['jenis_insentif'], function ($jX) use ($id) { return (string)($jX['id'] ?? '') !== $id; }));
        db_save($db);
        out(['ok' => true, 'pesan' => 'Jenis insentif dihapus']);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * REKAP INSENTIF BULANAN — grid spreadsheet (canvas) di
 * tab Data Gaji → Rekap Insentif. Meniru format PDF
 * "Insentif November": 45 kolom (No, Nama, Pokok SMP/SMA
 * Vol-Satuan-Jumlah, Musrif/fah, Guru Al-Qur'an, Kehadiran,
 * Tunjangan, Jabatan 1/2, Keluarga, 4× Insentif lainnya,
 * Ekstrak urikuler, Potongan, Total Sebelum & Sesudah).
 * GET    p=insentif                   daftar ringkas periode → {list[]}
 * GET    p=insentif&id=INS-00001      satu rekap → {grid}
 * GET    p=insentif&periode=YYYY-MM   rekap per periode → {grid|null}
 * POST   p=insentif {periode, baris[]}   simpan/upsert per periode
 *        baris[] = {nama, c:{<kolom_id>: angka|teks}} — sel hasil
 *        hitung (Jumlah/Total) TIDAK disimpan, dihitung ulang di UI
 * DELETE p=insentif&id=…             hapus 1 periode
 * ========================================================= */
if ($p === 'insentif') {
    $listR = isset($db['insentif_rekap']) && is_array($db['insentif_rekap']) ? $db['insentif_rekap'] : [];

    if ($method === 'GET') {
        if ($id !== null && $id !== '') {
            foreach ($listR as $rX) { if ((string)($rX['id'] ?? '') === $id) { out(['grid' => $rX]); } }
            fail('Rekap insentif tidak ditemukan', 404);
        }
        $periodeQ = trim((string)($_GET['periode'] ?? ''));
        if ($periodeQ !== '') {
            foreach ($listR as $rX) { if ((string)($rX['periode'] ?? '') === $periodeQ) { out(['grid' => $rX]); } }
            out(['grid' => null]);
        }
        $ringkas = [];
        foreach ($listR as $rX) {
            $ringkas[] = [
                'id'       => (string)($rX['id'] ?? ''),
                'periode'  => (string)($rX['periode'] ?? ''),
                'jumlah'   => count(is_array($rX['baris'] ?? null) ? $rX['baris'] : []),
                'ubah'     => (string)($rX['ubah'] ?? $rX['dibuat'] ?? ''),
            ];
        }
        usort($ringkas, function ($a, $b) { return strcmp($b['periode'], $a['periode']); });
        out(['list' => $ringkas, 'jumlah' => count($ringkas)]);
    }

    if ($method === 'POST') {
        $periode = trim((string)($body['periode'] ?? ''));
        if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $periode)) { fail('Periode tidak valid — format YYYY-MM (mis. 2026-11)'); }
        $barisIn = isset($body['baris']) && is_array($body['baris']) ? $body['baris'] : null;
        if ($barisIn === null) { fail('Data baris tidak terbaca'); }
        if (count($barisIn) > 1000) { fail('Maksimal 1000 baris per periode'); }

        $baris = [];
        foreach ($barisIn as $bX) {
            if (!is_array($bX)) { continue; }
            $c = [];
            $cIn = (isset($bX['c']) && is_array($bX['c'])) ? $bX['c'] : [];
            foreach ($cIn as $kX => $vX) {
                $kX = (string)$kX;
                if (!preg_match('/^[a-z][a-z0-9_]{0,31}$/', $kX)) { continue; }
                if (is_int($vX) || is_float($vX)) { $c[$kX] = $vX + 0; }
                elseif (is_string($vX)) { $c[$kX] = mb_substr($vX, 0, 500); }
                elseif (is_bool($vX)) { $c[$kX] = $vX; }
                /* null / array / object → abaikan (kolom hasil hitung tidak dikirim UI) */
            }
            $baris[] = [
                'id'    => trim((string)($bX['id'] ?? '')),
                'nama'  => mb_substr(trim((string)($bX['nama'] ?? '')), 0, 200),
                'c'     => $c,
            ];
        }

        $sync = baris_sync_guru($db, $baris, false);

        $idxR = null;
        foreach ($listR as $iR => $rX) { if ((string)($rX['periode'] ?? '') === $periode) { $idxR = $iR; break; } }
        if ($idxR === null) {
            $db['insentif_rekap'][] = ['id' => uid($db, 'insentif_rekap'), 'periode' => $periode, 'baris' => [], 'dibuat' => date('c'), 'ubah' => ''];
            $idxR = count($db['insentif_rekap']) - 1;
        }
        $db['insentif_rekap'][$idxR]['baris'] = $baris;
        $db['insentif_rekap'][$idxR]['ubah']   = date('c');
        db_save($db);

        $pesan = 'Rekap insentif ' . $periode . ' disimpan (' . count($baris) . ' baris); '
               . $sync['guru_baru'] . ' guru dibuat, ' . $sync['guru_diperbarui'] . ' diperbarui';
        if ($sync['jenis_baru']) { $pesan .= ', ' . count($sync['jenis_baru']) . ' jenis baru (' . implode(', ', $sync['jenis_baru']) . ')'; }
        if ($sync['dilewati'])   { $pesan .= ', ' . $sync['dilewati'] . ' baris tanpa nama dilewati'; }
        out(['ok' => true, 'grid' => $db['insentif_rekap'][$idxR], 'pesan' => $pesan,
             'guru_baru' => $sync['guru_baru'], 'guru_diperbarui' => $sync['guru_diperbarui'],
             'jenis_baru' => $sync['jenis_baru'], 'dilewati' => $sync['dilewati']]);
    }

    if ($method === 'DELETE' && $id) {
        $sebelum = count($db['insentif_rekap'] ?? []);
        $db['insentif_rekap'] = array_values(array_filter($db['insentif_rekap'] ?? [], function ($rX) use ($id) { return (string)($rX['id'] ?? '') !== $id; }));
        if (count($db['insentif_rekap']) === $sebelum) { fail('Rekap insentif tidak ditemukan', 404); }
        db_save($db);
        out(['ok' => true, 'pesan' => 'Rekap insentif dihapus']);
    }
    fail('Method tidak diizinkan', 405);
}

if ($p === 'guru') {
    /* ---------- Import Excel/CSV guru + jenis insentif kolom (seperti import santri, overwrite+centang) ---------- */
    if ($method === 'POST' && $act === 'import') {
        $rows      = isset($body['rows']) && is_array($body['rows']) ? $body['rows'] : [];
        $overwrite = (bool)($body['overwrite'] ?? true);
        if (!$rows) { fail('Tidak ada baris untuk diimport'); }
        $peta = [
            'nama'          => 'nama', 'nama lengkap' => 'nama', 'nama guru' => 'nama', 'guru' => 'nama',
            'jabatan'       => 'jabatan', 'posisi' => 'jabatan',
            'kelompok'      => 'kelompok', 'kelompok guru' => 'kelompok', 'group' => 'kelompok', 'grup' => 'kelompok',
            'no wa'         => 'no_wa', 'nowa' => 'no_wa', 'nomor wa' => 'no_wa', 'whatsapp' => 'no_wa',
            'no whatsapp'   => 'no_wa', 'wa' => 'no_wa', 'no hp' => 'no_wa', 'no hp1' => 'no_wa',
            'gaji pokok'    => 'gaji_pokok', 'pokok' => 'gaji_pokok', 'gaji' => 'gaji_pokok',
            'gaji pokok smp' => 'gaji_pokok', 'pokok smp' => 'gaji_pokok',
            'gaji pokok sma' => 'gaji_pokok_sma', 'pokok sma' => 'gaji_pokok_sma',
            'tunjangan'     => 'tunjangan',
            'potongan'      => 'potongan', 'potongan gaji' => 'potongan',
            'jenis potongan' => 'potongan_jenis', 'potongan jenis' => 'potongan_jenis',
            'volume'        => 'gaji_pokok_vol', 'vol' => 'gaji_pokok_vol',
            'volume pokok'  => 'gaji_pokok_vol', 'vol pokok' => 'gaji_pokok_vol',
            'volume pokok smp' => 'gaji_pokok_vol', 'vol pokok smp' => 'gaji_pokok_vol',
            'volume pokok sma' => 'gaji_pokok_sma_vol', 'vol pokok sma' => 'gaji_pokok_sma_vol',
            'satuan'        => 'gaji_pokok_sat', 'sat' => 'gaji_pokok_sat',
            'satuan pokok'  => 'gaji_pokok_sat', 'sat pokok' => 'gaji_pokok_sat',
            'volume tunjangan' => 'tunjangan_vol', 'satuan tunjangan' => 'tunjangan_sat',
            'volume potongan'  => 'potongan_vol',  'satuan potongan'  => 'potongan_sat',
            'aktif'         => 'aktif', 'status' => 'aktif',
            'no'            => '__abaikan__', 'nomor' => '__abaikan__', 'no urut' => '__abaikan__',
            'urut'          => '__abaikan__', 'urutan' => '__abaikan__',
            'total'         => '__abaikan__', 'jumlah' => '__abaikan__', 'nis' => '__abaikan__',
        ];
        $dibuat = 0; $diperbarui = 0; $dilewati = 0; $jenisBaru = [];

        foreach ($rows as $row) {
            if (!is_array($row)) { $dilewati++; continue; }
            $isi = ['nama' => '', 'jabatan' => '', 'kelompok' => '', 'no_wa' => '', 'gaji_pokok_sat' => '', 'tunjangan_sat' => '', 'potongan_sat' => '', 'potongan_jenis' => ''];
            $num = []; $aktif = null; $rinci = []; $adaIsi = false;

            foreach ($row as $h => $v) {
                $nk = norm_header((string)$h);
                if ($nk === '') { continue; }
                if (isset($peta[$nk])) {
                    $t = $peta[$nk];
                    if ($t === '__abaikan__') { continue; }
                    if (in_array($t, ['nama', 'jabatan', 'kelompok', 'no_wa', 'gaji_pokok_sat', 'tunjangan_sat', 'potongan_sat', 'potongan_jenis'], true)) {
                        $s = trim((string)$v);
                        if ($s !== '') { $isi[$t] = $s; }
                        if ($t === 'nama' && $s !== '') { $adaIsi = true; }
                    } elseif ($t === 'aktif') {
                        $s = lower(trim((string)$v));
                        if ($s !== '') { $aktif = !in_array($s, ['nonaktif', 'non aktif', '0', 'tidak', 'no', 'false', 'inactive'], true); }
                    } else {
                        $n = angka_import($v);
                        if ($n !== null && $n > 0) { $num[$t] = $n; $adaIsi = true; }
                    }
                } else {
                    /* header tak dikenal + berisi angka → jadi jenis insentif (auto-buat bila belum ada) */
                    $n = angka_import($v);
                    if ($n === null || $n <= 0) { continue; }
                    $asli = trim((string)$h);
                    if ($asli === '') { continue; }
                    $jN = null;
                    foreach (($db['jenis_insentif'] ?? []) as $jX) {
                        if (lower((string)($jX['nama'] ?? '')) === lower($asli)) { $jN = $jX; break; }
                    }
                    if ($jN === null) {
                        $jN = ['id' => uid($db, 'insentif_jenis'), 'nama' => $asli, 'akun_pemasukan' => '', 'aktif' => true, 'dibuat' => date('c'), 'ubah' => ''];
                        $db['jenis_insentif'][] = $jN;
                        $jenisBaru[] = $asli;
                    }
                    $rinci[] = ['jenis_id' => (string)$jN['id'], 'nama' => (string)$jN['nama'], 'nominal' => $n];
                    $adaIsi = true;
                }
            }
            if ($isi['nama'] === '' || !$adaIsi) { $dilewati++; continue; }

            $idx = null;
            foreach (($db['guru'] ?? []) as $iG => $gX) {
                if (lower(trim((string)($gX['nama'] ?? ''))) === lower($isi['nama'])) { $idx = $iG; break; }
            }

            if ($idx === null) {
                $g = guru_bersih([
                    'id'         => uid($db, 'guru'),
                    'nama'       => $isi['nama'],
                    'jabatan'    => $isi['jabatan'],
                    'kelompok'   => guru_kelompok($isi['kelompok']),
                    'no_wa'      => $isi['no_wa'],
                    'gaji_pokok' => gaji_angka($num['gaji_pokok'] ?? null),
                    'gaji_pokok_vol' => gaji_vol($num['gaji_pokok_vol'] ?? null),
                    'gaji_pokok_sat' => $isi['gaji_pokok_sat'],
                    'gaji_pokok_sma' => gaji_angka($num['gaji_pokok_sma'] ?? null),
                    'gaji_pokok_sma_vol' => gaji_vol($num['gaji_pokok_sma_vol'] ?? null),
                    'tunjangan'  => gaji_angka($num['tunjangan'] ?? null),
                    'tunjangan_vol'  => gaji_vol($num['tunjangan_vol'] ?? null),
                    'tunjangan_sat'  => $isi['tunjangan_sat'],
                    'insentif'   => rinci_total($rinci),
                    'insentif_rinci' => $rinci,
                    'potongan'   => gaji_angka($num['potongan'] ?? null),
                    'potongan_vol'   => gaji_vol($num['potongan_vol'] ?? null),
                    'potongan_sat'   => $isi['potongan_sat'],
                    'potongan_jenis' => $isi['potongan_jenis'],
                    'aktif'      => $aktif === null ? true : $aktif,
                    'dibuat'     => date('c'),
                    'ubah'       => '',
                ]);
                $db['guru'][] = $g;
                $dibuat++;
            } elseif ($overwrite) {
                $g = guru_bersih($db['guru'][$idx]);
                if ($isi['jabatan'] !== '') { $g['jabatan'] = $isi['jabatan']; }
                if ($isi['kelompok'] !== '') { $g['kelompok'] = guru_kelompok($isi['kelompok']); }
                if ($isi['no_wa'] !== '')   { $g['no_wa'] = $isi['no_wa']; }
                if ($isi['potongan_jenis'] !== '') { $g['potongan_jenis'] = $isi['potongan_jenis']; }
                if (array_key_exists('gaji_pokok', $num)) { $g['gaji_pokok'] = $num['gaji_pokok']; }
                if (array_key_exists('gaji_pokok_sma', $num)) { $g['gaji_pokok_sma'] = $num['gaji_pokok_sma']; }
                if (array_key_exists('tunjangan', $num))  { $g['tunjangan'] = $num['tunjangan']; }
                if (array_key_exists('potongan', $num))   { $g['potongan'] = $num['potongan']; }
                if (array_key_exists('gaji_pokok_vol', $num)) { $g['gaji_pokok_vol'] = gaji_vol($num['gaji_pokok_vol']); }
                if (array_key_exists('gaji_pokok_sma_vol', $num)) { $g['gaji_pokok_sma_vol'] = gaji_vol($num['gaji_pokok_sma_vol']); }
                if (array_key_exists('tunjangan_vol', $num))  { $g['tunjangan_vol']  = gaji_vol($num['tunjangan_vol']); }
                if (array_key_exists('potongan_vol', $num))   { $g['potongan_vol']   = gaji_vol($num['potongan_vol']); }
                foreach (['gaji_pokok_sat', 'tunjangan_sat', 'potongan_sat'] as $kS) {
                    if ($isi[$kS] !== '') { $g[$kS] = $isi[$kS]; }
                }
                /* rincian insentif diganti hanya bila baris ini punya kolom jenis bernilai (>0),
                   angka 0 = hapus, kolom kosong = biarkan */
                if ($rinci) { $g['insentif_rinci'] = $rinci; $g['insentif'] = rinci_total($rinci); }
                if ($aktif !== null) { $g['aktif'] = $aktif; }
                $g['ubah'] = date('c');
                $db['guru'][$idx] = $g;
                $diperbarui++;
            } else {
                $dilewati++;
            }
        }
        db_save($db);
        $pesan = $dibuat . ' guru dibuat, ' . $diperbarui . ' diperbarui';
        if ($jenisBaru) { $pesan .= ', ' . count($jenisBaru) . ' jenis insentif baru (' . implode(', ', $jenisBaru) . ')'; }
        if ($dilewati)  { $pesan .= ', ' . $dilewati . ' baris dilewati'; }
        out(['ok' => true, 'dibuat' => $dibuat, 'diperbarui' => $diperbarui, 'dilewati' => $dilewati,
             'jenis_baru' => $jenisBaru, 'pesan' => $pesan]);
    }

    /* ---------- Simpan kanvas Data Guru: baris 48 kolom → upsert data guru ---------- */
    if ($method === 'POST' && $act === 'baris') {
        $barisIn = isset($body['baris']) && is_array($body['baris']) ? $body['baris'] : null;
        if ($barisIn === null) { fail('Data baris tidak terbaca'); }
        if (count($barisIn) > 1000) { fail('Maksimal 1000 baris'); }
        $baris = [];
        foreach ($barisIn as $bX) {
            if (!is_array($bX)) { continue; }
            $c = [];
            $cIn = (isset($bX['c']) && is_array($bX['c'])) ? $bX['c'] : [];
            foreach ($cIn as $kX => $vX) {
                $kX = (string)$kX;
                if (!preg_match('/^[a-z][a-z0-9_]{0,31}$/', $kX)) { continue; }
                if (is_int($vX) || is_float($vX)) { $c[$kX] = $vX + 0; }
                elseif (is_string($vX)) { $c[$kX] = mb_substr($vX, 0, 500); }
                elseif (is_bool($vX)) { $c[$kX] = $vX; }
            }
            $sisa = [];
            foreach ((isset($bX['sisa']) && is_array($bX['sisa']) ? $bX['sisa'] : []) as $sX) {
                if (!is_array($sX)) { continue; }
                $nmS = mb_substr(trim((string)($sX['nama'] ?? '')), 0, 200);
                $nomS = gaji_angka($sX['nominal'] ?? null);
                $volS = gaji_vol($sX['volume'] ?? null);
                if ($nmS === '' || $nomS <= 0) { continue; }
                $sisa[] = ['nama' => $nmS, 'nominal' => $nomS, 'volume' => $volS];
            }
            $baris[] = [
                'id'   => trim((string)($bX['id'] ?? '')),
                'nama' => mb_substr(trim((string)($bX['nama'] ?? '')), 0, 200),
                'c'    => $c,
                'sisa' => $sisa,
            ];
        }
        $sync = baris_sync_guru($db, $baris, true);
        db_save($db);
        $pesan = $sync['guru_baru'] . ' guru dibuat, ' . $sync['guru_diperbarui'] . ' diperbarui';
        if ($sync['jenis_baru']) { $pesan .= ', ' . count($sync['jenis_baru']) . ' jenis baru (' . implode(', ', $sync['jenis_baru']) . ')'; }
        if ($sync['dilewati'])   { $pesan .= ', ' . $sync['dilewati'] . ' baris tanpa nama dilewati'; }
        out(['ok' => true, 'guru_baru' => $sync['guru_baru'], 'guru_diperbarui' => $sync['guru_diperbarui'],
             'jenis_baru' => $sync['jenis_baru'], 'dilewati' => $sync['dilewati'], 'pesan' => $pesan]);
    }

    if ($method === 'GET') {
        $q     = isset($_GET['q']) ? lower(trim((string)$_GET['q'])) : '';
        $aktif = isset($_GET['aktif']) ? (string)$_GET['aktif'] : '';
        $list  = isset($db['guru']) && is_array($db['guru']) ? $db['guru'] : [];
        if ($aktif === '1') { $list = array_values(array_filter($list, function ($g) { return (bool)($g['aktif'] ?? true); })); }
        if ($q !== '') {
            $list = array_values(array_filter($list, function ($g) use ($q) {
                foreach (['nama', 'jabatan', 'no_wa'] as $f) {
                    if (stripos((string)($g[$f] ?? ''), $q) !== false) { return true; }
                }
                return false;
            }));
        }
        usort($list, function ($a, $b) { return strcasecmp((string)($a['nama'] ?? ''), (string)($b['nama'] ?? '')); });

        /* Kolom Jenis potongan & nama Jabatan 2 terisi OTOMATIS dari baris Rekap Insentif bila pada
           data guru masih kosong (data lama / belum pernah Simpan Rekap sejak kolom itu ikut
           disinkronkan). Pencocokan baris rekap → guru lewat id, lalu nama (huruf kecil) sbg
           cadangan bila baris tanpa id (baris ketikan/manual). Periode terbaru diproses lebih dulu:
           satu baris memutuskan seluruh kuncinya (id & nama) sekaligus untuk KEDUA kolom, dan baris
           yang salah satu kuncinya sudah diputuskan dilewati — baris periode terbaru dgn kolom kosong
           dianggap sengaja dikosongkan sehingga TIDAK diisi ulang dari periode lama. */
        $petaPotj = []; $petaJbt2 = []; $sudahPotj = [];
        $rekaps = isset($db['insentif_rekap']) && is_array($db['insentif_rekap']) ? $db['insentif_rekap'] : [];
        usort($rekaps, function ($a, $b) { return strcmp((string)($b['periode'] ?? ''), (string)($a['periode'] ?? '')); });
        foreach ($rekaps as $rX) {
            foreach ((is_array($rX['baris'] ?? null) ? $rX['baris'] : []) as $bX) {
                if (!is_array($bX)) { continue; }
                $cB = (isset($bX['c']) && is_array($bX['c'])) ? $bX['c'] : [];
                $potj  = trim((string)($cB['potj'] ?? ''));
                $jbt2n = trim((string)($cB['jbt2n'] ?? ''));
                $kunci = [];
                $idB = trim((string)($bX['id'] ?? ''));
                $nmB = lower(trim((string)($bX['nama'] ?? '')));
                if ($idB !== '') { $kunci[] = 'i:' . $idB; }
                if ($nmB !== '') { $kunci[] = 'n:' . $nmB; }
                if (!$kunci) { continue; }
                $sudah = false;
                foreach ($kunci as $kX) { if (isset($sudahPotj[$kX])) { $sudah = true; break; } }
                if ($sudah) { continue; }
                foreach ($kunci as $kX) {
                    $sudahPotj[$kX] = true;
                    if ($potj !== '')  { $petaPotj[$kX] = $potj; }
                    if ($jbt2n !== '') { $petaJbt2[$kX] = $jbt2n; }
                }
            }
        }
        if ($petaPotj || $petaJbt2 || $sudahPotj) {
            foreach ($list as $iG => $gX) {
                $kG = 'i:' . trim((string)($gX['id'] ?? ''));
                if (!isset($sudahPotj[$kG])) { $kG = 'n:' . lower(trim((string)($gX['nama'] ?? ''))); }
                if (trim((string)($gX['potongan_jenis'] ?? '')) === '' && isset($petaPotj[$kG])) {
                    $list[$iG]['potongan_jenis'] = $petaPotj[$kG];
                }
                if (trim((string)($gX['jabatan_2'] ?? '')) === '' && isset($petaJbt2[$kG])) {
                    $list[$iG]['jabatan_2'] = $petaJbt2[$kG];
                }
            }
        }

        $outG = [];
        foreach ($list as $g) { $outG[] = guru_bersih($g); }
        out(['list' => $outG, 'jumlah' => count($outG)]);
    }

    if ($method === 'POST') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { fail('Nama guru/karyawan wajib diisi'); }
        $rinci = array_key_exists('insentif_rinci', $body)
            ? rinci_bersih($body['insentif_rinci'], $db)
            : rinci_dari_total(gaji_angka($body['insentif'] ?? null));
        $rec = [
            'id'         => uid($db, 'guru'),
            'nama'       => $nama,
            'jabatan'    => trim((string)($body['jabatan'] ?? '')),
            'jabatan_2'  => trim((string)($body['jabatan_2'] ?? '')),
            'kelompok'   => guru_kelompok($body['kelompok'] ?? ''),
            'no_wa'      => trim((string)($body['no_wa'] ?? '')),
            'gaji_pokok' => gaji_angka($body['gaji_pokok'] ?? null),
            'gaji_pokok_vol' => gaji_vol($body['gaji_pokok_vol'] ?? null),
            'gaji_pokok_sat' => gaji_sat($body['gaji_pokok_sat'] ?? ''),
            'gaji_pokok_sma' => gaji_angka($body['gaji_pokok_sma'] ?? null),
            'gaji_pokok_sma_vol' => gaji_vol($body['gaji_pokok_sma_vol'] ?? null),
            'tunjangan'  => gaji_angka($body['tunjangan'] ?? null),
            'tunjangan_vol'  => gaji_vol($body['tunjangan_vol'] ?? null),
            'tunjangan_sat'  => gaji_sat($body['tunjangan_sat'] ?? ''),
            'insentif'   => rinci_total($rinci),
            'insentif_rinci' => $rinci,
            'potongan'   => gaji_angka($body['potongan'] ?? null),
            'potongan_vol'   => gaji_vol($body['potongan_vol'] ?? null),
            'potongan_sat'   => gaji_sat($body['potongan_sat'] ?? ''),
            'potongan_jenis' => trim((string)($body['potongan_jenis'] ?? '')),
            'aktif'      => !isset($body['aktif']) || (bool)$body['aktif'],
            'dibuat'     => date('c'),
            'ubah'       => '',
        ];
        $db['guru'][] = $rec;
        db_save($db);
        out(['ok' => true, 'guru' => guru_bersih($rec), 'pesan' => 'Data guru/karyawan ditambahkan'], 201);
    }

    if ($method === 'PUT' && $id) {
        $idxG = null;
        foreach (($db['guru'] ?? []) as $iG => $gX) { if ((string)($gX['id'] ?? '') === $id) { $idxG = $iG; break; } }
        if ($idxG === null) { fail('Guru/karyawan tidak ditemukan', 404); }
        $g = $db['guru'][$idxG];
        if (array_key_exists('nama', $body)) {
            $nama = trim((string)$body['nama']);
            if ($nama === '') { fail('Nama guru/karyawan wajib diisi'); }
            $g['nama'] = $nama;
        }
        foreach (['jabatan', 'jabatan_2', 'no_wa', 'potongan_jenis'] as $kG) {
            if (array_key_exists($kG, $body)) { $g[$kG] = trim((string)$body[$kG]); }
        }
        if (array_key_exists('kelompok', $body)) { $g['kelompok'] = guru_kelompok($body['kelompok']); }
        foreach (['gaji_pokok', 'gaji_pokok_sma', 'tunjangan', 'potongan'] as $kG) {
            if (array_key_exists($kG, $body)) { $g[$kG] = gaji_angka($body[$kG]); }
        }
        foreach (['gaji_pokok_vol', 'gaji_pokok_sma_vol', 'tunjangan_vol', 'potongan_vol'] as $kV) {
            if (array_key_exists($kV, $body)) { $g[$kV] = gaji_vol($body[$kV]); }
        }
        foreach (['gaji_pokok_sat', 'tunjangan_sat', 'potongan_sat'] as $kS) {
            if (array_key_exists($kS, $body)) { $g[$kS] = gaji_sat($body[$kS]); }
        }
        if (array_key_exists('insentif_rinci', $body)) {
            $g['insentif_rinci'] = rinci_bersih($body['insentif_rinci'], $db);
            $g['insentif'] = rinci_total($g['insentif_rinci']);
        } elseif (array_key_exists('insentif', $body)) {
            $g['insentif_rinci'] = rinci_dari_total(gaji_angka($body['insentif']));
            $g['insentif'] = rinci_total($g['insentif_rinci']);
        }
        if (array_key_exists('aktif', $body)) { $g['aktif'] = (bool)$body['aktif']; }
        $g['ubah'] = date('c');
        $db['guru'][$idxG] = $g;
        db_save($db);
        out(['ok' => true, 'guru' => guru_bersih($g), 'pesan' => 'Data guru/karyawan diperbarui']);
    }

    if ($method === 'DELETE' && $id) {
        $ada = false;
        foreach (($db['guru'] ?? []) as $gX) { if ((string)($gX['id'] ?? '') === $id) { $ada = true; break; } }
        if (!$ada) { fail('Guru/karyawan tidak ditemukan', 404); }
        $db['guru'] = array_values(array_filter($db['guru'], function ($gX) use ($id) { return (string)($gX['id'] ?? '') !== $id; }));
        db_save($db);
        out(['ok' => true, 'pesan' => 'Data guru/karyawan dihapus — riwayat slip gaji lama tetap tersimpan']);
    }
    fail('Method tidak diizinkan', 405);
}

/** Validasi & hitung seluruh baris bayar gaji → [siap[], total]. fail() bila data tak valid. */
function gaji_siapkan(array $db, array $items): array {
    $siap = []; $total = 0.0;
    foreach ($items as $itP) {
        if (!is_array($itP)) { continue; }
        $gid = trim((string)($itP['guru_id'] ?? ''));
        if ($gid === '') { continue; }
        $g = find_by_id($db['guru'] ?? [], $gid);
        if (!$g) { fail('Guru tidak ditemukan (' . $gid . ')', 404); }
        $pokok = gaji_angka($itP['gaji_pokok'] ?? null);
        $pokokSma = gaji_angka($itP['gaji_pokok_sma'] ?? null);
        $tunj  = gaji_angka($itP['tunjangan'] ?? null);
        $rinci = array_key_exists('insentif_rinci', $itP)
            ? rinci_bersih($itP['insentif_rinci'], $db)
            : rinci_dari_total(gaji_angka($itP['insentif'] ?? null));
        $ins   = rinci_total($rinci);
        $pot   = gaji_angka($itP['potongan'] ?? null);
        $pVol  = gaji_vol($itP['gaji_pokok_vol'] ?? null);
        $psVol = gaji_vol($itP['gaji_pokok_sma_vol'] ?? null);
        $tVol  = gaji_vol($itP['tunjangan_vol'] ?? null);
        $qVol  = gaji_vol($itP['potongan_vol'] ?? null);
        $tt    = gaji_jumlah($pokok, $pVol) + gaji_jumlah($pokokSma, $psVol)
               + gaji_jumlah($tunj, $tVol) + $ins - gaji_jumlah($pot, $qVol);
        if ($tt < 0) { fail('Total gaji ' . (string)$g['nama'] . ' tidak boleh minus — periksa potongan'); }
        /* nama jenis potongan: kolom "Jenis" pada Rekap Insentif (tersinkron ke data guru) lebih dulu */
        $pjT = trim((string)($g['potongan_jenis'] ?? ''));
        if ($pjT === '') { $pjT = trim((string)($itP['potongan_jenis'] ?? '')); }
        $siap[] = ['g' => $g,
            'gaji_pokok' => $pokok, 'gaji_pokok_vol' => $pVol, 'gaji_pokok_sat' => gaji_sat($itP['gaji_pokok_sat'] ?? ''),
            'gaji_pokok_sma' => $pokokSma, 'gaji_pokok_sma_vol' => $psVol,
            'tunjangan' => $tunj, 'tunjangan_vol' => $tVol, 'tunjangan_sat' => gaji_sat($itP['tunjangan_sat'] ?? ''),
            'insentif' => $ins, 'insentif_rinci' => $rinci,
            'potongan' => $pot, 'potongan_vol' => $qVol, 'potongan_sat' => gaji_sat($itP['potongan_sat'] ?? ''),
            'potongan_jenis' => $pjT,
            'jabatan_2' => trim((string)($g['jabatan_2'] ?? '')),
            'total' => $tt];
        $total += $tt;
    }
    if (!$siap) { fail('Belum ada guru yang dipilih untuk dibayar'); }
    return [$siap, $total];
}

/** Pecah 1 orang jadi beberapa baris jurnal — 1 baris per akun pemasukan.
 *  pokok+tunjangan → sumber dana batch; tiap rincian insentif → akun pemasukan jenisnya
 *  (kosong → sumber dana). Nominal memakai angka SEBELUM potongan (gross) — potongan
 *  TIDAK dijurnalkan (hanya tampil di slip & rincian periode); Σ = total sebelum potongan. */
function gaji_grup_jurnal(array $db, array $rowP, string $sumber): array {
    $grup = [];
    foreach ($rowP['insentif_rinci'] ?? [] as $e) {
        $n = gaji_jumlah((float)($e['nominal'] ?? 0), (float)($e['volume'] ?? 0));
        if ($n <= 0) { continue; }
        $src = gaji_akun_jenis($db, (string)($e['jenis_id'] ?? ''), $sumber);
        $grup[$src] = ($grup[$src] ?? 0.0) + $n;
    }
    $dasar = gaji_jumlah((float)$rowP['gaji_pokok'], (float)$rowP['gaji_pokok_vol'])
           + gaji_jumlah((float)($rowP['gaji_pokok_sma'] ?? 0), (float)($rowP['gaji_pokok_sma_vol'] ?? 0))
           + gaji_jumlah((float)$rowP['tunjangan'], (float)$rowP['tunjangan_vol']);
    $grup[$sumber] = ($grup[$sumber] ?? 0.0) + $dasar;

    $out = [];
    foreach ($grup as $src => $n) {
        if ($n > 0.004) { $out[] = ['sumber' => (string)$src, 'nominal' => round($n, 2)]; }
    }
    return $out;
}

/** 1 baris pada batch gaji (draf maupun lunas) */
function gaji_baris(array $rowP, array $jurnalIds): array {
    $g = $rowP['g'];
    return [
        'guru_id'    => (string)$g['id'],
        'nama'       => (string)$g['nama'],
        'jabatan'    => (string)$g['jabatan'],
        'kelompok'   => guru_kelompok($g['kelompok'] ?? ''),
        'no_wa'      => (string)$g['no_wa'],
        'gaji_pokok' => $rowP['gaji_pokok'],
        'gaji_pokok_vol' => $rowP['gaji_pokok_vol'],
        'gaji_pokok_sat' => $rowP['gaji_pokok_sat'],
        'gaji_pokok_sma' => (float)($rowP['gaji_pokok_sma'] ?? 0),
        'gaji_pokok_sma_vol' => (float)($rowP['gaji_pokok_sma_vol'] ?? 0),
        'tunjangan'  => $rowP['tunjangan'],
        'tunjangan_vol'  => $rowP['tunjangan_vol'],
        'tunjangan_sat'  => $rowP['tunjangan_sat'],
        'insentif'   => $rowP['insentif'],
        'insentif_rinci' => $rowP['insentif_rinci'],
        'potongan'   => $rowP['potongan'],
        'potongan_vol'   => $rowP['potongan_vol'],
        'potongan_sat'   => $rowP['potongan_sat'],
        'potongan_jenis' => (string)($rowP['potongan_jenis'] ?? ''),
        'jabatan_2' => (string)($rowP['jabatan_2'] ?? ''),
        'total'      => $rowP['total'],
        'jurnal_ids' => $jurnalIds,
        'ttd'        => '',
        'ttd_pada'   => '',
        'wa'         => '',
    ];
}

/** Samakan jurnal kas keluar satu batch LUNAS dengan gaji_grup_jurnal (aturan baru:
 *  nominal SEBELUM potongan). UPDATE baris lama (transaksi kas ikut sinkron) + INSERT
 *  grup yang tak punya baris (dulu habis terpotong) + perbarui jurnal_ids (buang id
 *  mati, catat id baru). Slip, tanda tangan, WA, items[].total & batch.total tidak
 *  disentuh; idempoten (ulang → 0 perubahan). Mengubah $db — pemanggil wajib db_save. */
function gaji_jurnal_ke_gross(array &$db, string $idB): array {
    $idx = null;
    foreach ((isset($db['gaji']) && is_array($db['gaji']) ? $db['gaji'] : []) as $iB => $bX) {
        if ((string)($bX['id'] ?? '') === $idB) { $idx = $iB; break; }
    }
    if ($idx === null) { fail('Pembayaran gaji tidak ditemukan', 404); }
    $b = $db['gaji'][$idx];
    if ((string)($b['status'] ?? '') !== 'lunas') { fail('Hanya periode LUNAS yang jurnalnya bisa diperbarui', 409); }
    $noBkk = trim((string)($b['no_bkk'] ?? ''));
    if ($noBkk === '') { fail('Batch ini belum punya nomor BKK', 409); }
    $sumberBatch = (string)($b['sumber_dana'] ?? '');

    $ubah = 0; $tambah = 0; $lewati = 0; $detail = [];
    foreach ((isset($b['items']) && is_array($b['items']) ? $b['items'] : []) as $ii => $it) {
        if (!is_array($it)) { continue; }

        /* grup gross aturan baru — potongan tidak dipotong dari grup mana pun */
        $grup = [];
        foreach (gaji_grup_jurnal($db, $it, $sumberBatch) as $gr) {
            $grup[(string)$gr['sumber']] = (float)$gr['nominal'];
        }

        /* baris jurnal lama milik orang ini */
        $idsAsli = [];
        if (isset($it['jurnal_ids']) && is_array($it['jurnal_ids'])) { $idsAsli = $it['jurnal_ids']; }
        elseif (trim((string)($it['jurnal_id'] ?? '')) !== '') { $idsAsli = [(string)$it['jurnal_id']]; }
        $idxLama = []; $idsHidup = [];
        foreach ($idsAsli as $jid) {
            $jid = trim((string)$jid);
            if ($jid === '') { continue; }
            $jIdx = null;
            foreach ($db['jurnal'] as $kj => $jx) {
                if ((string)($jx['id'] ?? '') === $jid) { $jIdx = $kj; break; }
            }
            if ($jIdx === null) { continue; }           // id mati → dibuang
            $accL = (string)($db['jurnal'][$jIdx]['sumber_dana'] ?? '');
            if (isset($idxLama[$accL])) { continue; }
            $idxLama[$accL] = $jIdx;
            $idsHidup[] = $jid;
        }
        if (!$idsHidup) {   /* data sangat lama tanpa jurnal_ids → cocok no_bkk + dibayarkan */
            $namaCari = trim((string)($it['nama'] ?? ''));
            foreach ($db['jurnal'] as $kj => $jx) {
                if ((string)($jx['arah'] ?? '') !== 'keluar' || (string)($jx['no_bkk'] ?? '') !== $noBkk) { continue; }
                if (trim((string)($jx['dibayarkan'] ?? '')) !== $namaCari) { continue; }
                $accL = (string)($db['jurnal'][$kj]['sumber_dana'] ?? '');
                if (isset($idxLama[$accL])) { continue; }
                $idxLama[$accL] = $kj;
                $idsHidup[] = (string)$db['jurnal'][$kj]['id'];
            }
        }

        $aksi = []; $idsBaru = [];
        foreach ($grup as $acc => $nom) {
            if (isset($idxLama[$acc])) {
                $jIdx = $idxLama[$acc];
                $lama = (float)$db['jurnal'][$jIdx]['nominal'];
                if (abs($lama - $nom) > 0.004) {
                    $aksi[] = 'ubah ' . $acc . ': ' . number_format($lama, 2, ',', '.') . ' → ' . number_format($nom, 2, ',', '.');
                    $ubah++;
                    $db['jurnal'][$jIdx]['nominal'] = $nom;
                    /* sinkron transaksi kas terkait — sama dengan PUT p=jurnal */
                    $jRef  = (string)$db['jurnal'][$jIdx]['id'];
                    $namaJ = trim((string)($db['jurnal'][$jIdx]['nama'] ?? ''));
                    $ketJ  = (string)($db['jurnal'][$jIdx]['keterangan'] ?? '');
                    $akunJ = (string)($db['jurnal'][$jIdx]['akun'] ?? '');
                    $kt = $noBkk . ' • ' . $akunJ . ' ← ' . $acc
                        . ($namaJ !== '' ? ' • ' . $namaJ : '')
                        . ($ketJ !== '' ? ' • ' . $ketJ : '');
                    foreach ($db['transaksi'] as $ti => $t) {
                        if ((string)($t['ref'] ?? '') === $jRef && (string)($t['ref_tipe'] ?? '') === 'jurnal') {
                            $db['transaksi'][$ti]['keterangan'] = $kt;
                            $db['transaksi'][$ti]['jumlah'] = $nom;
                            break;
                        }
                    }
                }
                unset($idxLama[$acc]);
            } else {
                $aksi[] = 'tambah ' . $acc . ': ' . number_format($nom, 2, ',', '.');
                $tambah++;
                $nid = uid($db, 'jurnal');
                $db['jurnal'][] = [
                    'id'              => $nid,
                    'tanggal'         => (string)($b['tanggal'] ?? ''),
                    'no_bkk'          => $noBkk,
                    'arah'            => 'keluar',
                    'santri_id'       => '',
                    'nama'            => (string)($it['nama'] ?? ''),
                    'kelas'           => '-',
                    'jenis_transaksi' => (string)($b['jenis_transaksi'] ?? 'Cas'),
                    'tagihan_jenis'   => '',
                    'akun'            => (string)($b['akun'] ?? ''),
                    'sumber_dana'     => $acc,
                    'nominal'         => $nom,
                    'keterangan'      => (string)($b['keterangan'] ?? ''),
                    'dibayarkan'      => (string)($it['nama'] ?? ''),
                    'dibuat'          => date('c'),
                ];
                $db['transaksi'][] = [
                    'id'          => uid($db, 'transaksi'),
                    'tanggal'     => (string)($b['tanggal'] ?? ''),
                    'jenis'       => 'keluar',
                    'kategori_id' => kategori_jurnal_keluar($db)['id'],
                    'jumlah'      => $nom,
                    'keterangan'  => $noBkk . ' • ' . (string)($b['akun'] ?? '') . ' ← ' . $acc
                        . ' • ' . (string)($it['nama'] ?? '') . ' • ' . (string)($b['keterangan'] ?? ''),
                    'ref'         => $nid,
                    'ref_tipe'    => 'jurnal',
                    'dibuat'      => date('c'),
                ];
                $idsBaru[] = $nid;
            }
        }

        foreach ($idxLama as $acc => $jIdx) {   /* mustahil menurut rumus — data disunting manual */
            $aksi[] = 'LEWATI (tidak ada grup) ' . $acc . ': ' . number_format((float)$db['jurnal'][$jIdx]['nominal'], 2, ',', '.');
            $lewati++;
        }

        $idsAkhir = array_merge($idsHidup, $idsBaru);
        if ($idsAkhir !== $idsAsli) { $db['gaji'][$idx]['items'][$ii]['jurnal_ids'] = $idsAkhir; }
        if ($aksi) {
            $detail[] = trim((string)($b['periode'] ?? '')) . ' #' . ((int)$ii + 1) . ' '
                . (string)($it['nama'] ?? '') . ': ' . implode('; ', $aksi);
        }
    }
    return ['ubah' => $ubah, 'tambah' => $tambah, 'lewati' => $lewati, 'detail' => $detail];
}

/* =========================================================
 * PEMBAYARAN GAJI GURU & KARYAWAN — slip per orang + tanda tangan
 * GET    p=gaji                        daftar batch + setelan default (akun/sumber/jenis/ket)
 * GET    p=gaji&id=GAJ-00001           detail 1 batch (items lengkap + status ttd/wa)
 * GET    p=gaji&id=…&act=pdf           unduh PDF rincian gaji (1 baris per guru)
 * GET    p=gaji&id=…&gid=…&act=terima  data slip utk halaman tanda tangan publik (TANPA login)
 * POST   p=gaji {act:'draf', tanggal, periode, jenis_transaksi, akun, sumber_dana,
 *                keterangan, items:[…]}
 *      -> SIMPAN DRAF: slip bisa dicetak tapi BELUM ada nomor BKK & jurnal kas
 *      -> upsert per periode (1 periode = 1 draf); ditolak (409) bila periode sudah lunas
 * POST   p=gaji?id=GAJ-… {act:'bayar', …}
 *      -> BAYAR: ambil nomor BKK + tulis jurnal kas keluar (finalize draf bila id dikirim)
 *      -> SATU nomor BKK utk semua baris; jurnal dipecah per akun pemasukan
 *      -> ditolak (409) bila periode sudah lunas / masih ada draf (tanpa id)
 * POST   p=gaji&id=GAJ-… {act:'update-jurnal'}   batch LUNAS: samakan jurnal kas dgn
 *      -> aturan baru (SEBELUM potongan) — UPDATE nominal + INSERT grup hilang; slip,
 *         ttd, WA, No. BKK & total periode TIDAK disentuh; idempoten → {ubah, tambah, lewati, detail[]}
 * POST   p=gaji {act:'kirim-wa', id, gid, no_hp?, pesan, gambar}   slip JPG + link ttd → antre bot WA
 * POST   p=gaji&act=terima {id, gid, ttd}                          simpan tanda tangan (publik)
 * DELETE p=gaji&id=GAJ-00001          hapus batch — jurnal, transaksi & antrean ikut terhapus
 * ========================================================= */
if ($p === 'gaji') {
    $actB = (string)($body['act'] ?? '');

    /* ---------- halaman publik tanda tangan penerimaan (link dari WhatsApp) ---------- */
    if ($act === 'terima') {
        if (!in_array($method, ['GET', 'POST'], true)) { fail('Method tidak diizinkan', 405); }
        $bId = $method === 'GET' ? (string)($id ?? '') : trim((string)($body['id'] ?? ''));
        $gId = $method === 'GET' ? trim((string)(isset($_GET['gid']) ? $_GET['gid'] : (isset($_GET['g']) ? $_GET['g'] : ''))) : trim((string)($body['gid'] ?? ($body['g'] ?? '')));
        $bT  = $bId !== '' ? find_by_id($db['gaji'] ?? [], $bId) : null;
        if (!$bT) { fail('Slip gaji tidak ditemukan', 404); }
        $iT = null;
        foreach (($bT['items'] ?? []) as $iX) { if ((string)($iX['guru_id'] ?? '') === $gId) { $iT = $iX; break; } }
        if (!$iT) { fail('Gaji tidak ditemukan pada slip ini', 404); }

        if ($method === 'GET') {
            $setT = $db['pengaturan'];
            /* nama jenis potongan = kolom "Jenis" Rekap Insentif (via data guru) bila batch tidak menyimpannya */
            $gT2 = find_by_id($db['guru'] ?? [], $gId);
            $potJT = $gT2 ? trim((string)($gT2['potongan_jenis'] ?? '')) : '';
            if ($potJT === '') { $potJT = trim((string)($iT['potongan_jenis'] ?? '')); }
            /* nama Jabatan 2 (kolom Rekap) — dipakai slip utk menaruk rincian bernama sama ke kelompok Tunjangan */
            $jt2T = trim((string)($iT['jabatan_2'] ?? ''));
            if ($jt2T === '' && $gT2) { $jt2T = trim((string)($gT2['jabatan_2'] ?? '')); }
            out([
                'slip' => [
                    'id'      => (string)$bT['id'],
                    'guru_id' => $gId,
                    'periode' => (string)($bT['periode'] ?? ''),
                    'tanggal' => (string)($bT['tanggal'] ?? ''),
                    'no_bkk'  => (string)($bT['no_bkk'] ?? ''),
                    'akun'    => (string)($bT['akun'] ?? ''),
                    'sumber_dana' => (string)($bT['sumber_dana'] ?? ''),
                    'keterangan'  => (string)($bT['keterangan'] ?? ''),
                    'nama'    => (string)($iT['nama'] ?? ''),
                    'jabatan' => (string)($iT['jabatan'] ?? ''),
                    'rincian' => [
                        'gaji_pokok' => (float)($iT['gaji_pokok'] ?? 0),
                        'gaji_pokok_vol' => (float)($iT['gaji_pokok_vol'] ?? 0),
                        'gaji_pokok_sat' => (string)($iT['gaji_pokok_sat'] ?? ''),
                        'gaji_pokok_sma' => (float)($iT['gaji_pokok_sma'] ?? 0),
                        'gaji_pokok_sma_vol' => (float)($iT['gaji_pokok_sma_vol'] ?? 0),
                        'tunjangan'  => (float)($iT['tunjangan'] ?? 0),
                        'tunjangan_vol'  => (float)($iT['tunjangan_vol'] ?? 0),
                        'tunjangan_sat'  => (string)($iT['tunjangan_sat'] ?? ''),
                        'insentif'   => (float)($iT['insentif'] ?? 0),
                        'insentif_rinci' => (is_array($iT['insentif_rinci'] ?? null) && $iT['insentif_rinci'])
                            ? $iT['insentif_rinci']
                            : rinci_dari_total((float)($iT['insentif'] ?? 0)),
                        'potongan'   => (float)($iT['potongan'] ?? 0),
                        'potongan_vol'   => (float)($iT['potongan_vol'] ?? 0),
                        'potongan_sat'   => (string)($iT['potongan_sat'] ?? ''),
                        'potongan_jenis' => $potJT,
                        'jabatan_2' => $jt2T,
                        'total'      => (float)($iT['total'] ?? 0),
                    ],
                    'ttd'      => (string)($iT['ttd'] ?? ''),
                    'ttd_pada' => (string)($iT['ttd_pada'] ?? ''),
                ],
                'profil' => [
                    'nama_pesantren' => (string)($setT['nama_pesantren'] ?? ''),
                    'alamat'         => (string)($setT['alamat'] ?? ''),
                    'logo'           => gambar_v((string)($setT['logo'] ?? '')),
                    'logo_teks'      => (string)($setT['logo_teks'] ?? ''),
                    'kota'           => (string)($setT['kota'] ?? ''),
                    'web'            => (string)($setT['web'] ?? ''),
                    'telp'           => (string)($setT['telp'] ?? ''),
                    'nama_mudir'     => (string)($setT['nama_mudir'] ?? ''),
                    'nama_bendahara' => (string)($setT['nama_bendahara'] ?? ''),
                ],
            ]);
        }

        /* POST — simpan tanda tangan penerima (canvas → dataURL PNG) */
        $ttd = (string)($body['ttd'] ?? '');
        if (!preg_match('#^data:image/(png|jpe?g|webp);base64,#i', $ttd)) { fail('Gambar tanda tangan tidak valid'); }
        if (strlen($ttd) > 700000) { fail('Ukuran gambar tanda tangan terlalu besar'); }
        $binT = base64_decode(substr($ttd, strpos($ttd, ',') + 1), true);
        if ($binT === false || strlen($binT) < 100) { fail('Gambar tanda tangan tidak valid'); }
        $biT = null;
        foreach ($db['gaji'] as $iB => $bX) { if ((string)($bX['id'] ?? '') === (string)$bT['id']) { $biT = $iB; break; } }
        $iiT = null;
        foreach ($db['gaji'][$biT]['items'] as $iY => $iX) { if ((string)($iX['guru_id'] ?? '') === $gId) { $iiT = $iY; break; } }
        if ($biT === null || $iiT === null) { fail('Slip gaji tidak ditemukan', 404); }
        $db['gaji'][$biT]['items'][$iiT]['ttd']      = $ttd;
        $db['gaji'][$biT]['items'][$iiT]['ttd_pada'] = date('c');
        db_save($db);
        out(['ok' => true, 'ttd_pada' => $db['gaji'][$biT]['items'][$iiT]['ttd_pada']]);
    }

    /* ---------- unduh PDF rincian gaji: 1 baris per guru + pemisah kelompok ---------- */
    if ($method === 'GET' && $id !== null && $id !== '' && $act === 'pdf') {
        $bP = find_by_id(isset($db['gaji']) && is_array($db['gaji']) ? $db['gaji'] : [], (string)$id);
        if (!$bP) { fail('Pembayaran gaji tidak ditemukan', 404); }
        header('Content-Type: application/pdf');
        header('Content-Disposition: inline; filename="Rincian-Gaji-' . preg_replace('/[^0-9-]/', '', (string)($bP['periode'] ?? '')) . '.pdf"');
        echo pdf_gaji_rincian($bP, isset($db['pengaturan']) && is_array($db['pengaturan']) ? $db['pengaturan'] : [], isset($db['guru']) && is_array($db['guru']) ? $db['guru'] : []);
        exit;
    }

    /* ---------- daftar batch / detail satu batch ---------- */
    if ($method === 'GET') {
        if ($act !== null && $act !== '') { fail('Perintah tidak dikenal', 404); }
        $setG = [
            'akun'            => (string)($db['pengaturan']['gaji_akun'] ?? ''),
            'sumber_dana'     => (string)($db['pengaturan']['gaji_sumber'] ?? ''),
            'jenis_transaksi' => (string)($db['pengaturan']['gaji_jenis'] ?? 'Cas'),
            'keterangan'      => (string)($db['pengaturan']['gaji_ket'] ?? ''),
        ];
        $listG = [];
        foreach (array_reverse(isset($db['gaji']) && is_array($db['gaji']) ? $db['gaji'] : []) as $b) {
            $items = (isset($b['items']) && is_array($b['items'])) ? $b['items'] : [];
            $ttdN = 0; $waN = 0;
            foreach ($items as $itG) {
                if (trim((string)($itG['ttd'] ?? '')) !== '') { $ttdN++; }
                if (trim((string)($itG['wa'] ?? '')) !== '') { $waN++; }
            }
            $row = [
                'id'              => (string)($b['id'] ?? ''),
                'periode'         => (string)($b['periode'] ?? ''),
                'tanggal'         => (string)($b['tanggal'] ?? ''),
                'no_bkk'          => (string)($b['no_bkk'] ?? ''),
                'status'          => (string)($b['status'] ?? 'lunas') === 'draf' ? 'draf' : 'lunas',
                'akun'            => (string)($b['akun'] ?? ''),
                'sumber_dana'     => (string)($b['sumber_dana'] ?? ''),
                'jenis_transaksi' => (string)($b['jenis_transaksi'] ?? ''),
                'keterangan'      => (string)($b['keterangan'] ?? ''),
                'jumlah'          => count($items),
                'total'           => (float)($b['total'] ?? 0),
                'ttd'             => $ttdN,
                'wa'              => $waN,
                'dibuat'          => (string)($b['dibuat'] ?? ''),
            ];
            if ($id !== null && $id !== '') {
                if ((string)$b['id'] !== (string)$id) { continue; }
                $row['items'] = $items;
                out(['batch' => $row, 'setelan' => $setG]);
            }
            $listG[] = $row;
        }
        if ($id !== null && $id !== '') { fail('Pembayaran gaji tidak ditemukan', 404); }
        out(['list' => $listG, 'setelan' => $setG]);
    }

    /* ---------- header bersama utk draf & bayar ---------- */
    $gajiHeader = function () use ($body, &$db) {
        $tanggal = (string)($body['tanggal'] ?? '');
        $periode = trim((string)($body['periode'] ?? ''));
        $jt      = (string)($body['jenis_transaksi'] ?? 'Cas');
        $akun    = trim((string)($body['akun'] ?? ''));
        $sumber  = trim((string)($body['sumber_dana'] ?? ''));
        $ket     = trim((string)($body['keterangan'] ?? ''));
        $items   = (isset($body['items']) && is_array($body['items'])) ? $body['items'] : [];

        if ($tanggal === '') { fail('Tanggal bayar wajib diisi'); }
        if (!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/', $periode)) { fail('Periode (bulan) tidak valid'); }
        if (!in_array($jt, ['Cas', 'BRI', 'BSI', 'BPD'], true)) { fail('Jenis transaksi tidak valid'); }
        if ($akun === '' || !in_array($akun, akun_pengeluaran_list($db), true)) { fail('Akun pengeluaran wajib dipilih'); }
        if ($sumber === '' || !in_array($sumber, akun_pemasukan_list($db), true)) { fail('Sumber dana (akun pemasukan) wajib dipilih'); }
        if ($ket === '') {
            $ket = 'Gaji ' . bulan_nama()[(int)substr($periode, 5, 2) - 1] . ' ' . substr($periode, 0, 4);
        }
        return ['tanggal' => $tanggal, 'periode' => $periode, 'jenis_transaksi' => $jt,
                'akun' => $akun, 'sumber_dana' => $sumber, 'keterangan' => $ket, 'items' => $items];
    };
    /** Cari batch 1 periode: [index, record] atau [null, null] */
    $gajiCariPeriode = function (string $periode) use (&$db): array {
        foreach ((isset($db['gaji']) && is_array($db['gaji']) ? $db['gaji'] : []) as $iB => $bL) {
            if ((string)($bL['periode'] ?? '') === $periode) { return [$iB, $bL]; }
        }
        return [null, null];
    };

    /* ---------- simpan DRAF: slip bisa dicetak, BELUM ada No. BKK & jurnal ---------- */
    if ($method === 'POST' && $actB === 'draf') {
        $h = $gajiHeader();
        list($idxL, $adaL) = $gajiCariPeriode($h['periode']);
        if ($adaL !== null && (string)($adaL['status'] ?? 'lunas') !== 'draf') {
            fail('Gaji periode ini sudah pernah dibayar (No. ' . (string)($adaL['no_bkk'] ?? '') . ')', 409);
        }
        list($siap, $total) = gaji_siapkan($db, $h['items']);
        if ($total <= 0) { fail('Total pembayaran gaji harus lebih dari 0'); }

        $baris = [];
        foreach ($siap as $rowP) { $baris[] = gaji_baris($rowP, []); }

        if ($adaL !== null) {
            $bD = $adaL;
            $bD['tanggal'] = $h['tanggal'];
            $bD['akun'] = $h['akun'];
            $bD['sumber_dana'] = $h['sumber_dana'];
            $bD['jenis_transaksi'] = $h['jenis_transaksi'];
            $bD['keterangan'] = $h['keterangan'];
            $bD['items'] = $baris;
            $bD['total'] = $total;
            $bD['status'] = 'draf';
            $bD['no_bkk'] = '';
            $bD['ubah'] = date('c');
            $db['gaji'][$idxL] = $bD;
            $bIdD = (string)$bD['id'];
        } else {
            $bIdD = uid($db, 'gaji');
            $db['gaji'][] = [
                'id' => $bIdD, 'periode' => $h['periode'], 'tanggal' => $h['tanggal'],
                'no_bkk' => '', 'status' => 'draf',
                'akun' => $h['akun'], 'sumber_dana' => $h['sumber_dana'],
                'jenis_transaksi' => $h['jenis_transaksi'], 'keterangan' => $h['keterangan'],
                'items' => $baris, 'total' => $total,
                'dibuat' => date('c'), 'ubah' => '',
            ];
        }
        db_save($db);
        out(['ok' => true, 'id' => $bIdD, 'status' => 'draf', 'no_bkk' => '', 'dibuat' => count($baris), 'total' => $total]);
    }

    /* ---------- bayar 1 periode -> SATU BKK + jurnal kas keluar per orang (pecah per akun pemasukan) ---------- */
    if ($method === 'POST' && $actB === 'bayar') {
        $h = $gajiHeader();
        $idBayar = ($id !== null && $id !== '') ? (string)$id : '';

        /* finalize draf (id dikirim) ATAU bayar baru — cegah nomor BKK & jurnal ganda */
        $idxL = null; $adaL = null;
        if ($idBayar !== '') {
            foreach ((isset($db['gaji']) && is_array($db['gaji']) ? $db['gaji'] : []) as $iB => $bL) {
                if ((string)($bL['id'] ?? '') === $idBayar) { $idxL = $iB; $adaL = $bL; break; }
            }
            if ($adaL === null) { fail('Pembayaran gaji tidak ditemukan', 404); }
            if ((string)($adaL['status'] ?? 'lunas') !== 'draf') { fail('Gaji periode ini sudah pernah dibayar (No. ' . (string)($adaL['no_bkk'] ?? '') . ')', 409); }
            if ((string)($adaL['periode'] ?? '') !== $h['periode']) { fail('Periode draf tidak cocok', 409); }
        } else {
            list($idxL, $adaL) = $gajiCariPeriode($h['periode']);
            if ($adaL !== null && (string)($adaL['status'] ?? 'lunas') !== 'draf') {
                fail('Gaji periode ini sudah pernah dibayar (No. ' . (string)($adaL['no_bkk'] ?? '') . ')', 409);
            }
            if ($adaL !== null) {
                fail('Periode ini masih berupa DRAF — buka & klik "Bayar" dari daftar supaya No. BKK & jurnal terbit', 409);
            }
        }

        /* validasi & hitung seluruh baris dulu — belum ada satu jurnal pun yang ditulis */
        list($siap, $total) = gaji_siapkan($db, $h['items']);
        if ($total <= 0) { fail('Total pembayaran gaji harus lebih dari 0'); }

        $noBkk = bkk_nomor($db, true, $h['sumber_dana']);   // 1 periode = SATU nomor BKK (seri sumber dana)
        $kat   = kategori_jurnal_keluar($db);
        $baris = [];
        foreach ($siap as $rowP) {
            $g = $rowP['g'];
            $ids = [];
            foreach (gaji_grup_jurnal($db, $rowP, $h['sumber_dana']) as $gr) {
                $j = [
                    'id'              => uid($db, 'jurnal'),
                    'tanggal'         => $h['tanggal'],
                    'no_bkk'          => $noBkk,
                    'arah'            => 'keluar',
                    'santri_id'       => '',
                    'nama'            => (string)$g['nama'],
                    'kelas'           => '-',
                    'jenis_transaksi' => $h['jenis_transaksi'],
                    'tagihan_jenis'   => '',
                    'akun'            => $h['akun'],
                    'sumber_dana'     => $gr['sumber'],
                    'nominal'         => $gr['nominal'],
                    'keterangan'      => $h['keterangan'],
                    'dibayarkan'      => (string)$g['nama'],
                    'dibuat'          => date('c'),
                ];
                $db['jurnal'][] = $j;
                $ids[] = (string)$j['id'];
                $db['transaksi'][] = [
                    'id'          => uid($db, 'transaksi'),
                    'tanggal'     => $h['tanggal'],
                    'jenis'       => 'keluar',
                    'kategori_id' => $kat['id'],
                    'jumlah'      => $gr['nominal'],
                    'keterangan'  => $noBkk . ' • ' . $h['akun'] . ' ← ' . $gr['sumber'] . ' • ' . $g['nama'] . ' • ' . $h['keterangan'],
                    'ref'         => $j['id'],
                    'ref_tipe'    => 'jurnal',
                    'dibuat'      => date('c'),
                ];
            }
            $baris[] = gaji_baris($rowP, $ids);
        }

        if ($adaL !== null) {                     /* finalize draf yang sudah ada */
            $bD = $adaL;
            $bD['tanggal'] = $h['tanggal'];
            $bD['akun'] = $h['akun'];
            $bD['sumber_dana'] = $h['sumber_dana'];
            $bD['jenis_transaksi'] = $h['jenis_transaksi'];
            $bD['keterangan'] = $h['keterangan'];
            $bD['items'] = $baris;
            $bD['total'] = $total;
            $bD['no_bkk'] = $noBkk;
            $bD['status'] = 'lunas';
            $bD['ubah'] = date('c');
            $db['gaji'][$idxL] = $bD;
            $bIdNew = (string)$bD['id'];
        } else {
            $bIdNew = uid($db, 'gaji');
            $db['gaji'][] = [
                'id'              => $bIdNew,
                'periode'         => $h['periode'],
                'tanggal'         => $h['tanggal'],
                'no_bkk'          => $noBkk,
                'status'          => 'lunas',
                'akun'            => $h['akun'],
                'sumber_dana'     => $h['sumber_dana'],
                'jenis_transaksi' => $h['jenis_transaksi'],
                'keterangan'      => $h['keterangan'],
                'items'           => $baris,
                'total'           => $total,
                'dibuat'          => date('c'),
            ];
        }
        /* ingat pilihan sumber dana & akun sbg default periode berikutnya */
        $db['pengaturan']['gaji_akun']   = $h['akun'];
        $db['pengaturan']['gaji_sumber'] = $h['sumber_dana'];
        $db['pengaturan']['gaji_jenis']  = $h['jenis_transaksi'];
        $db['pengaturan']['gaji_ket']    = $h['keterangan'];
        db_save($db);
        out(['ok' => true, 'id' => $bIdNew, 'no_bkk' => $noBkk, 'status' => 'lunas', 'dibuat' => count($baris), 'total' => $total], 201);
    }

    /* ---------- perbarui jurnal kas batch LUNAS → angka SEBELUM potongan (gross) ----------
     * Batch lama terjurnal menurut aturan lama (net) → disamakan dgn aturan baru TANPA
     * menghapus batch: slip (termasuk sudah ttd), riwayat WA, No. BKK & total periode
     * tetap; hanya baris jurnal/transaksi yang disamakan. Idempoten. */
    if ($method === 'POST' && $actB === 'update-jurnal') {
        $idU = ($id !== null && $id !== '') ? (string)$id : trim((string)($body['id'] ?? ''));
        if ($idU === '') { fail('Id batch wajib diisi', 400); }
        $hasil = gaji_jurnal_ke_gross($db, $idU);
        db_save($db);
        out(['ok' => true,
             'ubah' => $hasil['ubah'], 'tambah' => $hasil['tambah'], 'lewati' => $hasil['lewati'],
             'detail' => $hasil['detail'],
             'pesan' => ($hasil['ubah'] + $hasil['tambah']) > 0
                 ? 'Jurnal diperbarui: ' . $hasil['ubah'] . ' baris diubah, ' . $hasil['tambah'] . ' baris ditambah'
                 : 'Jurnal sudah sesuai aturan baru — tidak ada perubahan']);
    }

    /* ---------- kirim slip gaji + link tanda tangan via WhatsApp ---------- */
    if ($method === 'POST' && $actB === 'kirim-wa') {
        $bId = trim((string)($body['id'] ?? ''));
        $gId = trim((string)($body['gid'] ?? ''));
        $biW = null;
        foreach (($db['gaji'] ?? []) as $iB => $bX) { if ((string)($bX['id'] ?? '') === $bId) { $biW = $iB; break; } }
        if ($biW === null) { fail('Pembayaran gaji tidak ditemukan', 404); }
        $iiW = null;
        foreach ($db['gaji'][$biW]['items'] as $iY => $iX) { if ((string)($iX['guru_id'] ?? '') === $gId) { $iiW = $iY; break; } }
        if ($iiW === null) { fail('Gaji tidak ditemukan pada periode ini', 404); }
        $itW = $db['gaji'][$biW]['items'][$iiW];

        $hp = wa_format_hp((string)($body['no_hp'] ?? ''));
        if ($hp === '') { $hp = wa_format_hp((string)($itW['no_wa'] ?? '')); }
        if ($hp === '') { fail('Nomor WhatsApp guru belum diisi — tambahkan di Data Guru atau isi kolom No WA'); }
        $pesan = trim((string)($body['pesan'] ?? ''));
        if ($pesan === '') { fail('Pesan tidak boleh kosong'); }

        /* simpan slip JPG (dataURL → file) utk dikirim bot */
        $gambar = (string)($body['gambar'] ?? '');
        $file   = '';
        if ($gambar !== '') {
            $raw = $gambar;
            if (preg_match('/^data:image\/[a-zA-Z0-9.+-]+;base64,/', $raw)) { $raw = substr($raw, strpos($raw, ',') + 1); }
            $binW = base64_decode($raw, true);
            if ($binW === false || strlen($binW) < 100) { fail('Gambar slip gaji tidak valid'); }
            $fW = gaji_file($bId . '#' . $gId);
            if (@file_put_contents($fW, $binW) === false) { fail('Folder data/gaji tidak bisa ditulis (permission 755/775)'); }
            gd_simpan_lokal('data/gaji/' . basename($fW), $db);
            $file = basename($fW);
        }

        $antre = [
            'id'        => uid($db, 'antre'),
            'tipe'      => 'gaji',
            'ref'       => $bId . '#' . $gId,
            'no_bkm'    => (string)($db['gaji'][$biW]['no_bkk'] ?? ''),
            'nama'      => (string)($itW['nama'] ?? ''),
            'no_hp'     => $hp,
            'pesan'     => $pesan,
            'gambar'    => $file,
            'status'    => 'antre',
            'percobaan' => 0,
            'dibuat'    => date('c'),
        ];
        $db['antre_wa'][] = $antre;
        $db['gaji'][$biW]['items'][$iiW]['wa'] = date('c');
        db_save($db);
        out(['ok' => true, 'antre' => $antre, 'pesan' => 'Slip gaji masuk antrean kirim WhatsApp'], 201);
    }

    /* ---------- hapus 1 pembayaran periode (jurnal ikut terhapus) ---------- */
    if ($method === 'DELETE' && $id) {
        $biD = null;
        foreach (($db['gaji'] ?? []) as $iB => $bX) { if ((string)($bX['id'] ?? '') === $id) { $biD = $iB; break; } }
        if ($biD === null) { fail('Pembayaran gaji tidak ditemukan', 404); }
        $bD = $db['gaji'][$biD];
        foreach (($bD['items'] ?? []) as $itD) {
            /* jurnal per akun pemasukan (baru: jurnal_ids[]) — data lama: jurnal_id tunggal */
            $jidList = is_array($itD['jurnal_ids'] ?? null) ? $itD['jurnal_ids'] : [];
            if (!$jidList && trim((string)($itD['jurnal_id'] ?? '')) !== '') { $jidList = [(string)$itD['jurnal_id']]; }
            foreach ($jidList as $jid) {
                $jid = (string)$jid;
                if ($jid === '') { continue; }
                $jD = find_by_id($db['jurnal'], $jid);
                $db['jurnal']    = array_values(array_filter($db['jurnal'], function ($x) use ($jid) { return (string)($x['id'] ?? '') !== $jid; }));
                $db['transaksi'] = array_values(array_filter($db['transaksi'], function ($t) use ($jid) {
                    return !(($t['ref'] ?? '') === $jid && ($t['ref_tipe'] ?? '') === 'jurnal');
                }));
                $db['pembayaran'] = array_values(array_filter($db['pembayaran'], function ($pb) use ($jid) {
                    return ($pb['jurnal_id'] ?? '') !== $jid;
                }));
                if ($jD) { sinkron_tl_jurnal($db, $jD); }
            }
            /* antrean slip yang belum terkirim ikut dibatalkan + file slip dihapus */
            $refD = (string)$bD['id'] . '#' . (string)($itD['guru_id'] ?? '');
            foreach (($db['antre_wa'] ?? []) as $iA => $aX) {
                if ((string)($aX['tipe'] ?? '') === 'gaji' && (string)($aX['ref'] ?? '') === $refD
                    && in_array((string)($aX['status'] ?? ''), ['antre', 'proses'], true)) {
                    $db['antre_wa'][$iA]['status']  = 'batal';
                    $db['antre_wa'][$iA]['catatan'] = 'Batch gaji dihapus';
                    $db['antre_wa'][$iA]['selesai'] = date('c');
                }
            }
            $fD = gaji_file($refD);
            gd_hapus_arsip('data/gaji/' . basename($fD), gd_setelan($db));   // hapus juga salinan di Drive
            if (is_file($fD)) { @unlink($fD); }
        }
        if (isset($db['antre_wa'])) { $db['antre_wa'] = array_values($db['antre_wa']); }
        $db['gaji'] = array_values(array_filter($db['gaji'], function ($x) use ($id) { return (string)($x['id'] ?? '') !== $id; }));
        db_save($db);
        out(['ok' => true, 'pesan' => 'Pembayaran gaji dihapus — jurnal & transaksi kas terkait ikut terhapus']);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * MUTASI KAS PER AKUN — Uang Saku / Tabungan / Tagihan Lain-lain
 * GET  p=mutasi&sub=<kode>&dari=&sampai=&q=&jenis_transaksi=&arah=masuk|keluar
 * ========================================================= */
if ($p === 'mutasi') {
    if ($method === 'GET') {
        $peta = [
            'uang-saku'    => 'Uang Saku',
            'tabungan'     => 'Tabungan',
            'tagihan-lain' => 'Tagihan Lain-lain',
        ];
        $kode = (string)($sub ?? '');
        $akun = $peta[$kode] ?? '';
        if ($akun === '' && isset($_GET['akun'])) {
            $cand = trim((string)$_GET['akun']);
            if (in_array($cand, akun_pemasukan_list($db), true)) { $akun = $cand; }
        }
        if ($akun === '') { fail('Jenis mutasi tidak dikenal', 404); }

        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $q      = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $jt     = isset($_GET['jenis_transaksi']) ? (string)$_GET['jenis_transaksi'] : '';
        $arah   = isset($_GET['arah']) ? (string)$_GET['arah'] : '';

        // seluruh mutasi utk akun ini (tanpa filter tanggal) — utk saldo awal
        $semua = [];
        foreach ($db['jurnal'] as $ord => $x) {
            $arahX = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            $cocok = ($arahX === 'masuk' && (string)($x['akun'] ?? '') === $akun)
                  || ($arahX === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akun);
            if (!$cocok) { continue; }
            $semua[] = ['ord' => $ord, 'j' => $x, 'arah' => $arahX];
        }
        usort($semua, function ($a, $b) {
            $c = strcmp((string)$a['j']['tanggal'], (string)$b['j']['tanggal']);
            return $c !== 0 ? $c : ($a['ord'] <=> $b['ord']);
        });

        /* filter per santri — seluruh perhitungan (saldo awal, list, rekap) ikut menyempit */
        $sidF = isset($_GET['santri_id']) ? trim((string)$_GET['santri_id']) : '';
        if ($sidF !== '') {
            $namaF = '';
            foreach ($db['santri'] as $s) {
                if ((string)$s['id'] === $sidF) { $namaF = lower(trim((string)$s['nama'])); break; }
            }
            if ($namaF === '') { fail('Santri tidak ditemukan', 404); }
            $semua = array_values(array_filter($semua, function ($m) use ($sidF, $namaF) {
                $x   = $m['j'];
                $sid = trim((string)($x['santri_id'] ?? ''));
                if ($sid !== '') { return $sid === $sidF; }
                return lower(trim((string)($x['nama'] ?? ''))) === $namaF;
            }));
        }

        // saldo awal kolom Data Santri (uang saku / tabungan / tagihan lain) + mutasi sebelum periode `dari`
        $saldo = saldo_awal_kas_khusus($db, $akun, $sidF);
        if ($dari !== '') {
            foreach ($semua as $m) {
                if ((string)$m['j']['tanggal'] < $dari) {
                    $saldo += $m['arah'] === 'masuk' ? (float)$m['j']['nominal'] : -(float)$m['j']['nominal'];
                }
            }
        }
        $saldoAwal = $saldo;

        $list = []; $totMasuk = 0.0; $totKeluar = 0.0;
        foreach ($semua as $m) {
            $x  = $m['j'];
            $tg = (string)$x['tanggal'];
            if ($dari !== '' && $tg < $dari) { continue; }
            if ($sampai !== '' && $tg > $sampai) { continue; }
            $n = (float)$x['nominal'];
            $saldo += $m['arah'] === 'masuk' ? $n : -$n;

            $akunX = (string)($x['akun'] ?? '');
            if ($akunX === '' && $m['arah'] === 'masuk') { $akunX = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
            $row = array_merge($x, [
                'arah'          => $m['arah'],
                'akun'          => $akunX,
                'label_tagihan' => jurnal_label_full($db, $x),
                'saldo'         => $saldo,
            ]);
            if ($jt !== '' && $jt !== 'semua' && (string)$row['jenis_transaksi'] !== $jt) { continue; }
            if ($arah !== '' && $arah !== 'semua' && $row['arah'] !== $arah) { continue; }
            if ($q !== '') {
                $hit = false;
                foreach (['nama', 'no_bkm', 'no_bkk', 'akun', 'sumber_dana', 'keterangan', 'label_tagihan'] as $fld) {
                    if (stripos((string)($row[$fld] ?? ''), $q) !== false) { $hit = true; break; }
                }
                if (!$hit) { continue; }
            }
            if ($m['arah'] === 'masuk') { $totMasuk += $n; } else { $totKeluar += $n; }
            $list[] = $row;
        }

        // rekap SALDO AKHIR PER SANTRI pada periode yang sama (tanpa filter q/jenis/arah)
        $perSantri = [];
        /* saldo awal kolom Data Santri — santri tanpa mutasi pun tetap muncul bila saldo awalnya isi */
        foreach ($db['santri'] as $sAw) {
            $idAw = (string)($sAw['id'] ?? '');
            if ($idAw === '') { continue; }
            if ($sidF !== '' && $idAw !== $sidF) { continue; }
            $nAw = saldo_awal_kas_khusus_santri($db, $akun, $idAw, '');
            if ($nAw == 0) { continue; }
            $perSantri['s:' . $idAw] = [
                'santri_id' => $idAw, 'nama' => (string)($sAw['nama'] ?? ''), 'kelas' => (string)($sAw['kelas'] ?? ''),
                'saldo_awal' => $nAw, 'masuk' => 0.0, 'keluar' => 0.0, 'saldo' => 0.0, 'jumlah' => 0,
            ];
        }
        foreach ($semua as $m) {
            $x   = $m['j'];
            $tg  = (string)$x['tanggal'];
            if ($dari !== '' && $tg < $dari) { $bagian = 'awal'; }
            elseif ($sampai !== '' && $tg > $sampai) { continue; }
            else { $bagian = 'periode'; }

            $sid  = trim((string)($x['santri_id'] ?? ''));
            $nama = trim((string)($x['nama'] ?? ''));
            if ($sid !== '')      { $key = 's:' . $sid; }
            elseif ($nama !== '') { $key = 'n:' . lower($nama); }
            else                  { $key = '__tanpa'; $nama = 'Tanpa Nama Santri'; }

            if (!isset($perSantri[$key])) {
                $perSantri[$key] = [
                    'santri_id' => $sid, 'nama' => $nama, 'kelas' => trim((string)($x['kelas'] ?? '')),
                    'saldo_awal' => 0.0, 'masuk' => 0.0, 'keluar' => 0.0, 'saldo' => 0.0, 'jumlah' => 0,
                ];
            }
            if ($perSantri[$key]['kelas'] === '' || $perSantri[$key]['kelas'] === '-') {
                $kl = trim((string)($x['kelas'] ?? ''));
                if ($kl !== '') { $perSantri[$key]['kelas'] = $kl; }
            }
            $n = (float)$x['nominal'];
            if ($bagian === 'awal') {
                $perSantri[$key]['saldo_awal'] += $m['arah'] === 'masuk' ? $n : -$n;
            } else {
                if ($m['arah'] === 'masuk') { $perSantri[$key]['masuk'] += $n; }
                else                        { $perSantri[$key]['keluar'] += $n; }
                $perSantri[$key]['jumlah']++;
            }
        }
        $rekapSantri = [];
        foreach ($perSantri as $r) {
            $r['saldo'] = $r['saldo_awal'] + $r['masuk'] - $r['keluar'];
            if ($r['masuk'] == 0 && $r['keluar'] == 0 && $r['saldo'] == 0) { continue; }
            $rekapSantri[] = $r;
        }
        usort($rekapSantri, function ($a, $b) {
            if ($a['saldo'] != $b['saldo']) { return $b['saldo'] <=> $a['saldo']; }
            return strcasecmp($a['nama'], $b['nama']);
        });

        out([
            'akun'          => $akun,
            'kode'          => $kode !== '' ? $kode : $akun,
            'saldo_awal'    => $saldoAwal,
            'saldo_akhir'   => $saldo,
            'total_masuk'   => $totMasuk,
            'total_keluar'  => $totKeluar,
            'jumlah'        => count($list),
            'per_santri'    => $rekapSantri,
            'total_saldo_santri' => array_sum(array_map(function ($r) { return $r['saldo']; }, $rekapSantri)),
            'list'          => $list,
        ]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * KWITANSI PENERIMAAN (nomor BKM) + ANTREAN KIRIM WHATSAPP
 * GET  p=kwitansi&q=&limit=            daftar BKM + token bot
 * GET  p=kwitansi&act=antre&token=     antrean utk bot WA Web (tipe/ref/gambar_url)
 * GET  p=kwitansi&act=gambar&token=&tipe=&ref=   PNG kwitansi / JPG surat utk bot
 * GET  p=kwitansi&act=riwayat          riwayat kirim (lokal)
 * POST p=kwitansi {act:'kirim-wa', no_bkm, no_hp, nama, pesan, gambar, tipe, ref}
 * POST p=kwitansi {act:'selesai'|'gagal', id, token, pesan}
 * ========================================================= */
function kwitansi_dir(): string {
    $d = __DIR__ . '/data/kwitansi';
    if (!is_dir($d)) { @mkdir($d, 0755, true); }
    return $d;
}
function kwitansi_file(string $noBkm): string {
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '_', $noBkm);
    return kwitansi_dir() . '/' . $safe . '.png';
}
/** Folder gambar surat tagihan (JPG hasil render browser) */
function surat_dir(): string {
    $d = __DIR__ . '/data/surat';
    if (!is_dir($d)) { @mkdir($d, 0755, true); }
    return $d;
}
function surat_file(string $nomor): string {
    $safe = preg_replace('/[^A-Za-z0-9_-]/', '_', $nomor);
    return surat_dir() . '/' . $safe . '.jpg';
}
/** Token rahasia utk bot WA Web — dibuat otomatis saat pertama diminta */
function wa_token(array &$db): string {
    $t = (string)($db['pengaturan']['wa_token'] ?? '');
    if ($t === '') {
        $t = bin2hex(random_bytes(16));
        $db['pengaturan']['wa_token'] = $t;
        db_save($db);
    }
    return $t;
}
function wa_token_ok(array $db, string $token): bool {
    return $token !== '' && hash_equals((string)($db['pengaturan']['wa_token'] ?? ''), $token);
}

/* =========================================================
 * SALDO AKUN PEMASUKAN — rekap saldo awal/masuk/keluar/akhir per akun
 * GET p=saldo-akun&dari=&sampai=
 * ========================================================= */
if ($p === 'saldo-akun') {
    if ($method === 'GET') {
        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';

        $rows = [];
        foreach (akun_pemasukan_list($db) as $nama) {
            $rows[$nama] = ['nama' => $nama, 'saldo_awal' => 0.0, 'masuk' => 0.0, 'keluar' => 0.0];
        }

        foreach ($db['jurnal'] as $x) {
            $arah = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            if ($arah === 'masuk') {
                $akunX = trim((string)($x['akun'] ?? ''));
                if ($akunX === '') { $akunX = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
                $sign = 1;
            } else {
                $akunX = trim((string)($x['sumber_dana'] ?? ''));
                $sign  = -1;
            }
            if ($akunX === '') { continue; }
            if (!isset($rows[$akunX])) {
                $rows[$akunX] = ['nama' => $akunX, 'saldo_awal' => 0.0, 'masuk' => 0.0, 'keluar' => 0.0];
            }

            $tg = (string)$x['tanggal'];
            $n  = (float)$x['nominal'];
            if ($sampai !== '' && $tg > $sampai) { continue; }
            if ($dari !== '' && $tg < $dari) {
                $rows[$akunX]['saldo_awal'] += $sign * $n;
                continue;
            }
            if ($sign > 0) { $rows[$akunX]['masuk']  += $n; }
            else           { $rows[$akunX]['keluar'] += $n; }
        }

        /* dasar saldo awal tiap akun:
           tahun > 2026 → saldo akhir tahun sebelumnya (carry-over; sudah memuat saldo
                          awal manual + saldo awal kas khusus — jangan ditambah lagi)
           tahun 2026   → saldo awal manual (Kelola Akun) + saldo awal kas khusus       */
        $carryAkun = (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun']))
            ? ($db['saldo_awal_tahun']['akun'] ?? []) : null;
        if ($carryAkun !== null) {
            foreach (array_keys($rows) as $namaR) {
                $tamb = (float)($carryAkun[$namaR] ?? 0.0);
                if ($tamb != 0.0) { $rows[$namaR]['saldo_awal'] += $tamb; }
            }
        } else {
            /* saldo awal manual per akun (Pengaturan → Kelola Akun — kolom Saldo Awal) */
            foreach (array_keys($rows) as $namaR) {
                $tamb = akun_saldo_awal($db, (string)$namaR);
                if ($tamb != 0.0) { $rows[$namaR]['saldo_awal'] += $tamb; }
            }
            /* saldo awal kolom Data Santri utk akun kas khusus (uang saku / tabungan / tagihan lain) */
            foreach (kas_khusus_akun_list() as $akunK) {
                if (!isset($rows[$akunK])) { continue; }
                $rows[$akunK]['saldo_awal'] += saldo_awal_kas_khusus($db, $akunK);
            }
        }

        $list = [];
        foreach ($rows as $r) {
            $r['saldo_akhir'] = $r['saldo_awal'] + $r['masuk'] - $r['keluar'];
            if ($r['masuk'] == 0 && $r['keluar'] == 0 && $r['saldo_awal'] == 0 && $r['saldo_akhir'] == 0) { continue; }
            $list[] = $r;
        }
        usort($list, function ($a, $b) { return strcasecmp($a['nama'], $b['nama']); });

        out([
            'dari'           => $dari,
            'sampai'         => $sampai,
            'list'           => $list,
            'total_saldo_awal'  => array_sum(array_column($list, 'saldo_awal')),
            'total_masuk'       => array_sum(array_column($list, 'masuk')),
            'total_keluar'      => array_sum(array_column($list, 'keluar')),
            'total_saldo_akhir' => array_sum(array_column($list, 'saldo_akhir')),
        ]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * KAS KHUSUS KELUAR — halaman khusus pengguna UPJ
 *   "Saldo Pengeluaran" = SALDO BERJALAN jurnal yang dicatat lewat halaman ini
 *   (baris berpenanda pencatat=upj — sumber dana bebas, kas khusus maupun
 *   Kas/Bank dsb.): mulai 0, tiap entry/tarik tunai mengurangi,
 *   hapus membatalkan → bisa minus. Saldo riil 3 akun kas khusus tetap dikirim
 *   terpisah sebagai saldo_kas_khusus + pot[] (dipakai batas tarik tunai).
 * GET  p=kaskus-keluar&dari=&sampai=&q=
 *      → {saldo_pengeluaran, saldo_kas_khusus, pot[], riwayat[], total_keluar, jumlah, akun_keluar[], kas_khusus[]}
 *      riwayat & saldo mengikuti filter tanggal (q hanya menyaring riwayat/tabel)
 * POST p=kaskus-keluar&act=tarik-tunai {tanggal, nominal, keterangan, sumber}
 *      → jurnal kas keluar (akun "Tarik Tunai Kas Khusus", jenis Cas = kas/cash admin)
 *        ditandai pencatat=upj — transaksi ikut tercatat di Jurnal Kas admin
 * POST p=kaskus-keluar&act=tarik-admin {tanggal, nominal, keterangan}
 *      → tarik tunai DARI Saldo Kas admin: kas admin turun (transaksi keluar) dan
 *        saldo pengeluaran UPJ NAIK (minus menyusut) — jurnal kas keluar ditandai
 *        tipe=setor-admin, sumber_dana kosong (tak masuk laporan per-akun kas khusus)
 * ========================================================= */
if ($p === 'kaskus-keluar') {
    /** saldo berjalan satu akun kas khusus: saldo awal kolom Data Santri + seluruh mutasi jurnal */
    $kaskus_saldo = function (array $db, string $akunK): float {
        $s = saldo_awal_kas_khusus($db, $akunK);
        foreach ($db['jurnal'] as $x) {
            $arahX = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            if ($arahX === 'masuk' && (string)($x['akun'] ?? '') === $akunK) { $s += (float)$x['nominal']; }
            elseif ($arahX === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akunK) { $s -= (float)$x['nominal']; }
        }
        return $s;
    };

    if ($method === 'GET') {
        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $q      = isset($_GET['q']) ? trim((string)$_GET['q']) : '';

        $pot = []; $total = 0.0;
        foreach (kas_khusus_akun_list() as $akunK) {
            $s  = $kaskus_saldo($db, $akunK);
            $mk = 0.0; $kl = 0.0;
            foreach ($db['jurnal'] as $x) {
                $arahX = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
                if ($arahX === 'masuk' && (string)($x['akun'] ?? '') === $akunK)      { $mk += (float)$x['nominal']; }
                elseif ($arahX === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akunK) { $kl += (float)$x['nominal']; }
            }
            $pot[]  = ['akun' => $akunK, 'saldo' => $s, 'masuk' => $mk, 'keluar' => $kl];
            $total += $s;
        }

        /* riwayat = kas keluar yang DICATAT LEWAT HALAMAN INI (penanda pencatat=upj) — sumber dana bebas — terbaru dulu */
        $riw = [];
        foreach ($db['jurnal'] as $ord => $x) {
            if (($x['arah'] ?? '') !== 'keluar') { continue; }
            if ((string)($x['pencatat'] ?? '') !== 'upj') { continue; }
            $riw[] = ['ord' => $ord, 'j' => $x];
        }
        usort($riw, function ($a, $b) {
            $c = strcmp((string)$b['j']['tanggal'], (string)$a['j']['tanggal']);
            return $c !== 0 ? $c : ($b['ord'] <=> $a['ord']);
        });

        /* saldo berjalan UPJ: mulai 0, tiap kas keluar yang dicatat di sini mengurangi (bisa minus) */
        $list = []; $totKeluar = 0.0; $jml = 0; $saldoUPJ = 0.0;
        foreach ($riw as $r) {
            $x  = $r['j'];
            $tg = (string)$x['tanggal'];
            if ($dari !== '' && $tg < $dari) { continue; }
            if ($sampai !== '' && $tg > $sampai) { continue; }
            /* setor-admin (tarik tunai dari kas admin) menaikkan saldo; entry/tarik tunai biasa menurunkan */
            if ((string)($x['tipe'] ?? '') === 'setor-admin') { $saldoUPJ += (float)$x['nominal']; }
            else { $saldoUPJ -= (float)$x['nominal']; }
            $totKeluar  += (float)$x['nominal'];
            if ($q !== '') {
                $hit = false;
                foreach (['nama', 'no_bkk', 'akun', 'sumber_dana', 'keterangan'] as $fld) {
                    if (stripos((string)($x[$fld] ?? ''), $q) !== false) { $hit = true; break; }
                }
                if (!$hit) { continue; }
            }
            $list[] = $x;
            $jml++;
        }

        out([
            'saldo_pengeluaran' => $saldoUPJ,          // saldo berjalan jurnal UPJ (mulai 0, bisa minus)
            'saldo_kas_khusus'  => $total,             // gabungan saldo riil 3 akun kas khusus
            'pot'               => $pot,
            'riwayat'           => $list,
            'total_keluar'      => $totKeluar,
            'jumlah'            => $jml,
            'akun_keluar'       => akun_pengeluaran_list($db),
            'kas_khusus'        => kas_khusus_akun_list(),
        ]);
    }

    if ($method === 'POST' && $act === 'tarik-tunai') {
        $tanggal = trim((string)($body['tanggal'] ?? ''));
        $nominal = angka_import($body['nominal'] ?? null);
        $ket     = trim((string)($body['keterangan'] ?? ''));
        $sumber  = trim((string)($body['sumber'] ?? ''));
        if ($tanggal === '') { $tanggal = db_tanggal_sekarang($db); }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $tanggal)) { fail('Tanggal tidak valid'); }
        if ($nominal === null || $nominal <= 0) { fail('Nominal harus lebih dari 0'); }
        if (!in_array($sumber, kas_khusus_akun_list(), true)) { fail('Sumber dana harus salah satu akun kas khusus'); }

        $saldoPot = $kaskus_saldo($db, $sumber);
        if ($nominal > $saldoPot) {
            fail('Saldo ' . $sumber . ' tidak mencukupi — saldo saat ini ' . rupiah($saldoPot));
        }

        $akunKeluar = 'Tarik Tunai Kas Khusus';
        if (!in_array($akunKeluar, akun_pengeluaran_list($db), true)) {
            $akunKeluar = (string)(akun_pengeluaran_list($db)[0] ?? '');
        }
        if ($akunKeluar === '') { fail('Belum ada akun pengeluaran'); }

        $noBkk = bkk_nomor($db, true, $sumber);
        $j = [
            'id'              => uid($db, 'jurnal'),
            'tanggal'         => $tanggal,
            'no_bkk'          => $noBkk,
            'arah'            => 'keluar',
            'santri_id'       => '',
            'nama'            => '',
            'kelas'           => '-',
            'jenis_transaksi' => 'Cas',        // kas/cash admin — bukan bank
            'tagihan_jenis'   => '',
            'akun'            => $akunKeluar,
            'sumber_dana'     => $sumber,
            'nominal'         => $nominal,
            'keterangan'      => $ket !== '' ? $ket : 'Tarik tunai ' . $sumber,
            'dibayarkan'      => '',
            'dibuat'          => date('c'),
        ];
        if ($AKSES_UPJ) { $j['pencatat'] = 'upj'; }   // penanda: dicatat lewat halaman UPJ
        $db['jurnal'][] = $j;

        $kat = kategori_jurnal_keluar($db);
        $db['transaksi'][] = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tanggal,
            'jenis'       => 'keluar',
            'kategori_id' => $kat['id'],
            'jumlah'      => $nominal,
            'keterangan'  => $noBkk . ' • ' . $akunKeluar . ' ← ' . $sumber
                          . ' • Tarik tunai' . ($ket !== '' ? ' • ' . $ket : ''),
            'ref'         => $j['id'],
            'ref_tipe'    => 'jurnal',
            'dibuat'      => date('c'),
        ];
        sinkron_tl_jurnal($db, $j);
        db_save($db);

        /* saldo berjalan jurnal UPJ (mulai 0, bisa minus) — seluruh kas keluar yang dicatat lewat halaman ini;
           baris setor-admin (tarik tunai dari kas admin) justru menaikkan saldo */
        $totUPJ = 0.0;
        foreach ($db['jurnal'] as $x) {
            if (($x['arah'] ?? '') !== 'keluar') { continue; }
            if ((string)($x['pencatat'] ?? '') !== 'upj') { continue; }
            if ((string)($x['tipe'] ?? '') === 'setor-admin') { $totUPJ -= (float)$x['nominal']; }
            else { $totUPJ += (float)$x['nominal']; }
        }
        $totBaru = 0.0;
        foreach (kas_khusus_akun_list() as $akunK) { $totBaru += $kaskus_saldo($db, $akunK); }
        $j['saldo_pengeluaran'] = -$totUPJ;
        $j['saldo_kas_khusus']  = $totBaru;
        out($j, 201);
    }

    /* Tarik tunai dari Saldo Kas ADMIN → kas admin berkurang, saldo pengeluaran UPJ naik (minus menyusut) */
    if ($method === 'POST' && $act === 'tarik-admin') {
        $tanggal = trim((string)($body['tanggal'] ?? ''));
        $nominal = angka_import($body['nominal'] ?? null);
        $ket     = trim((string)($body['keterangan'] ?? ''));
        if ($tanggal === '') { $tanggal = db_tanggal_sekarang($db); }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $tanggal)) { fail('Tanggal tidak valid'); }
        if ($nominal === null || $nominal <= 0) { fail('Nominal harus lebih dari 0'); }

        $kasAdmin = (float)hitung_saldo($db)['saldo'];
        if ($nominal > $kasAdmin) {
            fail('Saldo kas admin tidak mencukupi — saldo saat ini ' . rupiah($kasAdmin));
        }

        $akunKeluar = 'Tarik Tunai Kas Admin';
        if (!in_array($akunKeluar, akun_pengeluaran_list($db), true)) {
            $akunKeluar = (string)(akun_pengeluaran_list($db)[0] ?? '');
        }
        if ($akunKeluar === '') { fail('Belum ada akun pengeluaran'); }

        $noBkk = bkk_nomor($db, true, '');
        $j = [
            'id'              => uid($db, 'jurnal'),
            'tanggal'         => $tanggal,
            'no_bkk'          => $noBkk,
            'arah'            => 'keluar',
            'santri_id'       => '',
            'nama'            => '',
            'kelas'           => '-',
            'jenis_transaksi' => 'Cas',        // kas/cash admin — bukan bank
            'tagihan_jenis'   => '',
            'akun'            => $akunKeluar,
            'sumber_dana'     => '',           // kosong → baris tidak masuk laporan per-akun kas khusus
            'tipe'            => 'setor-admin',// penanda: menaikkan saldo pengeluaran UPJ
            'nominal'         => $nominal,
            'keterangan'      => $ket !== '' ? $ket : 'Tarik tunai kas admin',
            'dibayarkan'      => '',
            'dibuat'          => date('c'),
            'pencatat'        => 'upj',        // selalu tercatat di halaman UPJ (penyesuaian saldo UPJ)
        ];
        $db['jurnal'][] = $j;

        $kat = kategori_jurnal_keluar($db);
        $db['transaksi'][] = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tanggal,
            'jenis'       => 'keluar',
            'kategori_id' => $kat['id'],
            'jumlah'      => $nominal,
            'keterangan'  => $noBkk . ' • ' . $akunKeluar . ' • Tarik tunai kas admin'
                          . ($ket !== '' ? ' • ' . $ket : ''),
            'ref'         => $j['id'],
            'ref_tipe'    => 'jurnal',
            'dibuat'      => date('c'),
        ];
        db_save($db);

        /* saldo berjalan jurnal UPJ — setor-admin menaikkan (lihat GET & tarik-tunai di atas) */
        $totUPJ = 0.0;
        foreach ($db['jurnal'] as $x) {
            if (($x['arah'] ?? '') !== 'keluar') { continue; }
            if ((string)($x['pencatat'] ?? '') !== 'upj') { continue; }
            if ((string)($x['tipe'] ?? '') === 'setor-admin') { $totUPJ -= (float)$x['nominal']; }
            else { $totUPJ += (float)$x['nominal']; }
        }
        $totBaru = 0.0;
        foreach (kas_khusus_akun_list() as $akunK) { $totBaru += $kaskus_saldo($db, $akunK); }
        $j['saldo_pengeluaran'] = -$totUPJ;
        $j['saldo_kas_khusus']  = $totBaru;
        out($j, 201);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * KREDITUR — nama kreditur + rekap hutang:
 *   total MASUK dari akun pemasukan "Hutang"
 *   total KELUAR dari akun pengeluaran "Biaya Angsuran Hutang"
 *   SALDO AWAL HUTANG per kreditur (pinjaman yang sudah ada sebelum aplikasi dipakai)
 *   → sisa/saldo hutang = saldo_awal + masuk − keluar
 * GET    p=kreditur&dari=&sampai=          → {list[], riwayat[], total_masuk, total_keluar, saldo_awal, sisa, akun_masuk, akun_keluar}
 * POST   p=kreditur {nama, catatan?, saldo_awal?} → tambah nama kreditur
 * PUT    p=kreditur {id, saldo_awal}       → ubah saldo awal hutang satu kreditur (boleh minus)
 * DELETE p=kreditur&id=KRE-00001           → hapus nama kreditur
 * ========================================================= */
if ($p === 'kreditur') {
    if ($method === 'GET') {
        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $kid    = isset($_GET['id']) ? trim((string)$_GET['id']) : '';
        /* nama akun bisa di-rename di Pengaturan → terjemahkan dulu */
        $akunMasuk  = akun_resolve($db, 'Hutang');
        $akunKeluar = akun_resolve($db, 'Biaya Angsuran Hutang');

        $list = [];
        foreach (($db['kreditur'] ?? []) as $k) {
            $list[] = [
                'id'         => (string)($k['id'] ?? ''),
                'nama'       => (string)($k['nama'] ?? ''),
                'catatan'    => (string)($k['catatan'] ?? ''),
                'saldo_awal' => (float)($k['saldo_awal'] ?? 0),   /* saldo awal hutang — pinjaman s/d sebelum periode */
                'dibuat'     => (string)($k['dibuat'] ?? ''),
            ];
        }
        /* daftar ringan utk datalist form Jurnal Kas — tanpa rekap & riwayat */
        if ((string)($_GET['act'] ?? '') === 'daftar') { out(['list' => $list]); }

        $totalMasuk  = 0.0;
        $totalKeluar = 0.0;
        $riwayat     = [];
        foreach ($db['jurnal'] as $x) {
            $arah = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
            if ($arah === 'masuk') {
                $akunX = trim((string)($x['akun'] ?? ''));
                if ($akunX === '') { $akunX = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
                if ($akunX !== $akunMasuk) { continue; }
            } else {
                $akunX = trim((string)($x['akun'] ?? ''));
                if ($akunX !== $akunKeluar) { continue; }
            }
            $tg = (string)$x['tanggal'];
            if ($sampai !== '' && $tg > $sampai) { continue; }
            if ($dari !== '' && $tg < $dari) { continue; }

            /* nama kreditur transaksi — field "nama"; kas keluar tua bisa hanya mengisi "dibayarkan" */
            $nKred = trim((string)($x['nama'] ?? ''));
            if ($nKred === '') { $nKred = trim((string)($x['dibayarkan'] ?? '')); }
            $xKid = '';
            if ($nKred !== '') {
                foreach ($list as $k) {
                    if (strcasecmp($k['nama'], $nKred) === 0) { $xKid = $k['id']; $nKred = $k['nama']; break; }
                }
            }
            if ($kid !== '' && $xKid !== $kid) { continue; }

            $n = (float)$x['nominal'];
            if ($arah === 'masuk') { $totalMasuk += $n; }
            else                   { $totalKeluar += $n; }

            $noX = $arah === 'masuk' ? (string)($x['no_bkm'] ?? '') : (string)($x['no_bkk'] ?? '');
            $ket = trim((string)($x['keterangan'] ?? ''));
            if ($ket === '') { $ket = $nKred; }
            if ($ket === '') { $ket = $akunX; }
            $riwayat[] = [
                'id'          => (string)($x['id'] ?? ''),
                'tanggal'     => $tg,
                'nomor'       => $noX,
                'arah'        => $arah,
                'akun'        => $akunX,
                'kreditur'    => $nKred,
                'kreditur_id' => $xKid,
                'keterangan'  => $ket,
                'nominal'     => $n,
            ];
        }
        usort($riwayat, function ($a, $b) {
            $c = strcmp($b['tanggal'], $a['tanggal']);
            return $c !== 0 ? $c : strcmp($b['id'], $a['id']);
        });

        /* rekap tiap kreditur — dihitung dari riwayat yang sudah lolos filter tanggal */
        if ($kid !== '') {
            $list = array_values(array_filter($list, function ($k) use ($kid) { return $k['id'] === $kid; }));
            if (!$list) { fail('Kreditur tidak ditemukan', 404); }
        }
        $rekap = [];
        foreach ($list as $k) { $rekap[$k['id']] = ['masuk' => 0.0, 'keluar' => 0.0, 'jumlah' => 0]; }
        $tanpa = [];
        foreach ($riwayat as $r) {
            if ($r['kreditur_id'] !== '' && isset($rekap[$r['kreditur_id']])) {
                $rekap[$r['kreditur_id']]['jumlah']++;
                if ($r['arah'] === 'masuk') { $rekap[$r['kreditur_id']]['masuk'] += $r['nominal']; }
                else                        { $rekap[$r['kreditur_id']]['keluar'] += $r['nominal']; }
                continue;
            }
            $nm = $r['kreditur'] !== '' ? $r['kreditur'] : '(tanpa nama kreditur)';
            $kn = strtolower($nm);
            if (!isset($tanpa[$kn])) { $tanpa[$kn] = ['nama' => $nm, 'masuk' => 0.0, 'keluar' => 0.0, 'jumlah' => 0]; }
            $tanpa[$kn]['jumlah']++;
            if ($r['arah'] === 'masuk') { $tanpa[$kn]['masuk'] += $r['nominal']; }
            else                        { $tanpa[$kn]['keluar'] += $r['nominal']; }
        }
        $totAwal = 0.0;
        foreach ($list as &$k) {
            $r = $rekap[$k['id']];
            $k['total_masuk']  = $r['masuk'];
            $k['total_keluar'] = $r['keluar'];
            /* saldo hutang = saldo awal + pinjaman masuk − angsuran keluar */
            $k['sisa']         = $k['saldo_awal'] + $r['masuk'] - $r['keluar'];
            $k['jumlah']       = $r['jumlah'];
            $totAwal          += $k['saldo_awal'];
        }
        unset($k);
        $tanpa = array_values($tanpa);
        usort($tanpa, function ($a, $b) { return $b['jumlah'] - $a['jumlah']; });

        out([
            'dari'              => $dari,
            'sampai'            => $sampai,
            'akun_masuk'        => $akunMasuk,
            'akun_keluar'       => $akunKeluar,
            'total_masuk'       => $totalMasuk,
            'total_keluar'      => $totalKeluar,
            'saldo_awal'        => $totAwal,
            'sisa'              => $totAwal + $totalMasuk - $totalKeluar,
            'jumlah_transaksi'  => count($riwayat),
            'list'              => $list,
            'tanpa'             => $tanpa,
            'riwayat'           => $riwayat,
        ]);
    }

    if ($method === 'POST') {
        $nama    = trim((string)($body['nama'] ?? ''));
        $catatan = trim((string)($body['catatan'] ?? ''));
        if ($nama === '') { fail('Nama kreditur wajib diisi'); }
        /* saldo awal hutang — pinjaman yang sudah berjalan sebelum aplikasi dipakai (boleh minus) */
        $saldoAwal = 0.0;
        if (array_key_exists('saldo_awal', $body) && $body['saldo_awal'] !== '' && $body['saldo_awal'] !== null) {
            if (!is_numeric($body['saldo_awal'])) { fail('Saldo awal hutang harus angka'); }
            $saldoAwal = (float)$body['saldo_awal'];
        }
        if (!isset($db['kreditur']) || !is_array($db['kreditur'])) { $db['kreditur'] = []; }
        foreach ($db['kreditur'] as $k) {
            if (strcasecmp((string)($k['nama'] ?? ''), $nama) === 0) { fail('Nama kreditur sudah ada', 409); }
        }
        $k = [
            'id'         => uid($db, 'kreditur'),
            'nama'       => $nama,
            'catatan'    => $catatan,
            'saldo_awal' => $saldoAwal,
            'dibuat'     => date('c'),
        ];
        $db['kreditur'][] = $k;
        db_save($db);
        out($k, 201);
    }

    if ($method === 'PUT') {
        $kidU = trim((string)($body['id'] ?? ''));
        if ($kidU === '') { fail('id kreditur wajib diisi'); }
        if (!array_key_exists('saldo_awal', $body)) { fail('saldo_awal wajib diisi'); }
        if (!is_numeric($body['saldo_awal'])) { fail('Saldo awal hutang harus angka'); }
        $v    = (float)$body['saldo_awal'];
        $ada  = false;
        /* foreach by-reference HARUS lewat variabel — ($db['kreditur'] ?? []) menyalin array,
           edit-nya hilang & db_save menyimpan data lama (PUT tampak sukses padahal tidak tersimpan) */
        if (!isset($db['kreditur']) || !is_array($db['kreditur'])) { $db['kreditur'] = []; }
        foreach ($db['kreditur'] as &$kU) {
            if ((string)($kU['id'] ?? '') === $kidU) { $kU['saldo_awal'] = $v; $ada = true; break; }
        }
        unset($kU);
        if (!$ada) { fail('Kreditur tidak ditemukan', 404); }
        db_save($db);
        out(['id' => $kidU, 'saldo_awal' => $v]);
    }

    if ($method === 'DELETE' && $id) {
        $ada = false;
        foreach (($db['kreditur'] ?? []) as $k) {
            if ((string)($k['id'] ?? '') === $id) { $ada = true; break; }
        }
        if (!$ada) { fail('Kreditur tidak ditemukan', 404); }
        $db['kreditur'] = array_values(array_filter($db['kreditur'], function ($k) use ($id) {
            return (string)($k['id'] ?? '') !== $id;
        }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * SALDO BANK & CASH — kartu saldo per kanal + tarik tunai bank → cash
 * GET    p=saldo-bank                                  → banks[](+awal), cash, total,
 *                                                        saldo_awal_bank{}, saldo_awal_cash,
 *                                                        saldo_awal_kas_tunai, carry, riwayat[]
 * POST   p=saldo-bank&act=saldo-awal {BRI,BSI,BPD,CAS?} → simpan saldo awal bank (nambah total)
 *                                                        & kas tunai (pengaturan.saldo_awal)
 * POST   p=saldo-bank&act=tarik-tunai {bank,tanggal,nominal,keterangan}
 * DELETE p=saldo-bank&id=TRK-00001                     → batalkan tarik tunai
 * ========================================================= */
if ($p === 'saldo-bank') {
    if ($method === 'GET') {
        $s  = saldo_bank_cash($db);
        $aw = saldo_awal_bank_efektif($db);
        $banks = [];
        foreach (daftar_bank() as $kode) {
            $banks[] = ['kode' => $kode, 'nama' => 'Bank ' . $kode, 'saldo' => $s[$kode], 'awal' => $aw[$kode]];
        }
        out([
            'banks'   => $banks,
            'cash'    => $s['Cas'],
            'total'   => $s['total'],
            /* saldo riil 3 akun kas khusus — hanya tampilan (uang santri); mutasinya
               sudah ikut Saldo CASH (lewat Cas) atau saldo bank */
            'kas_khusus' => $s['kas_khusus'],
            /* saldo awal kas khusus (kolom Data Santri) — dikurangi saat membentuk
               `cash`, dipakai tabel Rekonsiliasi di halaman Saldo Akun Pemasukan */
            'kas_khusus_awal' => $s['kas_khusus_awal'],
            'riwayat' => array_reverse($db['tarik_tunai'] ?? []),
            'saldo_awal_bank' => $aw,
            /* saldo awal efektif kas — hanya untuk tampilan tahun carry-over */
            'saldo_awal_cash'   => saldo_awal_cash($db),
            /* kas tunai saja — baris "Saldo awal kas tunai" di kartu & pra-isi modal
               (saldo awal akun pemasukan TIDAK ikut Saldo CASH) */
            'saldo_awal_kas_tunai' => (float)($db['pengaturan']['saldo_awal'] ?? 0),
            /* saldo awal akun pemasukan (Kelola Akun) — jembatan kartu kanal → kartu Saldo Akhir,
               dipakai tabel Rekonsiliasi di halaman Saldo Akun Pemasukan */
            'saldo_awal_akun_pemasukan' => saldo_awal_akun_pemasukan($db),
            /* true → tahun > 2026, saldo awal bank/kas otomatis dari saldo akhir tahun sebelumnya */
            'carry'   => isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun']),
        ]);
    }

    if ($method === 'POST' && $act === 'saldo-awal') {
        $simpan = [];
        foreach (daftar_bank() as $kode) {
            if (!array_key_exists($kode, $body)) { fail('Saldo awal ' . $kode . ' wajib diisi'); }
            $raw = $body[$kode];
            if ($raw === '' || $raw === null) { $simpan[$kode] = 0.0; continue; }
            if (!is_numeric($raw)) { fail('Saldo awal ' . $kode . ' harus angka'); }
            $simpan[$kode] = (float)$raw;
        }
        $db['pengaturan']['saldo_awal_bank'] = $simpan;
        if (array_key_exists('CAS', $body)) {
            $raw = $body['CAS'];
            if ($raw === '' || $raw === null) { $db['pengaturan']['saldo_awal'] = 0.0; }
            elseif (!is_numeric($raw)) { fail('Saldo awal kas tunai harus angka'); }
            else { $db['pengaturan']['saldo_awal'] = (float)$raw; }
        }
        db_save($db);
        $s = saldo_bank_cash($db);
        $aw = saldo_awal_bank_efektif($db);
        out([
            'ok'              => true,
            'saldo_awal_bank' => $aw,
            'banks'           => array_map(function ($k) use ($s, $aw) { return ['kode' => $k, 'saldo' => $s[$k], 'awal' => $aw[$k]]; }, daftar_bank()),
            'cash'            => $s['Cas'],
            'total'           => $s['total'],
            'saldo_awal_cash' => saldo_awal_cash($db),
            'saldo_awal_kas_tunai' => (float)($db['pengaturan']['saldo_awal'] ?? 0),
        ]);
    }

    if ($method === 'POST' && $act === 'tarik-tunai') {
        $bank   = strtoupper(trim((string)($body['bank'] ?? '')));
        $tanggal = trim((string)($body['tanggal'] ?? ''));
        $nominal = angka_import($body['nominal'] ?? null);
        $ket     = trim((string)($body['keterangan'] ?? ''));
        if (!in_array($bank, ['BRI', 'BSI', 'BPD'], true)) { fail('Bank tidak valid'); }
        if ($tanggal === '') { $tanggal = db_tanggal_sekarang($db); }
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $tanggal)) { fail('Tanggal tidak valid'); }
        if ($nominal === null || $nominal <= 0) { fail('Nominal harus > 0'); }

        $s = saldo_bank_cash($db);
        if ($nominal > $s[$bank]) {
            fail('Saldo ' . $bank . ' tidak mencukupi — saldo saat ini ' . rupiah($s[$bank]));
        }

        $rec = [
            'id'         => uid($db, 'tarik_tunai'),
            'tanggal'    => $tanggal,
            'bank'       => $bank,
            'nominal'    => $nominal,
            'keterangan' => $ket,
            'dibuat'     => date('c'),
        ];
        $db['tarik_tunai'][] = $rec;
        db_save($db);
        out($rec, 201);
    }

    if ($method === 'DELETE' && $id) {
        $sebelum = count($db['tarik_tunai'] ?? []);
        $db['tarik_tunai'] = array_values(array_filter($db['tarik_tunai'] ?? [], function ($x) use ($id) {
            return (string)($x['id'] ?? '') !== $id;
        }));
        if (count($db['tarik_tunai']) === $sebelum) { fail('Riwayat tarik tunai tidak ditemukan', 404); }
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * SURAT TAGIHAN SANTRI — rekap tagihan belum lunas per santri utk dicetak
 * GET  p=surat-tagihan&act=riwayat      → riwayat nomor surat terbit (terbaru dulu)
 * GET  p=surat-tagihan&santri_id=       → data surat + nomor berikutnya
 * POST p=surat-tagihan&act=terbit       → terbitkan/sinkronkan nomor + simpan riwayat
 * POST p=surat-tagihan&act=kirim-wa     → simpan JPG surat + antre kirim WhatsApp
 * ========================================================= */
if ($p === 'surat-tagihan') {
    /* ---------- riwayat nomor terbit (untuk pilih ulang / info WA) ---------- */
    if ($method === 'GET' && $act === 'riwayat') {
        out(['list' => array_slice(array_reverse($db['surat_terbit'] ?? []), 0, 300)]);
    }

    if ($method === 'GET') {
        $sid = isset($_GET['santri_id']) ? trim((string)$_GET['santri_id']) : '';
        $raw = $sid !== '' ? find_by_id($db['santri'], $sid) : null;
        if (!$raw) { fail('Santri tidak ditemukan', 404); }
        $s = santri_bersih($raw, $db);

        /* semua tagihan sisa > 0 — termasuk jenis/custom apa pun ("tagihan lain" ikut bila ada saldonya) */
        $bayarPer = [];
        foreach ($db['pembayaran'] as $pb) {
            $tid = (string)($pb['tagihan_id'] ?? '');
            if ($tid === '') { continue; }
            $bayarPer[$tid] = ($bayarPer[$tid] ?? 0.0) + (float)($pb['jumlah'] ?? 0);
        }
        $rows = [];
        $adaTl = false;
        foreach ($db['tagihan'] as $t) {
            if ((string)($t['santri_id'] ?? '') !== $sid) { continue; }
            $sisa = max(0.0, (float)($t['nominal'] ?? 0) - ($bayarPer[(string)$t['id']] ?? 0.0));
            if ($sisa <= 0) { continue; }
            $jn = find_by_id($db['jenis_tagihan'], (string)($t['jenis_id'] ?? ''));
            $namaJenis = $jn ? (string)$jn['nama'] : 'Tagihan';
            $periode   = (string)($t['periode'] ?? '');
            /* label bulanan: "Infaq Wajib September" — sisanya nama jenis saja */
            $label = tagihan_label($jn, $periode);
            $dibayar = (float)($t['nominal'] ?? 0) - $sisa;
            $rows[] = [
                'label'     => $label,
                'jenis'     => $namaJenis,
                'periode'   => $periode,
                'nominal'   => (float)($t['nominal'] ?? 0),
                'dibayar'   => $dibayar,
                'sisa'      => $sisa,
                'tampil_sisa' => tagihan_tampil_sisa($db, $t),
                'status'    => $dibayar <= 0 ? 'belum' : ($dibayar >= (float)$t['nominal'] ? 'lunas' : 'sebagian'),
            ];
            if (($jn && strtolower((string)($jn['key'] ?? '')) === 'tagihan_lain')
                || strtolower($namaJenis) === 'tagihan lain') { $adaTl = true; }
        }
        /* Tagihan Lain dari saldo MINUS kas — tampil walau baris tagihannya belum pernah dibuat
           (baris TL hanya tercipta saat Generate; jalur saldo/jurnal hanya memperbarui baris yang ada) */
        if (!$adaTl) {
            $saldoTl = saldo_kas_khusus_santri($db, 'Tagihan Lain-lain', $sid, (string)$s['nama']);
            if ($saldoTl < -0.01) {
                $jnTl = null;
                foreach ($db['jenis_tagihan'] as $jX) {
                    if (strtolower((string)($jX['key'] ?? '')) === 'tagihan_lain'
                        || strtolower((string)($jX['nama'] ?? '')) === 'tagihan lain') { $jnTl = $jX; break; }
                }
                $utangTl = abs($saldoTl);
                $rows[] = [
                    'label'   => $jnTl ? (string)$jnTl['nama'] : 'Tagihan Lain',
                    'jenis'   => $jnTl ? (string)$jnTl['nama'] : 'Tagihan Lain',
                    'periode' => db_periode_sekarang($db),
                    'nominal' => $utangTl,
                    'dibayar' => 0.0,
                    'sisa'    => $utangTl,
                    'tampil_sisa' => $utangTl,
                    'status'  => 'belum',
                ];
            }
        }
        usort($rows, function ($a, $b) {
            $c = strcmp($a['periode'], $b['periode']);
            return $c !== 0 ? $c : strcmp($a['label'], $b['label']);
        });
        /* total = jumlah yang HARUS dibayarkan sekarang (nominal angsuran bulan berjalan bila ada jadwal) */
        $total = array_sum(array_column($rows, 'tampil_sisa'));

        out([
            'santri' => [
                'id' => $s['id'], 'nis' => $s['nis'], 'nama' => $s['nama'],
                'kelas' => $s['kelas'], 'no_wa' => $s['no_wa'], 'status' => $s['status'],
            ],
            'rows'  => $rows,
            'total' => $total,
            'nomor' => surat_tagihan_nomor($db, false),
        ]);
    }

    if ($method === 'POST' && $act === 'terbit') {
        $no = trim((string)($body['nomor'] ?? ''));
        if ($no === '') { fail('Nomor surat wajib diisi'); }
        surat_tagihan_sinkron($db, $no);

        $sid     = trim((string)($body['santri_id'] ?? ''));
        $nama    = trim((string)($body['nama'] ?? ''));
        $kelas   = trim((string)($body['kelas'] ?? ''));
        $tanggal = trim((string)($body['tanggal'] ?? ''));
        if ($tanggal === '') { $tanggal = db_tanggal_sekarang($db); }
        $lamp  = trim((string)($body['lamp'] ?? ''));
        $hal   = trim((string)($body['hal'] ?? ''));
        $total = (float)($body['total'] ?? 0);
        $now   = date('c');

        /* upsert riwayat berdasarkan nomor — cetak ulang tidak menggandakan entri */
        $idx = null;
        foreach (($db['surat_terbit'] ?? []) as $i => $st) {
            if ((string)($st['nomor'] ?? '') === $no) { $idx = $i; break; }
        }
        if ($idx !== null) {
            $e = $db['surat_terbit'][$idx];
            $entry = array_merge($e, [
                'santri_id' => $sid    !== '' ? $sid  : (string)($e['santri_id'] ?? ''),
                'nama'      => $nama   !== '' ? $nama : (string)($e['nama'] ?? ''),
                'kelas'     => $kelas  !== '' ? $kelas: (string)($e['kelas'] ?? ''),
                'tanggal'   => $tanggal,
                'lamp'      => $lamp   !== '' ? $lamp : (string)($e['lamp'] ?? '-'),
                'hal'       => $hal    !== '' ? $hal  : (string)($e['hal'] ?? ''),
                'total'     => $total  > 0    ? $total: (float)($e['total'] ?? 0),
                'diubah'    => $now,
            ]);
            $db['surat_terbit'][$idx] = $entry;
        } else {
            $entry = [
                'id'        => uid($db, 'surat'),
                'santri_id' => $sid,
                'nama'      => $nama,
                'kelas'     => $kelas,
                'nomor'     => $no,
                'tanggal'   => $tanggal,
                'lamp'      => $lamp !== '' ? $lamp : '-',
                'hal'       => $hal,
                'total'     => $total,
                'dibuat'    => $now,
                'diubah'    => $now,
            ];
            $db['surat_terbit'][] = $entry;
        }
        db_save($db);
        out(['ok' => true, 'nomor' => $no, 'riwayat' => $entry]);
    }

    /* ---------- simpan JPG surat + antre kirim WhatsApp ---------- */
    if ($method === 'POST' && $act === 'kirim-wa') {
        $no = trim((string)($body['nomor'] ?? ''));
        if ($no === '') { fail('Nomor surat wajib diisi'); }
        $hp = wa_format_hp((string)($body['no_hp'] ?? ''));
        if ($hp === '') { fail('Nomor WhatsApp penerima wajib diisi'); }

        $nama  = trim((string)($body['nama'] ?? ''));
        $total = (float)($body['total'] ?? 0);
        if ($nama === '' || $total <= 0) {
            foreach (($db['surat_terbit'] ?? []) as $st) {
                if ((string)($st['nomor'] ?? '') !== $no) { continue; }
                if ($nama === '')  { $nama  = (string)($st['nama'] ?? ''); }
                if ($total <= 0)   { $total = (float)($st['total'] ?? 0); }
                break;
            }
        }

        $pesan = trim((string)($body['pesan'] ?? ''));
        if ($pesan === '') {
            /* inti surat ringkas — sama dgn pesanSuratTagihan() di assets/app.js */
            $nama1 = str_replace(["\r", "\n"], ' ', $nama);
            $pesan = "Assalamualaikum.\n\n"
                   . "Yth. Bapak/Ibu/Wali Ananda" . ($nama1 !== '' ? ' ' . $nama1 : '') . "\n\n"
                   . "Berikut kami sampaikan tagihan administrasi yang harus dibayarkan (pembayaran paling lambat tanggal 5 setiap bulannya):\n\n"
                   . "Terlampir Surat Tagihan No. " . $no . ($total > 0 ? ' sebesar ' . rupiah($total) : '') . ".\n\n"
                   . "Wassalamu'alaikum warahmatullahi wabarakatuh.\n"
                   . "- " . (string)($db['pengaturan']['nama_pesantren'] ?? '');
        }

        /* simpan gambar surat (dataURL → JPG) */
        $gambar = (string)($body['gambar'] ?? '');
        $file   = '';
        if ($gambar !== '') {
            $raw = $gambar;
            if (preg_match('/^data:image\/[a-zA-Z0-9.+-]+;base64,/', $raw)) { $raw = substr($raw, strpos($raw, ',') + 1); }
            $bin = base64_decode($raw, true);
            if ($bin === false || strlen($bin) < 100) { fail('Gambar surat tidak valid'); }
            $f = surat_file($no);
            if (@file_put_contents($f, $bin) === false) { fail('Folder data/surat tidak bisa ditulis (permission 755/775)'); }
            gd_simpan_lokal('data/surat/' . basename($f), $db);
            $file = basename($f);
        }

        $item = [
            'id'        => uid($db, 'antre'),
            'tipe'      => 'surat',
            'ref'       => $no,
            'no_bkm'    => '',
            'nama'      => $nama,
            'no_hp'     => $hp,
            'pesan'     => $pesan,
            'gambar'    => $file,
            'status'    => 'antre',
            'percobaan' => 0,
            'dibuat'    => date('c'),
        ];
        $db['antre_wa'][] = $item;
        db_save($db);
        out(['ok' => true, 'antre' => $item], 201);
    }

    fail('Method tidak diizinkan', 405);
}

if ($p === 'kwitansi') {
    $actG = $act ?? '';
    $actB = (string)($body['act'] ?? '');

    /* ---------- daftar BKM utk dipilih ---------- */
    if ($method === 'GET' && $actG === '') {
        $q     = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $dari  = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai= isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $limit = min(500, max(1, (int)(isset($_GET['limit']) ? $_GET['limit'] : 300)));
        $santriById = [];
        foreach ($db['santri'] as $s) { $santriById[(string)$s['id']] = $s; }
        $santriByNama = [];
        foreach ($db['santri'] as $s) { $santriByNama[strtolower(trim((string)$s['nama']))] = $s; }

        $groups = [];
        /* indeks arsip Drive dibaca sekali — PNG kwitansi boleh sudah dipangkas lokal
           tapi masih ada di Drive (ada_gambar ikut memakai indeks, bukan file_exists saja) */
        $idxKw = gd_index_baca();
        foreach ($db['jurnal'] as $x) {
            if (($x['arah'] ?? 'masuk') !== 'masuk') { continue; }
            $noBkm = (string)($x['no_bkm'] ?? '');
            if ($noBkm === '') { continue; }
            $tg = (string)$x['tanggal'];
            if ($dari !== '' && $tg < $dari) { continue; }
            if ($sampai !== '' && $tg > $sampai) { continue; }

            if (!isset($groups[$noBkm])) {
                $sid = (string)($x['santri_id'] ?? '');
                $s   = $sid !== '' ? ($santriById[$sid] ?? null) : null;
                /* entry lama sering tanpa santri_id — cocokkan nama utk ambil no WA wali */
                if (!$s) {
                    $nmKey = strtolower(trim((string)($x['nama'] ?? '')));
                    $s = ($nmKey !== '' ? ($santriByNama[$nmKey] ?? null) : null);
                }
                $waRaw = '';
                if ($s) {
                    $waRaw = trim((string)($s['no_wa'] ?? ''));
                    if ($waRaw === '') { $waRaw = trim((string)($s['telepon'] ?? '')); }   // no WA wali — fallback kolom telepon
                }
                $fKw = kwitansi_file($noBkm);
                $relKw = 'data/kwitansi/' . basename($fKw);
                $groups[$noBkm] = [
                    'no_bkm'         => $noBkm,
                    'tanggal'        => $tg,
                    'santri_id'      => $sid !== '' ? $sid : ($s ? (string)$s['id'] : ''),
                    'nama'           => (string)($x['nama'] ?? ''),
                    'kelas'          => (string)($x['kelas'] ?? ''),
                    'jenis_transaksi'=> (string)($x['jenis_transaksi'] ?? ''),
                    'akun'           => '',
                    'keterangan'     => '',
                    'label_tagihan'  => '',
                    'nominal'        => 0.0,
                    'jumlah_item'    => 0,
                    'no_wa'          => wa_format_hp($waRaw),
                    'no_wa_santri'   => $waRaw,
                    'ada_gambar'     => is_file($fKw) || !empty($idxKw[$relKw]['ok']),
                    'bukti_transfer' => '',
                    'kekurangan'     => [],
                    'kekurangan_total' => 0.0,
                    'items'          => [],
                ];
            }

            $g =& $groups[$noBkm];
            if ($g['bukti_transfer'] === '' && (string)($x['bukti_transfer'] ?? '') !== '') {
                $g['bukti_transfer'] = (string)$x['bukti_transfer'];
            }
            $akunX = (string)($x['akun'] ?? '');
            if ($akunX === '') { $akunX = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
            if ($g['akun'] === '') { $g['akun'] = $akunX; }

            $label = jurnal_label_full($db, $x);
            $g['items'][] = [
                'id'           => (string)($x['id'] ?? ''),
                'label_tagihan'=> $label,
                'akun'         => $akunX,
                'nominal'      => (float)($x['nominal'] ?? 0),
            ];
            $g['nominal']     += (float)($x['nominal'] ?? 0);
            $g['jumlah_item'] += 1;
            if ($label !== '' && stripos($g['label_tagihan'], $label) === false) {
                $g['label_tagihan'] = $g['label_tagihan'] === '' ? $label : $g['label_tagihan'] . ' • ' . $label;
            }
            $ketX = trim((string)($x['keterangan'] ?? ''));
            if ($ketX !== '' && stripos($g['keterangan'], $ketX) === false) {
                $g['keterangan'] = $g['keterangan'] === '' ? $ketX : $g['keterangan'] . ' • ' . $ketX;
            }
            unset($g);
        }

        /* kekurangan biaya pendidikan — sisa tagihan santri yang belum lunas (utk kwitansi BKM) */
        $bayarPerTagihan = [];
        foreach ($db['pembayaran'] as $pbK) {
            $tidK = (string)($pbK['tagihan_id'] ?? '');
            if ($tidK === '') { continue; }
            $bayarPerTagihan[$tidK] = ($bayarPerTagihan[$tidK] ?? 0.0) + (float)($pbK['jumlah'] ?? 0);
        }
        foreach ($groups as &$gK) {
            $sidK = (string)($gK['santri_id'] ?? '');
            if ($sidK === '') { continue; }
            $perK = [];
            foreach ($db['tagihan'] as $tK) {
                if ((string)($tK['santri_id'] ?? '') !== $sidK) { continue; }
                $sisaK = max(0.0, (float)($tK['nominal'] ?? 0) - ($bayarPerTagihan[(string)$tK['id']] ?? 0.0));
                if ($sisaK <= 0) { continue; }
                $jnK = find_by_id($db['jenis_tagihan'], (string)($tK['jenis_id'] ?? ''));
                $nmK = $jnK ? (string)$jnK['nama'] : 'Tagihan';
                $perK[$nmK] = ($perK[$nmK] ?? 0.0) + $sisaK;
            }
            $listK = []; $totK = 0.0;
            foreach ($perK as $nm2 => $val2) { $listK[] = ['nama' => (string)$nm2, 'nominal' => (float)$val2]; $totK += $val2; }
            usort($listK, function ($a, $b) { return strcmp((string)$a['nama'], (string)$b['nama']); });
            $gK['kekurangan']       = $listK;
            $gK['kekurangan_total'] = $totK;
        }
        unset($gK);

        $list = [];
        foreach ($groups as $g) {
            if ($q !== '') {
                $hit = false;
                foreach (['no_bkm', 'nama', 'kelas', 'akun', 'keterangan', 'label_tagihan', 'no_wa_santri'] as $fld) {
                    if (stripos((string)($g[$fld] ?? ''), $q) !== false) { $hit = true; break; }
                }
                if (!$hit) {
                    foreach ($g['items'] as $it) {
                        if (stripos((string)($it['label_tagihan'] . ' ' . $it['akun']), $q) !== false) { $hit = true; break; }
                    }
                }
                if (!$hit) { continue; }
            }
            $list[] = $g;
        }
        usort($list, function ($a, $b) {
            $c = strcmp((string)$b['tanggal'], (string)$a['tanggal']);
            return $c !== 0 ? $c : strcmp((string)($b['no_bkm'] ?? ''), (string)($a['no_bkm'] ?? ''));
        });
        $list = array_slice($list, 0, $limit);
        /* bootstrap token bot (tanpa sesi) hanya menerima token — daftar BKM disensor */
        $boleh = (bool)$SESI;
        out(['list' => $boleh ? $list : [], 'token' => wa_token($db), 'jumlah' => $boleh ? count($list) : 0]);
    }

    /* ---------- antrean utk bot ---------- */
    if ($method === 'GET' && $actG === 'antre') {
        if (!wa_token_ok($db, (string)($_GET['token'] ?? ''))) { fail('Token tidak valid', 401); }

        /* pemulihan: baris 'proses' yang tertinggal (bot crash/mat di tengah kirim —
           tidak sempat lapor selesai/gagal) dikembalikan ke 'antre' setelah 2 menit,
           atau jadi 'gagal' bila sudah 5 percobaan. Tanpa ini pesan nyangkut selamanya
           karena antre hanya mengambil status 'antre'. */
        $nowX  = time();
        $pulih = false;
        foreach ($db['antre_wa'] as $iX => $itX) {
            if ((string)($itX['status'] ?? '') !== 'proses') { continue; }
            $tgX = (int)strtotime((string)($itX['dikirim'] ?? ''));
            if ($tgX > 0 && ($nowX - $tgX) < 120) { continue; }          // masih diproses bot — biarkan
            $cobaX = (int)($itX['percobaan'] ?? 0);
            if ($cobaX >= 5) {
                $db['antre_wa'][$iX]['status']  = 'gagal';
                $db['antre_wa'][$iX]['catatan'] = 'Gagal setelah 5 percobaan (kirim terputus)';
                $db['antre_wa'][$iX]['selesai'] = date('c');
            } else {
                $db['antre_wa'][$iX]['status']  = 'antre';
                $db['antre_wa'][$iX]['catatan'] = 'Diantre ulang — bot terputus saat mengirim';
                $db['antre_wa'][$iX]['selesai'] = '';
            }
            $pulih = true;
        }

        $kirim = [];
        foreach ($db['antre_wa'] as $i => $it) {
            if ((string)($it['status'] ?? '') !== 'antre') { continue; }
            $db['antre_wa'][$i]['status']    = 'proses';
            $db['antre_wa'][$i]['percobaan'] = (int)($it['percobaan'] ?? 0) + 1;
            $db['antre_wa'][$i]['dikirim']   = date('c');
            $it = $db['antre_wa'][$i];
            $it['tipe'] = (string)($it['tipe'] ?? 'kwitansi');
            $it['ref']  = (string)($it['ref'] ?? ($it['no_bkm'] ?? ''));
            $it['gambar_url'] = '';
            if ((string)($it['gambar'] ?? '') !== '') {
                $it['gambar_url'] = 'api.php?p=kwitansi&act=gambar&token=' . urlencode((string)($_GET['token'] ?? ''))
                                  . '&tipe=' . urlencode($it['tipe'])
                                  . '&ref=' . urlencode($it['ref'] !== '' ? $it['ref'] : (string)($it['no_bkm'] ?? ''));
            }
            $kirim[] = $it;
        }
        if ($kirim || $pulih) { db_save($db); }
        out(['list' => $kirim]);
    }

    /* ---------- PNG kwitansi / JPG surat utk bot ---------- */
    if ($method === 'GET' && $actG === 'gambar') {
        if (!wa_token_ok($db, (string)($_GET['token'] ?? ''))) { fail('Token tidak valid', 401); }
        $tipe = (string)($_GET['tipe'] ?? 'kwitansi');
        $ref  = (string)($_GET['ref'] ?? '');
        if ($ref === '') { $ref = (string)($_GET['no_bkm'] ?? ''); }   // kompatibel URL lama
        if ($tipe === 'surat') { $f = surat_file($ref);  $relG = 'data/surat/' . basename($f); }
        elseif ($tipe === 'gaji') { $f = gaji_file($ref); $relG = 'data/gaji/' . basename($f); }
        else { $f = kwitansi_file($ref);                  $relG = 'data/kwitansi/' . basename($f); }
        if (!is_file($f)) { gd_unduh($relG, gd_setelan($db)); }   // file lokal sudah dipangkas → ambil dari Drive
        if (!is_file($f)) { fail('Gambar ' . ($tipe === 'kwitansi' ? 'kwitansi' : $tipe) . ' tidak ditemukan', 404); }
        header('Content-Type: ' . (substr($f, -4) === '.jpg' ? 'image/jpeg' : 'image/png'));
        header('Content-Length: ' . filesize($f));
        header('Cache-Control: private, max-age=3600');
        readfile($f);
        exit;
    }

    /* ---------- riwayat kirim (lokal) ---------- */
    if ($method === 'GET' && $actG === 'riwayat') {
        $riwayat = array_reverse($db['antre_wa']);
        out(['list' => array_slice($riwayat, 0, 100)]);
    }

    /* ---------- status antrian utk panel Pengaturan ---------- */
    if ($method === 'GET' && $actG === 'status-antre') {
        $c = ['antre' => 0, 'proses' => 0, 'terkirim' => 0, 'gagal' => 0, 'batal' => 0];
        $pending = [];
        foreach ($db['antre_wa'] as $it) {
            $st = (string)($it['status'] ?? 'antre');
            if (!isset($c[$st])) { $c[$st] = 0; }
            $c[$st]++;
            if (($st === 'antre' || $st === 'proses') && count($pending) < 8) {
                $pending[] = [
                    'tipe'   => (string)($it['tipe'] ?? 'kwitansi'),
                    'ref'    => (string)($it['ref'] ?? ($it['no_bkm'] ?? '')),
                    'nama'   => (string)($it['nama'] ?? ''),
                    'no_hp'  => (string)($it['no_hp'] ?? ''),
                    'status' => $st,
                    'dibuat' => (string)($it['dibuat'] ?? ''),
                ];
            }
        }
        $c['total'] = count($db['antre_wa']);
        out(['counts' => $c, 'pending' => $pending, 'antre' => $c['antre'], 'proses' => $c['proses']]);
    }

    /* ---------- batalkan semua pesan antre ---------- */
    if ($method === 'POST' && $actB === 'batal-antre') {
        $n = 0;
        foreach ($db['antre_wa'] as $i => $it) {
            if (!in_array((string)($it['status'] ?? ''), ['antre', 'proses'], true)) { continue; }
            $db['antre_wa'][$i]['status']  = 'batal';
            $db['antre_wa'][$i]['catatan'] = 'Dibatalkan dari panel Pengaturan';
            $db['antre_wa'][$i]['selesai'] = date('c');
            $n++;
        }
        db_save($db);
        out(['ok' => true, 'dibatalkan' => $n]);
    }

    /* ---------- simpan gambar + antre kirim ---------- */
    if ($method === 'POST' && $actB === 'kirim-wa') {
        $noBkm = trim((string)($body['no_bkm'] ?? ''));
        if ($noBkm === '') { fail('Nomor BKM wajib diisi'); }
        $j = null;
        foreach ($db['jurnal'] as $x) {
            if (($x['arah'] ?? 'masuk') === 'masuk' && (string)($x['no_bkm'] ?? '') === $noBkm) { $j = $x; break; }
        }
        if (!$j) { fail('BKM tidak ditemukan: ' . $noBkm, 404); }

        $nama = trim((string)($body['nama'] ?? '')) !== '' ? trim((string)$body['nama']) : (string)($j['nama'] ?? '');
        $hp   = wa_format_hp((string)($body['no_hp'] ?? ''));
        if ($hp === '') { fail('Nomor WhatsApp penerima wajib diisi'); }
        $pesan = trim((string)($body['pesan'] ?? ''));
        if ($pesan === '') { $pesan = 'Terlampir kwitansi penerimaan No. ' . $noBkm; }

        // simpan gambar kwitansi (dataURL → PNG)
        $gambar = (string)($body['gambar'] ?? '');
        $file   = '';
        if ($gambar !== '') {
            $raw = $gambar;
            if (preg_match('/^data:image\/[a-zA-Z0-9.+-]+;base64,/', $raw)) { $raw = substr($raw, strpos($raw, ',') + 1); }
            $bin = base64_decode($raw, true);
            if ($bin === false || strlen($bin) < 100) { fail('Gambar kwitansi tidak valid'); }
            $f = kwitansi_file($noBkm);
            if (@file_put_contents($f, $bin) === false) { fail('Folder data/kwitansi tidak bisa ditulis (permission 755/775)'); }
            gd_simpan_lokal('data/kwitansi/' . basename($f), $db);
            $file = basename($f);
        }

        $item = [
            'id'        => uid($db, 'antre'),
            'tipe'      => 'kwitansi',
            'ref'       => $noBkm,
            'no_bkm'    => $noBkm,
            'nama'      => $nama,
            'no_hp'     => $hp,
            'pesan'     => $pesan,
            'gambar'    => $file,
            'status'    => 'antre',
            'percobaan' => 0,
            'dibuat'    => date('c'),
        ];
        $db['antre_wa'][] = $item;
        db_save($db);
        out(['ok' => true, 'antre' => $item], 201);
    }

    /* ---------- penanda bot: selesai / gagal / ulang ---------- */
    if ($method === 'POST' && ($actB === 'selesai' || $actB === 'gagal' || $actB === 'ulang')) {
        if (!wa_token_ok($db, (string)($body['token'] ?? ''))) { fail('Token tidak valid', 401); }
        $idx = null;
        foreach ($db['antre_wa'] as $i => $it) { if ((string)$it['id'] === (string)($body['id'] ?? '')) { $idx = $i; break; } }
        if ($idx === null) { fail('Antrean tidak ditemukan', 404); }

        if ($actB === 'ulang') {
            /* kirim gagal karena koneksi WhatsApp (bukan nomor salah) -> kembali 'antre'.
               Dibatasi 5 percobaan supaya tidak muter selamanya bila sambungannya rusak. */
            $coba = (int)($db['antre_wa'][$idx]['percobaan'] ?? 0);
            if ($coba >= 5) {
                $db['antre_wa'][$idx]['status']  = 'gagal';
                $db['antre_wa'][$idx]['catatan'] = trim((string)($body['pesan'] ?? '')) !== '' ? trim((string)($body['pesan'] ?? '')) : 'Gagal setelah 5 percobaan';
                $db['antre_wa'][$idx]['selesai'] = date('c');
                db_save($db);
                out(['ok' => true, 'status' => 'gagal', 'percobaan' => $coba]);
            }
            $db['antre_wa'][$idx]['status']    = 'antre';
            $db['antre_wa'][$idx]['catatan']   = trim((string)($body['pesan'] ?? ''));
            $db['antre_wa'][$idx]['selesai']   = '';        // masih menunggu kirim
            $db['antre_wa'][$idx]['percobaan'] = $coba;     // percobaan sudah dihitung saat diambil bot
            db_save($db);
            out(['ok' => true, 'status' => 'antre', 'percobaan' => $coba]);
        }

        $db['antre_wa'][$idx]['status'] = $actB === 'selesai' ? 'terkirim' : 'gagal';
        $db['antre_wa'][$idx]['catatan'] = trim((string)($body['pesan'] ?? ''));
        $db['antre_wa'][$idx]['selesai'] = date('c');
        db_save($db);
        out(['ok' => true, 'status' => $db['antre_wa'][$idx]['status']]);
    }

    /* ---------- kirim ulang dari Riwayat Kirim (admin, sesi login) ---------- */
    if ($method === 'POST' && $actB === 'kirim-ulang') {
        if (!$SESI) { fail('Sesi berakhir — silakan login kembali', 401); }
        $idU = trim((string)($body['id'] ?? ''));
        if ($idU === '') { fail('id antrean wajib diisi'); }
        $idxU = null;
        foreach ($db['antre_wa'] as $iU => $itU) { if ((string)$itU['id'] === $idU) { $idxU = $iU; break; } }
        if ($idxU === null) { fail('Antrean tidak ditemukan', 404); }
        $stU = (string)($db['antre_wa'][$idxU]['status'] ?? '');
        if ($stU === 'terkirim') { fail('Sudah pernah terkirim — buat antrean baru lewat tombol Antre ke Bot'); }
        if ($stU === 'proses')   { fail('Masih diproses bot — tunggu beberapa detik lalu muat ulang'); }
        /* kirim ulang = kesempatan baru: percobaan direset supaya batas 5 berlaku lagi */
        $db['antre_wa'][$idxU]['status']    = 'antre';
        $db['antre_wa'][$idxU]['percobaan'] = 0;
        $db['antre_wa'][$idxU]['selesai']   = '';
        $db['antre_wa'][$idxU]['catatan']   = 'Diantre ulang dari riwayat';
        db_save($db);
        out(['ok' => true, 'status' => 'antre']);
    }

    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * JENIS TAGIHAN (IURAN)
 * ========================================================= */
if ($p === 'jenis-tagihan') {
    if ($method === 'GET') { out($db['jenis_tagihan']); }
    if ($method === 'POST') {
        $nama = trim((string)($body['nama'] ?? ''));
        if ($nama === '') { fail('Nama wajib diisi'); }
        $j = ['id' => uid($db, 'jenis_tagihan'), 'nama' => $nama, 'nominal' => (float)($body['nominal'] ?? 0), 'aktif' => true];
        $db['jenis_tagihan'][] = $j;
        db_save($db);
        out($j, 201);
    }
    if ($method === 'PUT' && $id) {
        foreach ($db['jenis_tagihan'] as $i => $x) {
            if ($x['id'] === $id) {
                if (isset($body['nama']))    { $db['jenis_tagihan'][$i]['nama'] = (string)$body['nama']; }
                if (isset($body['nominal'])) { $db['jenis_tagihan'][$i]['nominal'] = (float)$body['nominal']; }
                if (isset($body['aktif']))   { $db['jenis_tagihan'][$i]['aktif'] = (bool)$body['aktif']; }
                db_save($db);
                out($db['jenis_tagihan'][$i]);
            }
        }
        fail('Jenis tidak ditemukan', 404);
    }
    if ($method === 'DELETE' && $id) {
        foreach ($db['tagihan'] as $t) {
            if (($t['jenis_id'] ?? '') === $id) { fail('Jenis dipakai tagihan, tidak bisa dihapus'); }
        }
        $db['jenis_tagihan'] = array_values(array_filter($db['jenis_tagihan'], function ($x) use ($id) { return $x['id'] !== $id; }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * TRANSAKSI (KAS)
 * ========================================================= */
if ($p === 'transaksi') {
    if ($method === 'GET') {
        $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '';
        $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '';
        $jenis  = isset($_GET['jenis']) ? (string)$_GET['jenis'] : '';
        $kat    = isset($_GET['kategori_id']) ? (string)$_GET['kategori_id'] : '';
        $q      = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $list   = $db['transaksi'];
        if ($dari !== '')   { $list = array_values(array_filter($list, function ($t) use ($dari) { return $t['tanggal'] >= $dari; })); }
        if ($sampai !== '') { $list = array_values(array_filter($list, function ($t) use ($sampai) { return $t['tanggal'] <= $sampai; })); }
        if ($jenis !== '' && $jenis !== 'semua') { $list = array_values(array_filter($list, function ($t) use ($jenis) { return $t['jenis'] === $jenis; })); }
        if ($kat !== '')    { $list = array_values(array_filter($list, function ($t) use ($kat) { return $t['kategori_id'] === $kat; })); }
        if ($q !== '')      { $list = array_values(array_filter($list, function ($t) use ($q) { return stripos((string)($t['keterangan'] ?? ''), $q) !== false; })); }
        $km = kategori_map($db);
        $out = [];
        foreach ($list as $t) {
            $out[] = array_merge($t, [
                'kategori' => isset($km[$t['kategori_id']]) ? $km[$t['kategori_id']]['nama'] : '-',
                'warna'    => isset($km[$t['kategori_id']]) ? $km[$t['kategori_id']]['warna'] : '#94a3b8',
            ]);
        }
        usort($out, function ($a, $b) {
            $c = strcmp($b['tanggal'], $a['tanggal']);
            return $c !== 0 ? $c : strcmp((string)($b['id'] ?? ''), (string)($a['id'] ?? ''));
        });
        out($out);
    }
    if ($method === 'POST') {
        $tanggal  = (string)($body['tanggal'] ?? '');
        $jenis    = (string)($body['jenis'] ?? '');
        $kat      = (string)($body['kategori_id'] ?? '');
        $jumlah   = (float)($body['jumlah'] ?? 0);
        if ($tanggal === '' || !in_array($jenis, ['masuk', 'keluar'], true) || $kat === '') {
            fail('tanggal, jenis, kategori wajib diisi');
        }
        if ($jumlah <= 0) { fail('Jumlah harus > 0'); }
        $t = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tanggal,
            'jenis'       => $jenis,
            'kategori_id' => $kat,
            'jumlah'      => $jumlah,
            'keterangan'  => (string)($body['keterangan'] ?? ''),
            'dibuat'      => date('c'),
        ];
        $db['transaksi'][] = $t;
        db_save($db);
        out($t, 201);
    }
    if ($method === 'DELETE' && $id) {
        $t = find_by_id($db['transaksi'], $id);
        if (!$t) { fail('Transaksi tidak ditemukan', 404); }
        if (isset($t['ref'])) { fail('Transaksi ini otomatis dibuat dari Jurnal/Iuran. Hapus melalui menu tersebut.'); }
        $db['transaksi'] = array_values(array_filter($db['transaksi'], function ($x) use ($id) { return $x['id'] !== $id; }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * TAGIHAN / IURAN
 * ========================================================= */
if ($p === 'tagihan') {
    if ($method === 'GET') {
        $periode  = isset($_GET['periode']) ? (string)$_GET['periode'] : '';
        $periodeSampai = isset($_GET['periode_sampai']) ? (string)$_GET['periode_sampai'] : '';
        $status   = isset($_GET['status']) ? (string)$_GET['status'] : '';
        $jenisId  = isset($_GET['jenis_id']) ? (string)$_GET['jenis_id'] : '';
        $santriId = isset($_GET['santri_id']) ? (string)$_GET['santri_id'] : '';
        $q        = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
        $list = $db['tagihan'];
        if ($periode !== '')  { $list = array_values(array_filter($list, function ($t) use ($periode) { return $t['periode'] === $periode; })); }
        if ($periodeSampai !== '') { $list = array_values(array_filter($list, function ($t) use ($periodeSampai) { return (string)$t['periode'] <= $periodeSampai; })); }
        if ($jenisId !== '')  { $list = array_values(array_filter($list, function ($t) use ($jenisId) { return $t['jenis_id'] === $jenisId; })); }
        if ($santriId !== '') { $list = array_values(array_filter($list, function ($t) use ($santriId) { return $t['santri_id'] === $santriId; })); }
        $out = array_map(function ($t) use ($db) { return ringkas_tagihan($db, $t); }, $list);
        if ($status !== '' && $status !== 'semua') {
            $out = array_values(array_filter($out, function ($t) use ($status) { return $t['status'] === $status; }));
        }
        if ($q !== '') {
            $out = array_values(array_filter($out, function ($t) use ($q) {
                return stripos($t['nama_santri'], $q) !== false || stripos((string)$t['nis'], $q) !== false;
            }));
        }
        usort($out, function ($a, $b) {
            $c = strcmp($b['periode'], $a['periode']);
            return $c !== 0 ? $c : strcmp($a['nama_santri'], $b['nama_santri']);
        });
        out($out);
    }

    if ($method === 'POST' && $act === 'generate') {
        $periode = (string)($body['periode'] ?? '');
        if (!preg_match('/^\d{4}-\d{2}$/', $periode)) { fail('Format periode harus YYYY-MM'); }
        $bulan = (int)substr($periode, 5, 2);

        /* sumber tagihan = kolom Data Santri (nominal per santri), bukan jenis iuran;
           tagihan_lain bukan kolom Data Santri — nominalnya dari saldo kas (sinkron khusus di bawah) */
        $dikenal = ['spp', 'infaq', 'laundry', 'tagihan_lain'];
        foreach (jenis_tagihan_list($db) as $k) { $dikenal[] = $k['key']; }
        $pilih = isset($body['kolom']) && is_array($body['kolom']) && $body['kolom']
            ? array_values(array_unique(array_intersect(array_map('strval', $body['kolom']), $dikenal)))
            : [];
        if (!$pilih) { fail('Pilih kolom tagihan dari Data Santri'); }

        $sids = isset($body['santri_ids']) && is_array($body['santri_ids']) && $body['santri_ids']
            ? $body['santri_ids']
            : array_values(array_filter(array_map(function ($s) { return santri_bersih($s)['status'] === 'aktif' ? $s['id'] : null; }, $db['santri'])));
        if (!$sids) { fail('Tidak ada santri aktif — tambah/ubah status santri di menu Data Santri'); }

        /* hapus & regenerate: buang tagihan lama periode ini (yang belum dibayar) sebelum membuat ulang */
        $hasilHapus = ['dihapus' => 0, 'dilewati_bayar' => 0];
        if (!empty($body['hapus_dulu'])) {
            $hasilHapus = tagihan_hapus_bulk($db, $periode, $pilih, $sids);
        }

        $dibuat = 0; $sudah = 0; $kosong = 0;
        foreach ($sids as $sid) {
            $raw = find_by_id($db['santri'], $sid);
            if (!$raw) { continue; }
            $s = santri_bersih($raw, $db);
            foreach ($pilih as $key) {
                /* Tagihan Lain bukan kolom Data Santri — nominal dari saldo kas, dibuat oleh
                   sinkron khusus di bawah (jangan lewat jenis_untuk_kolom: bikin nama salah) */
                if ($key === 'tagihan_lain') { continue; }
                /* kolom bulanan menyesuaikan periode: spp → spp_11 (November) */
                $eff   = preg_match('/^(spp|infaq|laundry)$/', $key)
                    ? $key . '_' . str_pad((string)$bulan, 2, '0', STR_PAD_LEFT)
                    : $key;
                $nilai = isset($s[$eff]) ? (float)$s[$eff] : (float)($s['custom'][$eff] ?? 0);
                if ($nilai <= 0) { $kosong++; continue; }
                $jid  = jenis_untuk_kolom($db, $eff);
                $ada  = false;
                foreach ($db['tagihan'] as $t) {
                    if ($t['santri_id'] === $sid && $t['periode'] === $periode && $t['jenis_id'] === $jid) { $ada = true; break; }
                }
                if ($ada) { $sudah++; continue; }
                $db['tagihan'][] = [
                    'id'        => uid($db, 'tagihan'),
                    'santri_id' => $sid,
                    'periode'   => $periode,
                    'jenis_id'  => $jid,
                    'nominal'   => $nilai,
                    'dibuat'    => date('c'),
                ];
                $dibuat++;
            }
        }

        /* tagihan "Tagihan Lain" bulanan — dari saldo MINUS kas khusus Tagihan Lain-lain (utang santri);
           saldo positif = simpanan milik santri, tidak ditagih;
           tagihan lama diselaraskan dgn saldo terkini: Data Santri/jurnal berubah → nominal tagihan ikut */
        $dibuatTl = 0; $ubahTl = 0; $hapusTl = 0;
        foreach ($sids as $sid) {
            $rTl = tagihan_lain_sinkron($db, $sid, $periode);
            $dibuatTl += $rTl['buat'];
            $ubahTl   += $rTl['ubah'];
            $hapusTl  += $rTl['hapus'];
        }
        db_save($db);
        $pesan = '';
        if (!empty($body['hapus_dulu'])) {
            $pesan .= $hasilHapus['dihapus'] . ' tagihan lama dihapus';
            if ($hasilHapus['dilewati_bayar']) { $pesan .= ' • ' . $hasilHapus['dilewati_bayar'] . ' dilewati (sudah ada pembayaran)'; }
            $pesan .= ' • ';
        }
        $pesan .= $dibuat . ' tagihan dibuat untuk periode ' . $periode;
        if ($sudah)  { $pesan .= ' • ' . $sudah . ' sudah ada'; }
        if ($dibuatTl) { $pesan .= ' • ' . $dibuatTl . ' tagihan Tagihan Lain (saldo minus)'; }
        if ($ubahTl)   { $pesan .= ' • ' . $ubahTl . ' tagihan Tagihan Lain diselaraskan dgn saldo terkini'; }
        if ($hapusTl)  { $pesan .= ' • ' . $hapusTl . ' tagihan Tagihan Lain dihapus (saldo tak minus)'; }
        if (in_array('tagihan_lain', $pilih, true) && !$dibuatTl && !$ubahTl && !$hapusTl) {
            $semuaSaldo = saldo_kas_khusus_semua($db, 'Tagihan Lain-lain');
            $minusAda = false;
            foreach ($sids as $sidX) { if (($semuaSaldo[(string)$sidX] ?? 0) < -0.01) { $minusAda = true; break; } }
            if (!$minusAda) { $pesan .= ' • Tagihan Lain: tidak ada saldo minus'; }
        }
        if ($kosong && !$dibuat && !$sudah) { $pesan .= ' • nilai kolom di Data Santri masih 0'; }
        out(['ok' => true, 'dibuat' => $dibuat, 'dibuat_tagihan_lain' => $dibuatTl, 'diselaraskan_tagihan_lain' => $ubahTl, 'dihapus_tagihan_lain' => $hapusTl, 'sudah' => $sudah, 'dihapus' => $hasilHapus['dihapus'], 'dilewati_bayar' => $hasilHapus['dilewati_bayar'], 'pesan' => $pesan]);
    }

    if ($method === 'POST' && $act === 'hapus') {
        $periode = (string)($body['periode'] ?? '');
        if (!preg_match('/^\d{4}-\d{2}$/', $periode)) { fail('Format periode harus YYYY-MM'); }
        $kolom = (isset($body['kolom']) && is_array($body['kolom'])) ? array_map('strval', $body['kolom']) : [];
        $sids  = (isset($body['santri_ids']) && is_array($body['santri_ids'])) ? array_map('strval', $body['santri_ids']) : [];
        $r = tagihan_hapus_bulk($db, $periode, $kolom, $sids);
        if (!$r['dihapus'] && !$r['dilewati_bayar']) { fail('Tidak ada tagihan pada periode ' . $periode, 404); }
        db_save($db);
        $pesan = $r['dihapus'] . ' tagihan dihapus untuk periode ' . $periode;
        if ($r['dilewati_bayar']) { $pesan .= ' • ' . $r['dilewati_bayar'] . ' dilewati (sudah ada pembayaran)'; }
        out(['ok' => true, 'dihapus' => $r['dihapus'], 'dilewati_bayar' => $r['dilewati_bayar'], 'pesan' => $pesan]);
    }

    if ($method === 'POST' && $act === 'bayar' && $id) {
        $t = find_by_id($db['tagihan'], $id);
        if (!$t) { fail('Tagihan tidak ditemukan', 404); }
        $sisa   = tagihan_sisa($db, $t);
        $jumlah = (float)($body['jumlah'] ?? 0);
        if ($jumlah <= 0) { fail('Jumlah pembayaran harus > 0'); }
        if ($jumlah > $sisa) { fail('Jumlah melebihi sisa tagihan (' . rupiah($sisa) . ')'); }
        $s = find_by_id($db['santri'], $t['santri_id']);
        $j = find_by_id($db['jenis_tagihan'], $t['jenis_id']);
        $bayar = [
            'id'          => uid($db, 'pembayaran'),
            'tagihan_id'  => $t['id'],
            'tanggal'     => (string)($body['tanggal'] ?? '') !== '' ? (string)$body['tanggal'] : db_tanggal_sekarang($db),
            'jumlah'      => $jumlah,
            'metode'      => (string)($body['metode'] ?? 'Tunai'),
            'petugas'     => (string)($body['petugas'] ?? 'Bendahara'),
            'keterangan'  => (string)($body['keterangan'] ?? ''),
        ];
        $db['pembayaran'][] = $bayar;
        // catat ke kas
        $katIuran = null;
        foreach ($db['kategori'] as $k) { if ($k['nama'] === 'Iuran Santri') { $katIuran = $k; break; } }
        if (!$katIuran) {
            foreach ($db['kategori'] as $k) { if ($k['jenis'] === 'masuk') { $katIuran = $k; break; } }
        }
        if ($katIuran) {
            $db['transaksi'][] = [
                'id'          => uid($db, 'transaksi'),
                'tanggal'     => $bayar['tanggal'],
                'jenis'       => 'masuk',
                'kategori_id' => $katIuran['id'],
                'jumlah'      => $jumlah,
                'keterangan'  => 'Iuran ' . ($j ? $j['nama'] : '') . ' ' . $t['periode'] . ' - ' . ($s ? $s['nama'] : ''),
                'ref'         => $t['id'],
                'dibuat'      => date('c'),
            ];
        }
        db_save($db);
        out(['ok' => true, 'pembayaran' => $bayar, 'tagihan' => ringkas_tagihan($db, $t), 'pesan' => 'Pembayaran tercatat di kas'], 201);
    }

    if ($method === 'DELETE' && $id) {
        foreach ($db['pembayaran'] as $pb) {
            if (($pb['tagihan_id'] ?? '') === $id) { fail('Tagihan sudah memiliki pembayaran'); }
        }
        $db['tagihan'] = array_values(array_filter($db['tagihan'], function ($t) use ($id) { return $t['id'] !== $id; }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * PEMBAYARAN (hapus)
 * ========================================================= */
if ($p === 'pembayaran') {
    if ($method === 'DELETE' && $id) {
        $pby = find_by_id($db['pembayaran'], $id);
        if (!$pby) { fail('Pembayaran tidak ditemukan', 404); }
        // pembayaran hasil entry jurnal (BKM) — cabut juga jurnal & kas terkait
        $jid = (string)($pby['jurnal_id'] ?? '');
        if ($jid !== '') {
            $db['jurnal'] = array_values(array_filter($db['jurnal'], function ($x) use ($jid) { return $x['id'] !== $jid; }));
            $db['transaksi'] = array_values(array_filter($db['transaksi'], function ($t) use ($jid) {
                return !(($t['ref'] ?? '') === $jid && ($t['ref_tipe'] ?? '') === 'jurnal');
            }));
        }
        $db['pembayaran'] = array_values(array_filter($db['pembayaran'], function ($x) use ($id) { return $x['id'] !== $id; }));
        $db['transaksi']  = array_values(array_filter($db['transaksi'], function ($t) use ($pby) {
            return !(
                isset($t['ref']) && $t['ref'] === $pby['tagihan_id']
                && (float)$t['jumlah'] === (float)$pby['jumlah']
                && ($t['tanggal'] ?? '') === ($pby['tanggal'] ?? '')
            );
        }));
        db_save($db);
        out(['ok' => true]);
    }
    fail('Method tidak diizinkan', 405);
}

/* =========================================================
 * DASHBOARD
 * ========================================================= */
if ($p === 'dashboard' && $method === 'GET') {
    $bulanIni = db_periode_sekarang($db);
    $saldo    = hitung_saldo($db);

    $masukBulan = 0.0; $keluarBulan = 0.0;
    foreach ($db['transaksi'] as $t) {
        if (strpos($t['tanggal'], $bulanIni) === 0) {
            if ($t['jenis'] === 'masuk') { $masukBulan += (float)$t['jumlah']; }
            else { $keluarBulan += (float)$t['jumlah']; }
        }
    }

    $BLN_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    $tren = [];
    /* 6 bulan berakhir di periode acuan tahun aktif (bukan bulan browser) */
    $tTren = (int)substr($bulanIni, 0, 4);
    $mTren = (int)substr($bulanIni, 5, 2);
    for ($i = 5; $i >= 0; $i--) {
        $ts  = mktime(0, 0, 0, $mTren - $i, 1, $tTren);
        $pp  = date('Y-m', $ts);
        $m = 0.0; $k = 0.0;
        foreach ($db['transaksi'] as $t) {
            if (strpos($t['tanggal'], $pp) === 0) {
                if ($t['jenis'] === 'masuk') { $m += (float)$t['jumlah']; } else { $k += (float)$t['jumlah']; }
            }
        }
        $tren[] = ['periode' => $pp, 'label' => $BLN_SHORT[(int)date('n', $ts) - 1], 'masuk' => $m, 'keluar' => $k];
    }

    $km = kategori_map($db);
    $perKat = [];
    foreach ($db['transaksi'] as $t) {
        if ($t['jenis'] === 'keluar' && strpos($t['tanggal'], $bulanIni) === 0) {
            $kid = $t['kategori_id'];
            $perKat[$kid] = ($perKat[$kid] ?? 0) + (float)$t['jumlah'];
        }
    }
    $topKategori = [];
    foreach ($perKat as $kid => $jml) {
        $topKategori[] = [
            'nama'   => isset($km[$kid]) ? $km[$kid]['nama'] : 'Lainnya',
            'warna'  => isset($km[$kid]) ? $km[$kid]['warna'] : '#94a3b8',
            'jumlah' => $jml,
        ];
    }
    usort($topKategori, function ($a, $b) { return $b['jumlah'] <=> $a['jumlah']; });
    $topKategori = array_slice($topKategori, 0, 6);

    $tagsBulan = array_values(array_filter($db['tagihan'], function ($t) use ($bulanIni) { return $t['periode'] === $bulanIni; }));
    $totalIuran = 0.0; $terkumpul = 0.0;
    foreach ($tagsBulan as $t) {
        $totalIuran += (float)$t['nominal'];
        $terkumpul  += (float)$t['nominal'] - tagihan_sisa($db, $t);
    }
    $tunggakan = array_values(array_filter($db['tagihan'], function ($t) use ($bulanIni, $db) {
        return $t['periode'] < $bulanIni && tagihan_sisa($db, $t) > 0;
    }));
    $jumlahTunggakan = 0.0;
    foreach ($tunggakan as $t) { $jumlahTunggakan += tagihan_sisa($db, $t); }

    $aktif = 0;
    foreach ($db['santri'] as $s) { if ($s['status'] === 'aktif') { $aktif++; } }
    $hariIni = db_tanggal_sekarang($db);
    $trxHari = 0;
    foreach ($db['transaksi'] as $t) { if ($t['tanggal'] === $hariIni) { $trxHari++; } }

    $bkRincian = saldo_bank_cash($db);
    $bankRincian = 0.0;
    foreach (daftar_bank() as $k) { $bankRincian += $bkRincian[$k]; }

    out([
        'saldo'        => $saldo['saldo'],
        'saldo_awal'   => $saldo['saldo_awal'],
        /* rincian kas fisik: bank + cash memuat seluruh kas (saldo awal kas tunai +
           saldo awal bank + seluruh mutasi); kas khusus santri adalah angka tampilan
           (saldo riil uang saku/tabungan/tagihan lain) — bukan potongan terpisah,
           jadi bank + cash ≠ total bila saldo awal kas khusus ≠ 0.
           `total` = saldo − saldo awal akun pemasukan (bukan kas fisik) */
        'rincian_kas'  => ['bank' => $bankRincian, 'cash' => $bkRincian['Cas'],
                           'kas_khusus' => $bkRincian['kas_khusus'],
                           'kas_khusus_awal' => $bkRincian['kas_khusus_awal'],
                           'total' => $bkRincian['total']],
        'total_masuk'  => $saldo['total_masuk'],
        'total_keluar' => $saldo['total_keluar'],
        'bulan_ini'    => ['periode' => $bulanIni, 'masuk' => $masukBulan, 'keluar' => $keluarBulan, 'saldo_bulan' => $masukBulan - $keluarBulan],
        'tren'         => $tren,
        'topKategori'  => $topKategori,
        'iuran'        => [
            'periode'   => $bulanIni,
            'total'     => $totalIuran,
            'terkumpul' => $terkumpul,
            'sisa'      => $totalIuran - $terkumpul,
            'persen'    => $totalIuran > 0 ? (int)round($terkumpul / $totalIuran * 100) : 0,
        ],
        'tunggakan'    => ['jumlah_item' => count($tunggakan), 'total' => $jumlahTunggakan],
        'santri'       => ['total' => count($db['santri']), 'aktif' => $aktif],
        'transaksi_hari_ini' => $trxHari,
    ]);
}

/* =========================================================
 * LAPORAN
 * ========================================================= */
if ($p === 'laporan' && $method === 'GET') {
    if ($sub === 'iuran') {
        $periode = isset($_GET['periode']) ? (string)$_GET['periode'] : '';
        $list = $db['tagihan'];
        if ($periode !== '') {
            $list = array_values(array_filter($list, function ($t) use ($periode) { return $t['periode'] === $periode; }));
        }
        $per = [];
        foreach ($list as $t) {
            $pp = $t['periode'];
            if (!isset($per[$pp])) {
                $per[$pp] = ['periode' => $pp, 'total' => 0.0, 'terkumpul' => 0.0, 'sisa' => 0.0,
                             'jumlah_tagihan' => 0, 'lunas' => 0, 'belum' => 0, 'sebagian' => 0];
            }
            $r    = &$per[$pp];
            $r['total']         += (float)$t['nominal'];
            $r['sisa']          += tagihan_sisa($db, $t);
            $r['jumlah_tagihan'] += 1;
            $st = tagihan_status($db, $t);
            $r[$st] += 1;
            unset($r);
        }
        foreach ($per as $k => $r) { $per[$k]['terkumpul'] = $r['total'] - $r['sisa']; }
        $arr = array_values($per);
        usort($arr, function ($a, $b) { return strcmp($b['periode'], $a['periode']); });
        out($arr);
    }

    $dari   = isset($_GET['dari']) ? (string)$_GET['dari'] : '0000-01-01';
    $sampai = isset($_GET['sampai']) ? (string)$_GET['sampai'] : '9999-12-31';
    $jenis  = isset($_GET['jenis']) ? (string)$_GET['jenis'] : 'semua';
    $rows = array_values(array_filter($db['transaksi'], function ($t) use ($dari, $sampai) {
        return $t['tanggal'] >= $dari && $t['tanggal'] <= $sampai;
    }));
    if ($jenis !== '' && $jenis !== 'semua') {
        $rows = array_values(array_filter($rows, function ($t) use ($jenis) { return $t['jenis'] === $jenis; }));
    }
    $km = kategori_map($db);
    $perKat = []; $masuk = 0.0; $keluar = 0.0;
    foreach ($rows as $t) {
        $kid = $t['kategori_id'];
        if (!isset($perKat[$kid])) {
            $perKat[$kid] = [
                'kategori' => isset($km[$kid]) ? $km[$kid]['nama'] : '-',
                'jenis'    => $t['jenis'],
                'warna'    => isset($km[$kid]) ? $km[$kid]['warna'] : '#94a3b8',
                'jumlah'   => 0.0, 'jumlah_item' => 0,
            ];
        }
        $perKat[$kid]['jumlah'] += (float)$t['jumlah'];
        $perKat[$kid]['jumlah_item'] += 1;
        if ($t['jenis'] === 'masuk') { $masuk += (float)$t['jumlah']; } else { $keluar += (float)$t['jumlah']; }
    }
    $rincian = array_values($perKat);
    usort($rincian, function ($a, $b) { return $b['jumlah'] <=> $a['jumlah']; });

    $trx = [];
    foreach ($rows as $t) {
        $trx[] = array_merge($t, [
            'kategori' => isset($km[$t['kategori_id']]) ? $km[$t['kategori_id']]['nama'] : '-',
            'warna'    => isset($km[$t['kategori_id']]) ? $km[$t['kategori_id']]['warna'] : '#94a3b8',
        ]);
    }
    usort($trx, function ($a, $b) { return strcmp($b['tanggal'], $a['tanggal']); });

    out([
        'periode' => ['dari' => $dari, 'sampai' => $sampai],
        'ringkas' => ['masuk' => $masuk, 'keluar' => $keluar, 'selisih' => $masuk - $keluar, 'jumlah_transaksi' => count($rows)],
        'rincian_kategori' => $rincian,
        'transaksi' => $trx,
    ]);
}

/* =========================================================
 * BACKUP / RESTORE / RESET / DEMO
 * Backup memuat data global (db.json) + seluruh data tahun
 * (data/tahun/<tahun>.json) di bawah kunci "tahun_data".
 * ========================================================= */
if ($p === 'backup' && $method === 'GET') {
    header('Content-Type: application/json');
    header('Content-Disposition: attachment; filename="backup-keuangan-' . date('Y-m-d') . '.json"');
    $outB = db_baca_master();          // global saja (tanpa kunci tahun)
    $outB['tahun_aktif'] = db_tahun();
    $outB['tahun_data']  = db_tahun_semua();
    echo json_encode($outB, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    exit;
}
if ($p === 'restore' && $method === 'POST') {
    if (!isset($body['pengaturan'])) { fail('File backup tidak valid'); }
    $tahunData = null;
    if (isset($body['tahun_data']) && is_array($body['tahun_data'])) {
        $tahunData = $body['tahun_data'];
        unset($body['tahun_data']);
    }
    /* kunci tahun tidak ikut db.json — dipisah dulu lalu ditulis ke file tahunnya.
       santri/kreditur (IDENTITAS per tahun) tidak ikut dipisah: tetap di $body
       supaya db_save menulisnya ke tahun aktif, lalu digabung juga ke tahun dasar
       agar rantai salin tahun berikutnya tetap punya sumber. */
    $kunciTahun = [];
    foreach (db_kunci_tahun() as $kT) {
        if ($kT === 'santri' || $kT === 'kreditur') { continue; }
        if (isset($body[$kT]) && is_array($body[$kT])) { $kunciTahun[$kT] = $body[$kT]; }
        unset($body[$kT]);
    }
    unset($body['saldo_awal_tahun']);
    $db = array_merge(db_default(), $body);
    /* backup tanpa identitas di root (format lama yang sudah berbasis file tahun)
       → jangan menimpa identitas tahun aktif yang sudah ada dengan daftar kosong */
    if (!array_key_exists('santri', $body) || !array_key_exists('kreditur', $body)) {
        $akt = db_baca_tahun_raw(db_tahun());
        if (is_array($akt)) {
            if (!array_key_exists('santri', $body) && isset($akt['santri']))     { $db['santri'] = $akt['santri']; }
            if (!array_key_exists('kreditur', $body) && isset($akt['kreditur'])) { $db['kreditur'] = $akt['kreditur']; }
        }
    }
    /* akun login & sesi aktif tidak ikut ditimpa backup (agar tidak keluar sendiri) */
    $db['sesi'] = $SESI_LAMA;
    if (empty($db['pengguna'])) { $db['pengguna'] = $PENGGUNA_LAMA; }
    pengguna_sinkron_counter($db);
    auth_admin($db);          // pastikan selalu ada akun admin
    db_save($db);
    if ($tahunData !== null) {
        /* backup format baru: seluruh tahun ada di "tahun_data" */
        db_tahun_simpan_semua($tahunData);
        $ta = (int)($body['tahun_aktif'] ?? 0);
        if ($ta >= TAHUN_PERTAMA && $ta !== db_tahun()) { db_tahun_set($ta); }
    } elseif ($kunciTahun) {
        /* backup lama (satu tahun menempel di root) → digabung ke file tahunnya */
        db_tahun_gabung($kunciTahun);
        /* identitas juga menempel ke tahun dasar supaya tahun berikutnya bisa menyalin */
        if (!empty($db['santri']) || !empty($db['kreditur'])) {
            db_tahun_gabung(['santri' => $db['santri'] ?? [], 'kreditur' => $db['kreditur'] ?? []], TAHUN_PERTAMA);
        }
    }
    out(['ok' => true, 'pesan' => 'Backup berhasil dipulihkan']);
}
if ($p === 'reset' && $method === 'POST') {
    db_tahun_hapus_semua();            // seluruh data tahun ikut dikosongkan
    $db = db_default();
    $db['pengguna'] = $PENGGUNA_LAMA;   // akun login tetap dipertahankan
    $db['sesi']     = $SESI_LAMA;
    pengguna_sinkron_counter($db);
    auth_admin($db);                 // pastikan selalu ada akun admin
    db_save($db);
    out(['ok' => true, 'pesan' => 'Data dikosongkan']);
}
if ($p === 'demo' && $method === 'POST') {
    db_tahun_hapus_semua();            // data lama diganti total oleh data demo
    $db = seed_demo();
    $db['pengguna'] = $PENGGUNA_LAMA;   // akun login tetap dipertahankan
    $db['sesi']     = $SESI_LAMA;
    pengguna_sinkron_counter($db);
    auth_admin($db);                 // pastikan selalu ada akun admin
    db_save($db);
    out(['ok' => true, 'pesan' => 'Data demo berhasil dimuat']);
}

fail('Endpoint tidak ditemukan', 404);

} catch (Throwable $e) {
    fail('Kesalahan server: ' . $e->getMessage(), 500);
}

