<?php
/**
 * Aplikasi Keuangan Pondok Pesantren
 * Helper penyimpanan JSON — tanpa database, ramah shared hosting.
 */

/* Zona waktu resmi aplikasi: WIB (pesantren di Bogor, Jawa Barat).
   Tanpa baris ini tanggal & jam mengikuti php.ini hosting — sering UTC — sehingga
   chip tanggal, default form ("hari ini") & jatuh tempo tertinggal 7 jam dari
   pengguna (00.00–07.00 WIB masih menampilkan tanggal kemarin). */
date_default_timezone_set('Asia/Jakarta');

/* =========================================================
 * DATA PER TAHUN
 *   db.json           → data GLOBAL (pengaturan, akun, login, kategori, guru, …)
 *   data/tahun/Y.json → data tahun Y (jurnal, tagihan, pembayaran, …) + IDENTITAS
 *                       tahun Y: santri & kreditur (salinan per tahun — id sama
 *                       agar riwayat wali/tagihan tetap nyambung) + tahun_ajaran
 * Dropdown tahun di pojok kanan atas menentukan tahun AKTIF (berlaku untuk
 * semua sesi: admin, wali, UPJ, bot WA & cetak PDF). Tahun baru otomatis:
 *   • memakai SALDO AWAL = saldo akhir tahun sebelumnya (db_saldo_awal_tahun)
 *   • MENYALIN santri, kreditur, rekap insentif & tahun ajaran dari tahun
 *     sebelumnya, tetapi NOMINAL TAGIHAN (spp/infaq/laundry/dll) direset 0
 *     — lihat db_baca, db_salin_santri, db_salin_kreditur.
 * ========================================================= */
/** Tahun pertama aplikasi — dasar saldo awal (kas manual, kolom Data Santri) */
const TAHUN_PERTAMA = 2026;

function db_file(): string {
    return __DIR__ . '/data/db.json';
}

/**
 * Kunci data yang disimpan PER TAHUN.
 * Kelompok keuangan (berisi tanggal/periode) + identitas tahun (santri, kreditur)
 * yang di-SALIN antar tahun (id sama) supaya riwayat wali/tagihan tetap nyambung.
 */
function db_kunci_tahun(): array {
    return ['jurnal', 'tagihan', 'pembayaran', 'transaksi', 'tarik_tunai',
            'pembagian', 'gaji', 'insentif_rekap', 'surat_terbit',
            'santri', 'kreditur', 'kepulangan'];
}

function db_tahun_dir(): string {
    return __DIR__ . '/data/tahun';
}

function db_tahun_file(int $tahun): string {
    return db_tahun_dir() . '/' . $tahun . '.json';
}

/** Tulis JSON aman (tmp + rename) — dipakai db.json & file tahun */
function db_tulis_json(string $f, array $data): void {
    $dir = dirname($f);
    if (!is_dir($dir)) { @mkdir($dir, 0755, true); }
    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
    $tmp  = $f . '.' . uniqid('', true) . '.tmp';
    if (@file_put_contents($tmp, $json, LOCK_EX) === false) {
        throw new RuntimeException('Folder data/ tidak bisa ditulis. Ubah permission folder data/ menjadi 755 atau 775.');
    }
    if (!@rename($tmp, $f)) {
        @copy($tmp, $f);
        @unlink($tmp);
    }
}

/* ---------- cache statis per proses (aman: tiap request PHP proses baru) ---------- */
function &db_cache_master()   { static $m = null; return $m; }
function &db_cache_tahun()    { static $t = null; return $t; }
function &db_cache_saldo()    { static $c = [];  return $c; }

/** Baca db.json apa adanya (tanpa cache) */
function db_master_baca(): array {
    $f = db_file();
    $d = db_default();
    if (file_exists($f)) {
        $j = json_decode((string)file_get_contents($f), true);
        if (is_array($j)) {
            foreach ($j as $k => $v) { $d[$k] = $v; }
        }
    }
    foreach (db_default()['counters'] as $k => $v) {
        if (!isset($d['counters'][$k])) { $d['counters'][$k] = 0; }
    }
    return $d;
}

/**
 * Pindahkan IDENTITAS (santri, kreditur) dari db.json ke data/tahun/TAHUN_PERTAMA.json
 * — sekali jalan, idempoten (digabung per id, tidak ada yang hilang). Sekalian
 * menyalin tahun ajaran lama ke file tahun dasar supaya nilainya tidak ikut
 * berubah saat tahun ajaran di tahun lain diedit.
 * @return bool true bila db.json perlu ditulis ulang
 */
function db_pindah_identitas(array &$m): bool {
    $ada = false;
    foreach (['santri', 'kreditur'] as $k) {
        if (!empty($m[$k]) && is_array($m[$k])) { $ada = true; break; }
    }
    if (!$ada) { return false; }

    $f = db_tahun_file(TAHUN_PERTAMA);
    $j = null;
    if (file_exists($f)) {
        $j = json_decode((string)file_get_contents($f), true);
        if (!is_array($j)) { $j = null; }
    }
    if ($j === null) { $j = ['tahun' => TAHUN_PERTAMA]; }

    foreach (['santri', 'kreditur'] as $k) {
        if (empty($m[$k]) || !is_array($m[$k])) { continue; }
        foreach ($m[$k] as $rec) {
            if (!is_array($rec) || (string)($rec['id'] ?? '') === '') { continue; }
            $dup = false;
            foreach (($j[$k] ?? []) as $e) {
                if (is_array($e) && (string)($e['id'] ?? '') === (string)$rec['id']) { $dup = true; break; }
            }
            if (!$dup) { $j[$k][] = $rec; }
        }
        unset($m[$k]);
    }
    if (!isset($j['tahun_ajaran'])) {
        $ta = trim((string)($m['pengaturan']['tahun_ajaran'] ?? ''));
        if ($ta !== '') { $j['tahun_ajaran'] = $ta; }
    }
    db_tulis_json($f, $j);
    return true;
}

/** Data global (db.json) — kunci tahun selalu diambil dari file tahun, bukan dari sini */
function db_baca_master(): array {
    $c = &db_cache_master();
    if ($c === null) {
        $c = db_master_baca();
        $pindah = db_pindah_identitas($c);           // santri/kreditur → data/tahun/2026.json
        if (db_tahun_migrasi($c)) { $pindah = true; }
        foreach (db_kunci_tahun() as $k) { unset($c[$k]); }
        unset($c['saldo_awal_tahun']);
        if ($pindah) { db_tulis_json(db_file(), $c); }   // bersihkan db.json sekali jalan
    }
    return $c;
}

/** Simpan data global saja (db.json) + perbarui cache */
function db_simpan_master(array $m): void {
    foreach (db_kunci_tahun() as $k) { unset($m[$k]); }
    unset($m['saldo_awal_tahun']);
    db_tulis_json(db_file(), $m);
    $c = &db_cache_master();
    $c = $m;
}

/** Tahun sebuah baris data lama (dipakai migrasi db.json → data/tahun/) */
function db_tahun_dari_rec(string $kunci, array $rec): int {
    foreach (['tanggal', 'periode', 'dibuat'] as $f) {
        $v = trim((string)($rec[$f] ?? ''));
        if (preg_match('/^(\d{4})/', $v, $m)) { return (int)$m[1]; }
    }
    return TAHUN_PERTAMA;
}

/**
 * Gabungkan baris data ber-tahun ($sumber berisi kunci tahun) ke file
 * data/tahun/<tahun>.json (digabung per id — idempoten, tidak ada yang hilang).
 * Identitas (santri, kreditur) TIDAK punya tanggal → selalu ke $tahunDefault,
 * karena tahun barunya adalah salinan tahun sebelumnya (bukan data baru).
 * @return bool true bila ada baris yang benar-benar ditulis
 */
function db_tahun_gabung(array $sumber, int $tahunDefault = TAHUN_PERTAMA): bool {
    $dir = db_tahun_dir();
    if (!is_dir($dir)) { @mkdir($dir, 0755, true); }
    $baca = []; $simpan = [];
    foreach (db_kunci_tahun() as $k) {
        $identitas = ($k === 'santri' || $k === 'kreditur');
        foreach (($sumber[$k] ?? []) as $rec) {
            if (!is_array($rec)) { continue; }
            $y = $identitas ? $tahunDefault : db_tahun_dari_rec($k, $rec);
            if (!isset($baca[$y])) {
                $f   = db_tahun_file($y);
                $j   = file_exists($f) ? json_decode((string)file_get_contents($f), true) : null;
                $baca[$y]   = is_array($j) ? $j : ['tahun' => $y];
                $simpan[$y] = false;
            }
            $adaId = false;
            foreach (($baca[$y][$k] ?? []) as $e) {
                if (is_array($e) && ($rec['id'] ?? '') !== '' && ($e['id'] ?? '') === $rec['id']) { $adaId = true; break; }
            }
            if ($adaId) { continue; }
            $baca[$y][$k][] = $rec;
            $simpan[$y] = true;
        }
    }
    if (!$baca) { return false; }
    $adaTulis = false;
    foreach ($baca as $y => $isi) {
        if (!empty($simpan[$y])) { db_tulis_json(db_tahun_file((int)$y), $isi); $adaTulis = true; }
    }
    return $adaTulis;
}

/**
 * Migrasi sekali-jalan: memindahkan data ber-tanggal dari db.json ke
 * data/tahun/<tahun>.json. Bila file tahun sudah ada tetapi db.json masih
 * memuat data tahun (mis. user menyalin db.json lama), barisnya DIGABUNGKAN
 * (tidak ada yang hilang — dicek lewat id).
 * @return bool true bila db.json masih memuat data tahun (perlu ditulis ulang)
 */
function db_tahun_migrasi(array $master): bool {
    $dir = db_tahun_dir();
    if (!is_dir($dir)) { @mkdir($dir, 0755, true); }
    $adaData = false;
    foreach (db_kunci_tahun() as $k) {
        if (!empty($master[$k]) && is_array($master[$k])) { $adaData = true; break; }
    }
    $adaFile = glob($dir . '/*.json') ?: [];
    if (!$adaData) {
        if (!$adaFile) { @file_put_contents($dir . '/.migrasi', 'ok'); }
        return false;
    }
    if (!db_tahun_gabung($master)) {
        $b = db_baca_tahun(TAHUN_PERTAMA);
        db_tulis_json(db_tahun_file(TAHUN_PERTAMA), ['tahun' => TAHUN_PERTAMA] + $b);
    }
    @file_put_contents($dir . '/.migrasi', 'ok');
    return $adaData;
}

/** Seluruh file tahun → [tahun => isi] (untuk backup) */
function db_tahun_semua(): array {
    $out = [];
    foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) {
        $y = (int)basename($f, '.json');
        $j = json_decode((string)file_get_contents($f), true);
        if (is_array($j)) { $out[$y] = $j; }
    }
    ksort($out);
    return $out;
}

/** Tulis ulang seluruh file tahun dari peta [tahun => isi] (untuk restore) */
function db_tahun_simpan_semua(array $peta): void {
    $dir = db_tahun_dir();
    if (!is_dir($dir)) { @mkdir($dir, 0755, true); }
    foreach ($peta as $y => $isi) {
        $y = (int)$y;
        if ($y < TAHUN_PERTAMA || !is_array($isi)) { continue; }
        db_tulis_json(db_tahun_file($y), ['tahun' => $y] + $isi);
    }
}

/** Hapus seluruh file tahun (dipakai reset/demo) — tahun aktif ikut dibersihkan */
function db_tahun_hapus_semua(): void {
    foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) { @unlink($f); }
    $s = &db_cache_saldo();
    $s = [];
}

/** Baca satu file tahun → hanya kunci tahun (kosong bila file belum ada) */
function db_baca_tahun(int $tahun): array {
    $out = [];
    foreach (db_kunci_tahun() as $k) { $out[$k] = []; }
    $f = db_tahun_file($tahun);
    if (!file_exists($f)) { return $out; }
    $j = json_decode((string)file_get_contents($f), true);
    if (!is_array($j)) { return $out; }
    foreach (db_kunci_tahun() as $k) {
        if (isset($j[$k]) && is_array($j[$k])) { $out[$k] = $j[$k]; }
    }
    return $out;
}

/** Isi file tahun apa adanya (null bila file tidak ada/rusak) — membedakan "key kosong" vs "file belum ada" */
function db_baca_tahun_raw(int $tahun): ?array {
    $f = db_tahun_file($tahun);
    if (!file_exists($f)) { return null; }
    $j = json_decode((string)file_get_contents($f), true);
    return is_array($j) ? $j : null;
}

/** Tahun aktif (global) — bila belum pernah diatur: file tahun terbaru, else max(2026, tahun sekarang) */
function db_tahun(): int {
    $c = &db_cache_tahun();
    if ($c === null) {
        $t = (int)(db_baca_master()['tahun_aktif'] ?? 0);
        if ($t < TAHUN_PERTAMA) {
            $t = 0;
            foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) {
                $y = (int)basename($f, '.json');
                if ($y > $t) { $t = $y; }
            }
            if ($t < TAHUN_PERTAMA) { $t = max(TAHUN_PERTAMA, (int)date('Y')); }
        }
        $c = $t;
    }
    return (int)$c;
}

/** Ganti tahun aktif (endpoint p=tahun) — hanya db.json yang disentuh */
function db_tahun_set(int $tahun): void {
    $m = db_baca_master();
    $m['tahun_aktif'] = $tahun;
    db_simpan_master($m);
    $c = &db_cache_tahun();
    $c = $tahun;
    $s = &db_cache_saldo();
    $s = [];
}

/**
 * Daftar tahun di dropdown: 2026 … max(tahun sekarang+1, file tahun terakhir+1).
 * +1 dari file terakhir membuat tahun berikutnya SELALU tersedia begitu sebuah
 * tahun dibuat (mis. 2027.json ada → 2028 ikut muncul, walau belum waktunya).
 */
function db_tahun_daftar(): array {
    $set = [];
    $maksFile = 0;
    foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) {
        $y = (int)basename($f, '.json');
        if ($y >= TAHUN_PERTAMA) { $set[$y] = true; if ($y > $maksFile) { $maksFile = $y; } }
    }
    $akhir = max(TAHUN_PERTAMA, (int)date('Y') + 1, $maksFile + 1);
    for ($y = TAHUN_PERTAMA; $y <= $akhir; $y++) { $set[$y] = true; }
    $set[db_tahun()] = true;
    $out = array_keys($set);
    sort($out);
    return array_values($out);
}

/** Tahun yang benar-benar punya file data — dipakai pilihan tahun informasi wali
    supaya tahun tanpa data (mis. 2028 yang baru rentang daftar) tidak ditawarkan */
function db_tahun_ada(): array {
    $out = [];
    foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) {
        $y = (int)basename($f, '.json');
        if ($y >= TAHUN_PERTAMA) { $out[] = $y; }
    }
    sort($out);
    return array_values($out);
}

/** Nama akun lama → nama baru (rename 2026) */
function db_nama_akun_map(): array {
    return ['Pembagian Uang Saku' => 'Penarikan Uang Saku',
            'Pengembalian Tagihan Lain-lain' => 'Tagihan Lain-lain'];
}

/** Terapkan rename nama akun saat data dibaca (idempoten — ikut tertulis kembali saat db_save) */
function db_terapkan_nama_akun(array $db): array {
    $map = db_nama_akun_map();
    foreach (db_kunci_tahun() as $k) {
        foreach (($db[$k] ?? []) as $i => $rec) {
            if (!is_array($rec)) { continue; }
            foreach (['akun', 'sumber_dana'] as $f) {
                if (isset($rec[$f]) && isset($map[$rec[$f]])) { $db[$k][$i][$f] = $map[$rec[$f]]; }
            }
        }
    }
    foreach (($db['akun'] ?? []) as $i => $a) {
        if (!is_array($a)) { continue; }
        foreach (['nama', 'asli'] as $f) {
            if (isset($a[$f]) && isset($map[$a[$f]])) { $db['akun'][$i][$f] = $map[$a[$f]]; }
        }
    }
    return $db;
}

/** Gabungan data global + data tahun $tahun + saldo awal carry-over tahun tsb */
function db_baca(int $tahun): array {
    $db = db_baca_master();
    $raw = db_baca_tahun_raw($tahun);
    foreach (db_baca_tahun($tahun) as $k => $v) { $db[$k] = $v; }

    /* IDENTITAS TAHUN — file tahun baru (2027 dst) belum memuat santri/kreditur/
       rekap insentif → disalin dari tahun sebelumnya. array_key_exists (bukan
       empty) supaya tahun yang sengaja dikosongkan admin TIDAK disalin ulang. */
    if ($tahun > TAHUN_PERTAMA) {
        $prev = null;
        $ambil = function () use ($tahun, &$prev) {
            if ($prev === null) { $prev = db_baca($tahun - 1); }
            return $prev;
        };
        if (!is_array($raw) || !array_key_exists('santri', $raw)) {
            $db['santri'] = db_salin_santri($ambil()['santri']);
        }
        if (!is_array($raw) || !array_key_exists('kreditur', $raw)) {
            $db['kreditur'] = db_salin_kreditur($ambil());
        }
        if (!is_array($raw) || !array_key_exists('insentif_rekap', $raw)) {
            $db['insentif_rekap'] = $ambil()['insentif_rekap'];
        }
    }

    /* TAHUN AJARAN per tahun (kop cetak/PDF) — nilai tersimpan di file tahun */
    $ta = is_array($raw) ? trim((string)($raw['tahun_ajaran'] ?? '')) : '';
    if ($ta === '' && $tahun === TAHUN_PERTAMA) {
        $ta = trim((string)(db_baca_master()['pengaturan']['tahun_ajaran'] ?? ''));
    }
    if ($ta === '') { $ta = ($tahun - 1) . '/' . $tahun; }
    $db['pengaturan']['tahun_ajaran'] = $ta;

    $db = db_terapkan_nama_akun($db);
    unset($db['saldo_awal_tahun']);
    $sa = db_saldo_awal_tahun($tahun);
    if ($sa !== null) { $db['saldo_awal_tahun'] = $sa; }
    return $db;
}

/** Salin daftar santri ke tahun baru: identitas & saldo awal ikut, NOMINAL TAGIHAN direset 0 */
function db_salin_santri(array $src): array {
    $reset = [];
    foreach (tagihan_kolom() as $k) { $reset[] = $k['key']; }
    $out = [];
    foreach ($src as $s) {
        if (!is_array($s)) { continue; }
        $c = $s;
        foreach ($reset as $k) { $c[$k] = 0.0; }
        $out[] = $c;
    }
    return $out;
}

/**
 * Saldo akhir hutang tiap kreditur untuk tahun berjalan — saldo awal + pinjaman
 * (akun "Hutang") − angsuran (akun "Biaya Angsuran Hutang"), seluruh jurnal
 * tanpa filter tanggal. Rumus sama dengan p=kreditur GET (api.php).
 * @return array [kreditur_id => float]
 */
function kreditur_saldo_akhir(array $db): array {
    $akunMasuk  = akun_resolve($db, 'Hutang');
    $akunKeluar = akun_resolve($db, 'Biaya Angsuran Hutang');
    $list = [];
    foreach (($db['kreditur'] ?? []) as $k) {
        if (!is_array($k)) { continue; }
        $id = (string)($k['id'] ?? '');
        if ($id === '') { continue; }
        $list[$id] = ['nama' => (string)($k['nama'] ?? ''),
                      'saldo_awal' => (float)($k['saldo_awal'] ?? 0),
                      'masuk' => 0.0, 'keluar' => 0.0];
    }
    $byNama = [];
    foreach ($list as $id => $k) { $byNama[lower($k['nama'])] = $id; }

    foreach (($db['jurnal'] ?? []) as $x) {
        if (!is_array($x)) { continue; }
        $arah = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
        if ($arah === 'masuk') {
            $akunX = trim((string)($x['akun'] ?? ''));
            if ($akunX === '') { $akunX = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
            if ($akunX !== $akunMasuk) { continue; }
        } elseif (trim((string)($x['akun'] ?? '')) !== $akunKeluar) {
            continue;
        }
        $nKred = trim((string)($x['nama'] ?? ''));
        if ($nKred === '') { $nKred = trim((string)($x['dibayarkan'] ?? '')); }
        if ($nKred === '') { continue; }
        $kid = $byNama[lower($nKred)] ?? '';
        if ($kid === '') { continue; }
        $n = (float)($x['nominal'] ?? 0);
        if ($arah === 'masuk') { $list[$kid]['masuk'] += $n; }
        else                   { $list[$kid]['keluar'] += $n; }
    }
    $out = [];
    foreach ($list as $id => $k) { $out[$id] = $k['saldo_awal'] + $k['masuk'] - $k['keluar']; }
    return $out;
}

/** Salin kreditur dari db tahun sebelumnya — saldo awal = saldo akhir hutang tahun itu */
function db_salin_kreditur(array $prev): array {
    $akhir = kreditur_saldo_akhir($prev);
    $out = [];
    foreach (($prev['kreditur'] ?? []) as $k) {
        if (!is_array($k)) { continue; }
        $id = (string)($k['id'] ?? '');
        $c = $k;
        $c['saldo_awal'] = (float)($akhir[$id] ?? (float)($k['saldo_awal'] ?? 0));
        $out[] = $c;
    }
    return $out;
}

/**
 * Materialisasi file tahun: bila belum memuat identitas (santri), salin dari
 * db_baca lalu tulis. Dipakai saat admin memilih tahun baru (tanpa dialog).
 */
function db_tahun_siapkan(int $tahun, array $db): void {
    $raw = db_baca_tahun_raw($tahun);
    if (is_array($raw) && array_key_exists('santri', $raw)) { return; }
    db_save($db);
}

function db_default(): array {
    return [
        'pengaturan' => [
            'nama_pesantren' => 'Pondok Pesantren Ash-Shiddiq',
            'alamat'         => 'Jl. Raya Sukamaju No. 12, Bogor, Jawa Barat',
            'tahun_ajaran'   => '2025/2026',
            'saldo_awal'     => 5000000,   // saldo awal kas TUNAI (cash) — saldo awal tiap bank di saldo_awal_bank
            'saldo_awal_bank'=> ['BRI' => 0, 'BSI' => 0, 'BPD' => 0],  // saldo awal per bank (nambah total Saldo Kas)
            'wa_keluar_otomatis' => true,  // sakelar WA otomatis info pengeluaran akun khusus ke wali (Pengaturan → WA Bridge)
            'logo_teks'      => 'PP',
        ],
        'kategori'      => [],
        'santri'        => [],
        'kolom_custom'  => [],
        'jurnal'        => [],
        'jenis_tagihan' => [],
        'tagihan'       => [],
        'pembayaran'    => [],
        'transaksi'     => [],
        'tarik_tunai'   => [],     // riwayat penarikan tunai dari bank → cash (kartu Saldo Bank & Cash)
        'akun'          => [],     // akun pemasukan/pengeluaran tambahan & hasil rename bawaan: {id, jenis, nama, asli, aktif}
        'pengguna'      => [],     // akun login: admin & wali santri {id, peran, username, sandi, nama, santri_id, aktif}
        'sesi'          => [],     // sesi login aktif: token → {peran, pengguna_id, santri_id, kadaluarsa}
        'antre_wa'      => [],
        'surat_terbit'  => [],     // riwayat nomor surat tagihan yang diterbitkan
        'pembagian'     => [],     // riwayat pembagian uang saku kumulatif (+ file PDF di data/pembagian/)
        'kreditur'      => [],     // daftar nama kreditur (pihak yang dipinjami): {id, nama, catatan, saldo_awal (saldo awal hutang — boleh minus), dibuat}
        'guru'          => [],     // data guru & karyawan: {id, nama, jabatan, jabatan_2 (teks "Jabatan 2" — sinkron dua arah dg Rekap & terisi otomatis dari baris rekap bila kosong), no_wa, gaji_pokok(+_vol,_sat) = pokok SMP, gaji_pokok_sma(+_vol) = pokok SMA (TERPISAH, tidak digabung), tunjangan(+_vol,_sat), insentif, insentif_rinci[{jenis_id,nama,nominal,volume,satuan}], potongan(+_vol,_sat), potongan_jenis (teks kolom "Jenis" — sinkron dua arah dg Rekap Insentif & terisi otomatis dari baris rekap bila kosong), aktif, dibuat, ubah} — volume>0 → jumlah = volume×nominal
        'gaji'          => [],     // batch pembayaran gaji per periode: {id, periode, tanggal, no_bkk, akun, sumber_dana, items[](snapshot komponen+vol/sat per guru), total, dibuat} + slip JPG di data/gaji/
        'jenis_insentif' => [],    // jenis insentif custom utk gaji: {id, nama, aktif, dibuat, ubah} — jadi kolom di form bayar & rincian slip
        'insentif_rekap' => [],    // rekap insentif bulanan (spreadsheet canvas tab Data Gaji): {id, periode 'YYYY-MM', baris[{nama, c{kolom_id: nilai}}], dibuat, ubah}
        'counters' => [
            'santri' => 0, 'transaksi' => 0, 'tagihan' => 0,
            'pembayaran' => 0, 'kategori' => 0, 'jenis_tagihan' => 0,
            'jurnal' => 0, 'kolom_custom' => 0, 'surat' => 0, 'tarik_tunai' => 0,
            'pembagian' => 0, 'pengguna' => 0, 'kreditur' => 0,
            'guru' => 0, 'gaji' => 0, 'insentif_jenis' => 0, 'insentif_rekap' => 0,
        ],
    ];
}

/** Data tahun aktif (global) + data global + saldo awal carry-over */
function db_load(): array {
    return db_baca(db_tahun());
}

/**
 * Simpan: kunci tahun → data/tahun/<tahun>.json, sisanya → db.json.
 * $db['saldo_awal_tahun'] TIDAK ikut ditulis (hasil hitung, bukan data).
 */
function db_save(array $db): void {
    $tahun = db_tahun();
    $tahunData = [];
    foreach (db_kunci_tahun() as $k) {
        $tahunData[$k] = $db[$k] ?? [];
        unset($db[$k]);
    }
    unset($db['saldo_awal_tahun']);
    /* Tahun Ajaran ikut ke file tahun (kop cetak) — beda tahun boleh beda nilai */
    $ta = trim((string)($db['pengaturan']['tahun_ajaran'] ?? ''));
    if ($ta !== '') { $tahunData['tahun_ajaran'] = $ta; }
    $db['tahun_aktif'] = $tahun;
    db_simpan_master($db);
    db_tulis_json(db_tahun_file($tahun), ['tahun' => $tahun] + $tahunData);
}

function uid(array &$db, string $prefix): string {
    $db['counters'][$prefix] = (int)($db['counters'][$prefix] ?? 0) + 1;
    return strtoupper(substr($prefix, 0, 3)) . '-' . str_pad((string)$db['counters'][$prefix], 5, '0', STR_PAD_LEFT);
}

function rupiah($n): string {
    return 'Rp ' . number_format((float)$n, 0, ',', '.');
}

/** Tanggal panjang Indonesia: 2026-11-02 → "2 November 2026" */
function tgl_panjang_id(string $tgl): string {
    $p = explode('-', $tgl);
    if (count($p) !== 3 || !checkdate((int)$p[1], (int)$p[2], (int)$p[0])) { return $tgl; }
    return (int)$p[2] . ' ' . bulan_nama()[(int)$p[1] - 1] . ' ' . $p[0];
}

/* ---------------------------------------------------------------
 * Kolom tagihan bawaan (Data Santri)
 * --------------------------------------------------------------- */
function bulan_nama(): array {
    return ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
}

function tagihan_kolom(): array {
    $bln   = bulan_nama();
    $kolom = [];
    foreach (['spp' => 'SPP', 'infaq' => 'Infaq Wajib', 'laundry' => 'Laundry Wajib'] as $pre => $nama) {
        for ($i = 1; $i <= 12; $i++) {
            $suf = str_pad((string)$i, 2, '0', STR_PAD_LEFT);
            $kolom[] = ['key' => $pre . '_' . $suf, 'nama' => $nama . ' ' . $bln[$i - 1], 'grup' => $pre, 'singkat' => $bln[$i - 1]];
        }
    }
    $lain = [
        'administrasi_awal'      => 'Administrasi Awal',
        'wakaf'                  => 'Wakaf',
        'daftar_ulang'           => 'Daftar Ulang',
        'tunggakan_spp'          => 'Tunggakan SPP',
        'tunggakan_infaq'        => 'Tunggakan Infaq Wajib',
        'tunggakan_laundry'      => 'Tunggakan Laundry Wajib',
        'tunggakan_daftar_ulang' => 'Tunggakan Daftar Ulang',
        'akhirusanah'            => 'Akhirusanah',
        'study_tour'             => 'Study Tour',
        'bimbel'                 => 'Bimbel',
        'rihlah'                 => 'Rihlah',
    ];
    foreach ($lain as $k => $n) {
        $kolom[] = ['key' => $k, 'nama' => $n, 'grup' => 'lainnya', 'singkat' => $n];
    }
    return $kolom;
}

/** Kolom kas khusus Data Santri — saldo awal per akun kas khusus + nominal pembagian uang saku */
function kas_khusus_kolom(): array {
    return [
        ['key' => 'saldo_awal_us',  'nama' => 'Saldo Awal Uang Saku',        'singkat' => 'Saldo Awal US',  'grup' => 'kas'],
        ['key' => 'saldo_awal_tab', 'nama' => 'Saldo Awal Tabungan',         'singkat' => 'Saldo Awal Tab', 'grup' => 'kas'],
        ['key' => 'saldo_awal_lain','nama' => 'Saldo Awal Tagihan Lain',     'singkat' => 'Saldo Awal Lain','grup' => 'kas'],
        ['key' => 'nominal_us',     'nama' => 'Nominal Pembagian Uang Saku', 'singkat' => 'Nominal Bagi',   'grup' => 'kas'],
    ];
}

/** Kunci kolom saldo awal utk sebuah akun kas khusus ('Uang Saku' → saldo_awal_us, …) */
function kas_khusus_saldo_awal_key(string $akun): string {
    $map = [
        'Uang Saku'         => 'saldo_awal_us',
        'Tabungan'          => 'saldo_awal_tab',
        'Tagihan Lain-lain' => 'saldo_awal_lain',
    ];
    return $map[$akun] ?? '';
}

/** Daftar jenis tagihan untuk jurnal = kolom bawaan + kolom custom bernilai angka */
function jenis_tagihan_list(array $db): array {
    $list = tagihan_kolom();
    foreach (($db['kolom_custom'] ?? []) as $c) {
        $list[] = ['key' => $c['key'], 'nama' => $c['nama'], 'grup' => 'custom', 'singkat' => $c['nama']];
    }
    return $list;
}

/** Nama jenis tagihan dari kolom Data Santri — kolom bulanan tanpa nama bulan (spp_11 → "SPP") */
function kolom_nama(string $key, array $db = []): string {
    if (preg_match('/^(spp|infaq|laundry)_\d{2}$/', $key, $m)) {
        return ['spp' => 'SPP', 'infaq' => 'Infaq Wajib', 'laundry' => 'Laundry Wajib'][$m[1]];
    }
    foreach (tagihan_kolom() as $k) { if ($k['key'] === $key) { return $k['nama']; } }
    foreach (($db['kolom_custom'] ?? []) as $c) { if ((string)$c['key'] === $key) { return (string)$c['nama']; } }
    return $key;
}

/** Kunci pemetaan kolom → jenis_tagihan; kolom bulanan dikelompokkan (spp_11 → spp) */
function kolom_map_key(string $key): string {
    if (preg_match('/^(spp|infaq|laundry)_\d{2}$/', $key, $m)) { return $m[1]; }
    return $key;
}

/** Jenis tagihan untuk sebuah kolom Data Santri — pakai yang sudah cocok, bila belum ada buat baru */
function jenis_untuk_kolom(array &$db, string $key): string {
    $mapKey = kolom_map_key($key);
    $nama   = kolom_nama($key, $db);
    foreach ($db['jenis_tagihan'] as $j) {
        if ((string)($j['key'] ?? '') === $mapKey) { return (string)$j['id']; }
    }
    foreach ($db['jenis_tagihan'] as $j) {
        if (strtolower((string)($j['nama'] ?? '')) === strtolower($nama)) { return (string)$j['id']; }
    }
    $id = uid($db, 'jenis_tagihan');
    $db['jenis_tagihan'][] = ['id' => $id, 'nama' => $nama, 'nominal' => 0.0, 'aktif' => true, 'key' => $mapKey];
    return $id;
}

/** Jenis tagihan berdasarkan nama — pakai yang sudah cocok, bila belum ada buat baru */
function jenis_tagihan_untuk_nama(array &$db, string $nama, string $key = ''): string {
    foreach ($db['jenis_tagihan'] as $j) {
        if (strtolower((string)($j['nama'] ?? '')) === strtolower($nama)) { return (string)$j['id']; }
    }
    $id = uid($db, 'jenis_tagihan');
    $db['jenis_tagihan'][] = [
        'id'      => $id,
        'nama'    => $nama,
        'nominal' => 0.0,
        'aktif'   => true,
        'key'     => $key !== '' ? $key : strtolower(str_replace(' ', '_', $nama)),
    ];
    return $id;
}

/** Id jenis_tagihan yang cocok dengan daftar kolom Data Santri — tanpa membuat jenis baru */
function jenis_ids_untuk_kolom(array $db, array $kolom): array {
    $ids = [];
    foreach ($kolom as $key) {
        $key    = (string)$key;
        $mapKey = kolom_map_key($key);
        $nama   = strtolower(kolom_nama($key, $db));
        foreach ($db['jenis_tagihan'] as $j) {
            if ((string)($j['key'] ?? '') === $mapKey || strtolower((string)($j['nama'] ?? '')) === $nama) {
                $ids[(string)$j['id']] = true;
            }
        }
    }
    return array_keys($ids);
}

/** Akun pemasukan BAWAAN — pilihan pada jurnal kas masuk */
function akun_pemasukan_bawaan(): array {
    return [
        'Administrasi', 'SPP', 'Infaq Wajib', 'Laundry Wajib', 'Wakaf', 'Tunggakan SPP',
        'Daftar Ulang', 'Infaq & Shodaqoh', 'Tunggakan Infaq Wajib', 'Tunggakan Daftar Ulang',
        'SPP TPA', 'Ifthor', 'CashBack', 'Dana UPJ', 'Dana BOS', 'Dana Lazis',
        'Akhirussanah', 'Pengembangan pendidikan', 'Hutang', 'Zakat Mal', 'Pendaftaran',
        'Peralatan Santri Baru', 'Kalender', 'Selisih Kas', 'Tunggakan Laundry Wajib',
        'Study Tour', 'Bimbel', 'Zakat Fitrah', 'Rihlah', 'Wakaf Masjid', 'Qurban', 'Orang Tua Asuh',
        'Uang Saku', 'Tabungan', 'Tagihan Lain-lain',
    ];
}

/** Akun pengeluaran BAWAAN — pilihan pada jurnal kas keluar */
function akun_pengeluaran_bawaan(): array {
    return [
        'Biaya Insentif Guru dan Karyawan', 'Biaya Listrik', 'Biaya Angsuran Hutang',
        'Biaya Konsumsi Santri', 'Biaya Konsumsi Tamu', 'Biaya Konsumsi Guru',
        'Biaya Transport', 'Biaya Perlengkapan', 'Biaya Dana Sosial', 'Biaya Peralatan',
        'Biaya Bahan Bangunan', 'Biaya Bensin', 'Biaya Iuran', 'Biaya Service',
        'Dana dibantukan/Hibahkan', 'Biaya Konsumsi Buka Puasa', 'Biaya Pembelian Buku',
        'Penyesuaian', 'Biaya Pajak', 'Biaya Administrasi', 'Biaya P3K', 'Biaya Tukang',
        'Biaya Penunjang Pembelajaran', 'Biaya Sewa', 'Biaya Iklan', 'Biaya Jasa',
        'Biaya Renovasi', 'Biaya FotoCopy', 'Biaya Air', 'Biaya Kain/Seragam',
        'Biaya Hadiah', 'Biaya Kegiatan Santri', 'Biaya Cetak', 'Biaya Pulsa/Data',
        'Biaya Lain-lain', 'Setor ke Pondok', 'Konsumsi Rapat', 'Biaya Kebersihan',
        'Penarikan Uang Saku', 'Penarikan Tabungan', 'Tagihan Lain-lain',
        'Tarik Tunai Kas Khusus', 'Tarik Tunai Kas Admin',
    ];
}

/** Akun sistem — terkait kolom saldo awal kas khusus santri & preset: tidak boleh diubah/dihapus */
function akun_sistem(): array {
    return ['Uang Saku', 'Tabungan', 'Tagihan Lain-lain',
            'Penarikan Uang Saku', 'Penarikan Tabungan'];
}

/** Nama bawaan yang menjadi sasaran pemetaan tagihan iuran → tidak boleh dihapus
    (pembayaran tagihan akan kehilangan akunnya bila dihapus) */
function akun_terikat_tagihan(): array {
    return [
        'SPP', 'Infaq Wajib', 'Laundry Wajib', 'Administrasi', 'Wakaf', 'Daftar Ulang',
        'Tunggakan SPP', 'Tunggakan Infaq Wajib', 'Tunggakan Laundry Wajib', 'Tunggakan Daftar Ulang',
        'Akhirussanah', 'Study Tour', 'Bimbel', 'Rihlah', 'Pendaftaran', 'Zakat Mal', 'Ifthor',
        'Tagihan Lain-lain',
    ];
}

/** Peta nama bawaan → nama kini (hasil rename) — dipakai frontend utk pemetaan tagihan */
function akun_peta(array $db): array {
    $p = [];
    foreach (($db['akun'] ?? []) as $a) {
        $asli = trim((string)($a['asli'] ?? ''));
        if ($asli !== '' && (bool)($a['aktif'] ?? true)) { $p[$asli] = (string)$a['nama']; }
    }
    return $p;
}

/** Cari rekaman akun berdasarkan nama asli bawaan (null bila tak ada) */
function akun_cari_asli(array $db, string $asli): ?array {
    foreach (($db['akun'] ?? []) as $a) {
        if ((string)($a['asli'] ?? '') !== '' && (string)$a['asli'] === $asli) { return $a; }
    }
    return null;
}

/** Nama akun kini utk satu nama bawaan (rename) — $db kosong → nama bawaan apa adanya */
function akun_resolve(array $db, string $namaBawaan): string {
    if ($namaBawaan === '' || empty($db)) { return $namaBawaan; }
    $r = akun_cari_asli($db, $namaBawaan);
    if ($r && (bool)($r['aktif'] ?? true) && trim((string)($r['nama'] ?? '')) !== '') { return (string)$r['nama']; }
    return $namaBawaan;
}

/** Akun pemasukan — bawaan (terapkan rename, buang yang dihapus) + akun baru dari Pengaturan */
function akun_pemasukan_list(array $db = []): array {
    $out = [];
    foreach (akun_pemasukan_bawaan() as $a) {
        $r = !empty($db) ? akun_cari_asli($db, $a) : null;
        if ($r && !($r['aktif'] ?? true)) { continue; }          // bawaan dihapus
        $out[] = ($r && trim((string)($r['nama'] ?? '')) !== '') ? (string)$r['nama'] : $a;
    }
    foreach (($db['akun'] ?? []) as $r) {
        if ((string)($r['asli'] ?? '') !== '') { continue; }      // rekaman bawaan (sudah di atas)
        if (!($r['aktif'] ?? true)) { continue; }
        $n = trim((string)($r['nama'] ?? ''));
        if ($n !== '') { $out[] = $n; }
    }
    return $out;
}

/** Akun pengeluaran — bawaan (terapkan rename, buang yang dihapus) + akun baru dari Pengaturan */
function akun_pengeluaran_list(array $db = []): array {
    $out = [];
    foreach (akun_pengeluaran_bawaan() as $a) {
        $r = !empty($db) ? akun_cari_asli($db, $a) : null;
        if ($r && !($r['aktif'] ?? true)) { continue; }
        $out[] = ($r && trim((string)($r['nama'] ?? '')) !== '') ? (string)$r['nama'] : $a;
    }
    foreach (($db['akun'] ?? []) as $r) {
        if ((string)($r['asli'] ?? '') !== '') { continue; }      // rekaman bawaan (sudah di atas)
        if (!($r['aktif'] ?? true)) { continue; }
        $n = trim((string)($r['nama'] ?? ''));
        if ($n !== '') { $out[] = $n; }
    }
    return $out;
}

/** Saldo awal manual sebuah akun dari rekaman db['akun'].saldo_awal — 0 bila belum diatur.
 *  Dipakai p=saldo-akun agar menambah saldo_akhir laporan; nilai ikut pindah saat rename (rekaman.nama). */
function akun_saldo_awal(array $db, string $nama): float {
    if ($nama === '') { return 0.0; }
    foreach (($db['akun'] ?? []) as $a) {
        if (!($a['aktif'] ?? true)) { continue; }
        if (strcasecmp((string)($a['nama'] ?? ''), $nama) === 0) { return (float)($a['saldo_awal'] ?? 0); }
    }
    return 0.0;
}


/** Saran akun pemasukan dari key tagihan (mis. spp_11 → SPP) */
function akun_dari_tagihan(string $key, array $db = []): string {
    if ($key === '') { return ''; }
    if (preg_match('/^(spp|infaq|laundry)_\d{2}$/', $key, $m)) {
        return akun_resolve($db, ['spp' => 'SPP', 'infaq' => 'Infaq Wajib', 'laundry' => 'Laundry Wajib'][$m[1]]);
    }
    $map = [
        'administrasi_awal' => 'Administrasi', 'wakaf' => 'Wakaf', 'daftar_ulang' => 'Daftar Ulang',
        'tunggakan_spp' => 'Tunggakan SPP', 'tunggakan_infaq' => 'Tunggakan Infaq Wajib',
        'tunggakan_laundry' => 'Tunggakan Laundry Wajib', 'tunggakan_daftar_ulang' => 'Tunggakan Daftar Ulang',
        'akhirusanah' => 'Akhirussanah', 'study_tour' => 'Study Tour', 'bimbel' => 'Bimbel', 'rihlah' => 'Rihlah',
        'tagihan_lain' => 'Tagihan Lain-lain',
    ];
    if (isset($map[$key])) { return akun_resolve($db, $map[$key]); }
    $nama = $key;
    foreach (($db['kolom_custom'] ?? []) as $c) {
        if ($c['key'] === $key) { $nama = (string)$c['nama']; break; }
    }
    $kini = akun_pemasukan_list($db);
    foreach ($kini as $a) {
        if (strtolower($a) === strtolower($nama)) { return $a; }
    }
    return '';
}

/** Saran akun pemasukan dari nama jenis iuran (mis. "Uang Sekolah" → SPP) */
function akun_dari_jenis_iuran(string $nama, array $db = []): string {
    $n = strtolower(trim($nama));
    if ($n === '') { return ''; }
    foreach (akun_pemasukan_list($db) as $a) {
        if (strtolower($a) === $n) { return $a; }
    }
    $map = [
        'sekolah' => 'SPP', 'spp' => 'SPP',
        'infaq' => 'Infaq Wajib', 'infak' => 'Infaq Wajib',
        'laundry' => 'Laundry Wajib', 'bimbel' => 'Bimbel',
        'wakaf' => 'Wakaf', 'waqaf' => 'Wakaf',
        'study tour' => 'Study Tour', 'rihlah' => 'Rihlah',
        'akhirusanah' => 'Akhirussanah', 'akhirussanah' => 'Akhirussanah',
        'daftar ulang' => 'Daftar Ulang', 'pendaftaran' => 'Pendaftaran',
        'administrasi' => 'Administrasi', 'zakat' => 'Zakat Mal',
        'tunggakan' => 'Tunggakan SPP', 'makan' => 'Ifthor',
        'tagihan lain' => 'Tagihan Lain-lain',
    ];
    foreach ($map as $k => $akun) {
        if (strpos($n, $k) !== false) { return akun_resolve($db, $akun); }
    }
    return '';
}

/** Lengkapi record santri: field wajib + tagihan default + kolom custom */
function santri_bersih(array $s, array $db = []): array {
    $out = [
        'id'     => (string)($s['id'] ?? ''),
        'no'     => (int)($s['no'] ?? 0),
        'nis'    => (string)($s['nis'] ?? ''),
        'nama'   => (string)($s['nama'] ?? ''),
        'kelas'  => (string)($s['kelas'] ?? '-'),
        'no_wa'  => (string)($s['no_wa'] ?? ($s['telepon'] ?? '')),
        'status' => (string)($s['status'] ?? 'aktif'),
        'asrama' => (string)($s['asrama'] ?? '-'),
        'custom' => is_array($s['custom'] ?? null) ? $s['custom'] : [],
        'dibuat' => (string)($s['dibuat'] ?? ''),
    ];
    foreach (tagihan_kolom() as $k) {
        $out[$k['key']] = (float)($s[$k['key']] ?? 0);
    }
    foreach (kas_khusus_kolom() as $k) {
        $out[$k['key']] = (float)($s[$k['key']] ?? 0);
    }
    if (!empty($db)) {
        foreach (($db['kolom_custom'] ?? []) as $c) {
            if (!isset($out['custom'][$c['key']])) { $out['custom'][$c['key']] = 0; }
        }
    }
    return $out;
}

/** Total seluruh tagihan seorang santri (kolom bawaan + custom angka) */
function santri_total_tagihan(array $s, array $db): float {
    $total = 0.0;
    foreach (tagihan_kolom() as $k) { $total += (float)($s[$k['key']] ?? 0); }
    foreach (($db['kolom_custom'] ?? []) as $c) {
        $total += (float)($s['custom'][$c['key']] ?? 0);
    }
    return $total;
}

/** Nilai satu jenis tagihan milik santri */
function santri_nilai_tagihan(array $s, string $jenisKey, array $db): float {
    foreach (tagihan_kolom() as $k) {
        if ($k['key'] === $jenisKey) { return (float)($s[$jenisKey] ?? 0); }
    }
    return (float)($s['custom'][$jenisKey] ?? 0);
}

/** Nomor BKM: BKM/TAHUN/0001 (tahun = tahun aktif) — $terbitkan=true menaikkan counter */
function bkm_nomor(array &$db, bool $terbitkan = false): string {
    $y   = db_tahun();
    $key = 'bkm_' . $y;
    $n   = (int)($db['counters'][$key] ?? 0) + 1;
    if ($terbitkan) { $db['counters'][$key] = $n; }
    return 'BKM/' . $y . '/' . str_pad((string)$n, 4, '0', STR_PAD_LEFT);
}

/** Seri BKK dari sumber dana kas khusus: 'Uang Saku'→US, 'Tabungan'→TAB,
    'Tagihan Lain-lain'→TL, selain itu → seri biasa (string kosong) */
function bkk_seri(string $sumber): string {
    $map = ['Uang Saku' => 'US', 'Tabungan' => 'TAB', 'Tagihan Lain-lain' => 'TL'];
    return $map[trim($sumber)] ?? '';
}

/** Nomor BKK (bukti pengeluaran kas): BKK/TAHUN/0001 — kas khusus bernomor terpisah
    per akun: BKK/US/2026/0001, BKK/TAB/2026/0001, BKK/TL/2026/0001 ($terbitkan=true menaikkan counter) */
function bkk_nomor(array &$db, bool $terbitkan = false, string $sumber = ''): string {
    $y    = db_tahun();
    $seri = bkk_seri($sumber);
    $key  = 'bkk_' . ($seri !== '' ? strtolower($seri) . '_' : '') . $y;
    $n    = (int)($db['counters'][$key] ?? 0) + 1;
    if ($terbitkan) { $db['counters'][$key] = $n; }
    return 'BKK/' . ($seri !== '' ? $seri . '/' : '') . $y . '/' . str_pad((string)$n, 4, '0', STR_PAD_LEFT);
}

/** Seri sebuah nomor BKK: 'US' | 'TAB' | 'TL' | '' (seri biasa) — '' bila bukan nomor BKK */
function bkk_seri_dari_nomor(string $no): string {
    if (preg_match('/^BKK\/(US|TAB|TL)\/\d{4}\/\d+$/', trim($no), $m)) { return $m[1]; }
    if (preg_match('/^BKK\/\d{4}\/\d+$/', trim($no))) { return ''; }
    return '';
}

/** Sinkronkan counter dgn nomor BKM/BKK eksplisit hasil ketikan user —
    mencegah nomor berikutnya bentrok/berulang dengan nomor yang sudah dipakai */
function nomor_sinkron(array &$db, string $no): void {
    if (!preg_match('/^(BKM|BKK(?:\/US|\/TAB|\/TL)?)\/(\d{4})\/(\d+)$/', trim($no), $m)) { return; }
    $key = strtolower(str_replace('/', '_', $m[1])) . '_' . $m[2];
    $n   = (int)$m[3];
    if ($n > (int)($db['counters'][$key] ?? 0)) { $db['counters'][$key] = $n; }
}

/** Nomor Surat Tagihan: B-3/PP-ASHSH/01/XII/2026 (tahun & bulan = tahun/periode aktif) — $terbitkan=true menaikkan counter */
function surat_tagihan_nomor(array &$db, bool $terbitkan = false): string {
    $y   = db_tahun();
    $key = 'surat_tagihan_' . $y;
    $n   = (int)($db['counters'][$key] ?? 0) + 1;
    if ($terbitkan) { $db['counters'][$key] = $n; }
    $bulan = (int)substr(db_tanggal_sekarang($db), 5, 2);
    if ($bulan < 1) { $bulan = (int)date('n'); }
    $rom = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'][$bulan - 1];
    return 'B-3/PP-ASHSH/' . str_pad((string)$n, 2, '0', STR_PAD_LEFT) . '/' . $rom . '/' . $y;
}

/** Sinkronkan counter surat tagihan dari nomor hasil ketikan user (…/NN/ROMAN/YYYY) */
function surat_tagihan_sinkron(array &$db, string $no): void {
    if (!preg_match('/\/(\d{1,4})\/[IVX]+\/(\d{4})$/', trim($no), $m)) { return; }
    $key = 'surat_tagihan_' . $m[2];
    $n   = (int)$m[1];
    if ($n > (int)($db['counters'][$key] ?? 0)) { $db['counters'][$key] = $n; }
}

/** Label tagihan: "SPP September" — nama jenis + nama bulan utk periode bulanan */
function tagihan_label($jn, string $periode): string {
    $namaJenis = $jn ? (string)$jn['nama'] : 'Tagihan';
    $label = $namaJenis;
    $keyJenis = $jn ? (string)($jn['key'] ?? '') : '';
    $bulanKunci  = ['spp', 'infaq', 'laundry'];
    $namaBulanan = ['SPP', 'Infaq Wajib', 'Laundry Wajib'];
    $iBulan = array_search($keyJenis, $bulanKunci, true);
    if ($iBulan === false) { $iBulan = array_search($namaJenis, $namaBulanan, true); }
    if ($iBulan !== false && preg_match('/^\d{4}-(\d{2})$/', $periode, $m)) {
        $label .= ' ' . bulan_nama()[(int)$m[1] - 1];
    }
    return $label;
}

/** Kategori pemasukan untuk jurnal — dibuat bila belum ada */
function kategori_jurnal(array &$db): array {
    foreach ($db['kategori'] as $k) {
        if ($k['nama'] === 'Jurnal Pemasukan' && $k['jenis'] === 'masuk') { return $k; }
    }
    $k = ['id' => uid($db, 'kategori'), 'nama' => 'Jurnal Pemasukan', 'jenis' => 'masuk', 'warna' => '#0ea5e9'];
    $db['kategori'][] = $k;
    return $k;
}

/** Kategori pengeluaran untuk jurnal keluar — dibuat bila belum ada */
function kategori_jurnal_keluar(array &$db): array {
    foreach ($db['kategori'] as $k) {
        if ($k['nama'] === 'Jurnal Pengeluaran' && $k['jenis'] === 'keluar') { return $k; }
    }
    $k = ['id' => uid($db, 'kategori'), 'nama' => 'Jurnal Pengeluaran', 'jenis' => 'keluar', 'warna' => '#f43f5e'];
    $db['kategori'][] = $k;
    return $k;
}

/** Daftar kode bank yang dipakai aplikasi. */
function daftar_bank(): array { return ['BRI', 'BSI', 'BPD']; }

/**
 * Saldo awal tiap bank (pengaturan.saldo_awal_bank) — hanya untuk tahun pertama
 * (tahun > 2026 memakai saldo akhir tahun sebelumnya, lihat saldo_bank_cash).
 */
function saldo_awal_bank(array $db): array {
    $raw = (array)($db['pengaturan']['saldo_awal_bank'] ?? []);
    $out = [];
    foreach (daftar_bank() as $k) { $out[$k] = (float)($raw[$k] ?? 0); }
    return $out;
}

/** Total seluruh saldo awal bank — menambah Saldo Kas (hitung_saldo). */
function saldo_awal_bank_total(array $db): float {
    $tot = 0.0;
    foreach (saldo_awal_bank($db) as $v) { $tot += $v; }
    return $tot;
}

/** Total saldo awal manual akun pemasukan (Kelola Akun → kolom Saldo Awal). */
function saldo_awal_akun_pemasukan(array $db): float {
    $v = 0.0;
    foreach (($db['akun'] ?? []) as $a) {
        if ((string)($a['jenis'] ?? '') !== 'masuk') { continue; }
        if (!($a['aktif'] ?? true)) { continue; }
        $v += (float)($a['saldo_awal'] ?? 0);
    }
    return $v;
}

/**
 * Saldo awal efektif kas (tanpa bank): tahun pertama = kas tunai + saldo awal akun
 * pemasukan; tahun carry-over = saldo akhir tahun sebelumnya − saldo awal bank −
 * saldo awal kas khusus. Saldo awal kas khusus santri (uang saku / tabungan /
 * tagihan lain) TIDAK ikut — uang santri bukan kas fisik.
 * Baris "Saldo awal kas tunai" di kartu Saldo CASH memakai `pengaturan.saldo_awal`
 * langsung; fungsi ini (dengan saldo awal akun) dipakai untuk tahun carry-over.
 */
function saldo_awal_cash(array $db): float {
    if (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun'])) {
        /* tahun > 2026: saldo awal kas = saldo akhir tahun sebelumnya − saldo awal bank
                          − saldo awal kas khusus (uang santri) */
        return (float)($db['saldo_awal_tahun']['kas'] ?? 0) - saldo_awal_bank_carry($db) - saldo_awal_kas_khusus_total($db);
    }
    return (float)($db['pengaturan']['saldo_awal'] ?? 0) + saldo_awal_akun_pemasukan($db);
}

/** Total saldo awal bank pada tahun carry-over (0 untuk tahun pertama). */
function saldo_awal_bank_carry(array $db): float {
    $tot = 0.0;
    foreach (((array)($db['saldo_awal_tahun']['bank'] ?? [])) as $v) { $tot += (float)$v; }
    return $tot;
}

/**
 * Saldo awal tiap bank yang BERLAKU sekarang — memakai pengaturan.saldo_awal_bank
 * pada tahun pertama, atau saldo akhir bank tahun sebelumnya (carry-over) utk tahun > 2026.
 * Dipakai kartu bank & modal Saldo Awal (tampilan / pra-isi).
 */
function saldo_awal_bank_efektif(array $db): array {
    $out = array_fill_keys(daftar_bank(), 0.0);
    $carry = $db['saldo_awal_tahun']['bank'] ?? null;
    if (is_array($carry)) {
        foreach (array_keys($out) as $k) { $out[$k] = (float)($carry[$k] ?? 0); }
        return $out;
    }
    return saldo_awal_bank($db);
}

function hitung_saldo(array $db): array {
    if (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun'])) {
        /* tahun > 2026: saldo awal = saldo akhir tahun sebelumnya (carry-over) */
        $awal = (float)($db['saldo_awal_tahun']['kas'] ?? 0);
    } else {
        $awal  = (float)($db['pengaturan']['saldo_awal'] ?? 0);
        /* saldo awal manual per akun pemasukan (Kelola Akun → kolom Saldo Awal) ikut menambah kas */
        $awal += saldo_awal_akun_pemasukan($db);
        /* saldo awal kas khusus per santri (uang saku / tabungan / tagihan lain) */
        foreach (kas_khusus_akun_list() as $k) { $awal += saldo_awal_kas_khusus($db, $k); }
        /* saldo awal tiap bank (Saldo Akun Pemasukan → kartu Saldo Bank & Cash → Saldo Awal) */
        $awal += saldo_awal_bank_total($db);
    }
    $masuk = 0.0;
    $keluar = 0.0;
    foreach ($db['transaksi'] as $t) {
        if (($t['jenis'] ?? '') === 'masuk') { $masuk += (float)$t['jumlah']; }
        else { $keluar += (float)$t['jumlah']; }
    }
    return [
        'saldo_awal'   => $awal,
        'total_masuk'  => $masuk,
        'total_keluar' => $keluar,
        'saldo'        => $awal + $masuk - $keluar,
    ];
}

/**
 * Saldo per kanal untuk kartu "Saldo Bank & Cash" (menu Saldo Akun Pemasukan).
 * Bank (BRI/BSI/BPD) = saldo awal bank (pengaturan.saldo_awal_bank) + mutasi jurnal
 *                      sesuai jenis_transaksi (masuk − keluar) − seluruh tarik tunai
 *                      dari bank tersebut.
 * Saldo Kas (total)  = hitung_saldo − saldo awal akun pemasukan (Kelola Akun):
 *                      memuat saldo awal kas tunai + saldo awal kas khusus
 *                      + saldo awal bank + seluruh mutasi transaksi.
 *                      Saldo awal akun pemasukan BUKAN kas fisik — hanya tercatat di
 *                      Kelola Akun & Laporan Saldo Keuangan — jadi tidak ikut di sini.
 * Cash (Saldo CASH)  = total − total saldo seluruh bank − SALDO AWAL kas khusus.
 *                      Saldo awal kas khusus (kolom Data Santri / carry-over) bukan
 *                      kas fisik → tidak ikut Saldo CASH. MUTASI kas khusus justru
 *                      ikut: semua kas khusus (setoran & pengeluaran) dicatat lewat
 *                      Cas, jadi masuk menambah & keluar mengurangi Saldo CASH.
 *                      Akibatnya Saldo CASH = saldo awal kas tunai + seluruh mutasi
 *                      kanal Cas + seluruh tarik tunai, dan saldo riil 3 akun kas
 *                      khusus tetap dikirim terpisah sebagai `kas_khusus`.
 * Tarik tunai tidak ditransaksikan ke kas — hanya memindahkan bank → cash,
 * jadi total kas tidak berubah.
 */
function saldo_bank_cash(array $db): array {
    $kanal = array_fill_keys(daftar_bank(), 0.0);
    /* tahun > 2026: saldo awal tiap bank = saldo akhir bank pada tahun sebelumnya */
    $carry = $db['saldo_awal_tahun']['bank'] ?? null;
    if (is_array($carry)) {
        foreach (array_keys($kanal) as $k) { $kanal[$k] = (float)($carry[$k] ?? 0); }
    } else {
        foreach (saldo_awal_bank($db) as $k => $v) { $kanal[$k] = $v; }
    }
    foreach ($db['jurnal'] as $x) {
        $jt = (string)($x['jenis_transaksi'] ?? '');
        if (!isset($kanal[$jt])) { continue; }   // Cas & lainnya → cash
        $n = (float)($x['nominal'] ?? 0);
        $kanal[$jt] += (($x['arah'] ?? 'masuk') === 'keluar') ? -$n : $n;
    }
    foreach (($db['tarik_tunai'] ?? []) as $t) {
        $b = (string)($t['bank'] ?? '');
        if (isset($kanal[$b])) { $kanal[$b] -= (float)($t['nominal'] ?? 0); }
    }
    $total = (float)hitung_saldo($db)['saldo'];
    /* tahun pertama: buang saldo awal akun pemasukan (bukan kas fisik);
       tahun carry-over sudah tidak memuatnya di hitung_saldo */
    if (!isset($db['saldo_awal_tahun']) || !is_array($db['saldo_awal_tahun'])) {
        $total -= saldo_awal_akun_pemasukan($db);
    }
    $bank   = $kanal['BRI'] + $kanal['BSI'] + $kanal['BPD'];
    /* saldo awal kas khusus saja — mutasi kas khusus lewat Cas harus tetap terbaca
       sebagai kas fisik (setoran menambah, pengeluaran mengurangi Saldo CASH) */
    $kkAwal = saldo_awal_kas_khusus_total($db);
    $kk     = saldo_kas_khusus_total($db);
    return [
        'BRI'   => $kanal['BRI'],
        'BSI'   => $kanal['BSI'],
        'BPD'   => $kanal['BPD'],
        'Cas'   => $total - $bank - $kkAwal,
        'kas_khusus' => $kk,
        'kas_khusus_awal' => $kkAwal,
        'total' => $total,
    ];
}

/** Total saldo riil 3 akun kas khusus (uang saku + tabungan + tagihan lain) — hanya
 *  angka tampilan: saldo awal kolom Data Santri + seluruh mutasi jurnal. Sebagian
 *  mutasinya sudah ikut terbaca di Saldo CASH (lewat Cas) & sebagian di bank. */
function saldo_kas_khusus_total(array $db): float {
    $t = 0.0;
    foreach (kas_khusus_akun_list() as $akun) {
        $t += saldo_awal_kas_khusus($db, $akun);
        foreach (($db['jurnal'] ?? []) as $x) {
            $arah  = (($x['arah'] ?? 'masuk') === 'keluar') ? 'keluar' : 'masuk';
            $cocok = ($arah === 'masuk' && (string)($x['akun'] ?? '') === $akun)
                  || ($arah === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akun);
            if (!$cocok) { continue; }
            $t += $arah === 'masuk' ? (float)($x['nominal'] ?? 0) : -(float)($x['nominal'] ?? 0);
        }
    }
    return $t;
}

/** Total saldo awal 3 akun kas khusus — bukan kas fisik, jadi dikurangi dari total
 *  saat membentuk Saldo CASH (mutasi kas khusus tetap ikut karena lewat Cas). */
function saldo_awal_kas_khusus_total(array $db): float {
    $t = 0.0;
    foreach (kas_khusus_akun_list() as $akun) { $t += saldo_awal_kas_khusus($db, $akun); }
    return $t;
}

/* =========================================================
 * SALDO AWAL PER TAHUN (carry-over dinamis)
 *   2026 (tahun pertama) → null : pakai saldo manual (pengaturan.saldo_awal
 *                                 + kolom Saldo Awal Data Santri/Kelola Akun
 *                                 + pengaturan.saldo_awal_bank)
 *   2027 dst              → dihitung ulang dari SALDO AKHIR tahun sebelumnya,
 *                                 setiap saat (bukan snapshot sekali tulis).
 *   Dipakai: hitung_saldo (kas), saldo_bank_cash (bank), p=saldo-akun (akun),
 *            saldo_kas_khusus_* (uang saku/tabungan/tagihan lain per santri).
 * ========================================================= */
function db_saldo_akhir_akun(array $db): array {
    $out = [];
    foreach (akun_pemasukan_list($db) as $nama) { $out[$nama] = 0.0; }
    foreach ($db['jurnal'] as $x) {
        $arah = (($x['arah'] ?? 'masuk') === 'keluar') ? 'keluar' : 'masuk';
        if ($arah === 'masuk') {
            $n = trim((string)($x['akun'] ?? ''));
            if ($n === '') { $n = akun_dari_tagihan((string)($x['tagihan_jenis'] ?? ''), $db); }
            $sign = 1;
        } else {
            $n = trim((string)($x['sumber_dana'] ?? ''));
            $sign = -1;
        }
        if ($n === '') { continue; }
        if (!isset($out[$n])) { $out[$n] = 0.0; }
        $out[$n] += $sign * (float)($x['nominal'] ?? 0);
    }
    /* tahun > 2026: dasar = saldo akhir tiap akun tahun sebelumnya (carry-over sudah
       memuat saldo awal manual + saldo awal kas khusus — jangan ditambah lagi) */
    $carry = (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun'])) ? $db['saldo_awal_tahun'] : null;
    foreach (array_keys($out) as $nama) {
        if ($carry !== null) { $out[$nama] += (float)(($carry['akun'][$nama] ?? 0.0)); }
        else                 { $out[$nama] += akun_saldo_awal($db, $nama) + saldo_awal_kas_khusus($db, $nama); }
    }
    return $out;
}

function db_kas_khusus_saldo_akhir(array $db): array {
    $out = [];
    foreach (kas_khusus_akun_list() as $akun) {
        $kunci = kas_khusus_saldo_awal_key($akun);
        if ($kunci === '') { continue; }
        foreach (saldo_kas_khusus_semua($db, $akun) as $sid => $nilai) {
            $out[$sid][$kunci] = (float)$nilai;
        }
    }
    return $out;
}

/**
 * Saldo awal tahun $tahun (null untuk tahun pertama = pakai saldo manual).
 * Rekursif ke tahun sebelumnya sampai TAHUN_PERTAMA; di-cache per proses.
 */
function db_saldo_awal_tahun(int $tahun): ?array {
    if ($tahun <= TAHUN_PERTAMA) { return null; }
    $c = &db_cache_saldo();
    if (isset($c[$tahun])) { return $c[$tahun]; }
    $prev = db_baca($tahun - 1);
    $bk   = saldo_bank_cash($prev);
    return $c[$tahun] = [
        'kas'        => (float)hitung_saldo($prev)['saldo'],
        'bank'       => ['BRI' => (float)$bk['BRI'], 'BSI' => (float)$bk['BSI'], 'BPD' => (float)$bk['BPD']],
        'akun'       => db_saldo_akhir_akun($prev),
        'kas_khusus' => db_kas_khusus_saldo_akhir($prev),
    ];
}

/** Periode bulan acuan tahun aktif: tahun berjalan → bulan ini; tahun lain → bulan terakhir yang punya data */
/** Periode acuan — tahun $tahun bila diberikan (tampilan pilihan tahun wali),
    else tahun aktif. Untuk tahun berjalan memakai bulan sekarang; tahun lampau →
    periode terakhir yang punya data di tahun itu. */
function db_periode_sekarang(array $db, ?int $tahun = null): string {
    $t = $tahun ?? db_tahun();
    if ($t === (int)date('Y')) { return date('Y-m'); }
    $max = '';
    foreach (['transaksi' => 'tanggal', 'jurnal' => 'tanggal', 'tagihan' => 'periode'] as $kunci => $kolom) {
        foreach (($db[$kunci] ?? []) as $x) {
            $v = (string)($x[$kolom] ?? '');
            if (!preg_match('/^(\d{4}-\d{2})/', $v, $m)) { continue; }
            if ((int)substr($v, 0, 4) !== $t) { continue; }
            if ($m[1] > $max) { $max = $m[1]; }
        }
    }
    /* tahun kosong (belum ada data) → bulan pertama tahun itu */
    if ($max === '') { $max = $t . '-01'; }
    return $max;
}

/** Tanggal acuan tahun aktif (dipakai default form & chip tanggal) */
function db_tanggal_sekarang(array $db): string {
    $p = db_periode_sekarang($db);
    if ($p === date('Y-m') && db_tahun() === (int)date('Y')) { return date('Y-m-d'); }
    $hari  = (int)date('j');
    $akhir = (int)date('t', (int)strtotime($p . '-01'));
    if ($hari > $akhir) { $hari = $akhir; }
    return $p . '-' . str_pad((string)$hari, 2, '0', STR_PAD_LEFT);
}

/* =========================================================
 * SALDO KAS KHUSUS (uang saku / tabungan / tagihan lain)
 * dipindahkan dari api.php agar db.php (hitung_saldo, carry-over)
 * tidak bergantung pada api.php.
 * ========================================================= */
function lower(string $s): string {
    return strtolower($s);
}

/** Sumber dana kas khusus yang pesannya diantre ke wali */
function kas_khusus_akun_list(): array {
    return ['Uang Saku', 'Tabungan', 'Tagihan Lain-lain'];
}

/** Saldo berjalan kas khusus SEBUAH santri (saldo awal + seluruh riwayat jurnal) */
function saldo_kas_khusus_santri(array $db, string $akun, string $santriId, string $nama): float {
    $key = $santriId !== '' ? 's:' . $santriId : (trim($nama) !== '' ? 'n:' . lower(trim($nama)) : '__tanpa');
    $saldo = 0.0;
    foreach ($db['jurnal'] as $x) {
        $arah  = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
        $cocok = ($arah === 'masuk' && (string)($x['akun'] ?? '') === $akun)
              || ($arah === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akun);
        if (!$cocok) { continue; }
        $xs = trim((string)($x['santri_id'] ?? ''));
        $xn = trim((string)($x['nama'] ?? ''));
        $rowKey = $xs !== '' ? 's:' . $xs : ($xn !== '' ? 'n:' . lower($xn) : '__tanpa');
        if ($rowKey !== $key) { continue; }
        $saldo += $arah === 'masuk' ? (float)$x['nominal'] : -(float)$x['nominal'];
    }
    return $saldo + saldo_awal_kas_khusus_santri($db, $akun, $santriId, $nama);
}

/** Total saldo awal utk santri tsb — carry-over tahun (bila ada) atau kolom Data Santri */
function saldo_awal_kas_khusus_santri(array $db, string $akun, string $santriId, string $nama): float {
    $kunci = kas_khusus_saldo_awal_key($akun);
    if ($kunci === '') { return 0.0; }
    if (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun'])) {
        return (float)(($db['saldo_awal_tahun']['kas_khusus'][$santriId][$kunci]) ?? 0.0);
    }
    $raw = $santriId !== '' ? find_by_id($db['santri'], $santriId) : null;
    if (!$raw && trim($nama) !== '') {
        foreach ($db['santri'] as $sX) {
            if (lower(trim((string)($sX['nama'] ?? ''))) === lower(trim($nama))) { $raw = $sX; break; }
        }
    }
    return $raw ? (float)($raw[$kunci] ?? 0) : 0.0;
}

/** Total seluruh saldo awal sebuah akun kas khusus (semua santri / satu santri bila $santriId diisi) */
function saldo_awal_kas_khusus(array $db, string $akun, string $santriId = ''): float {
    $kunci = kas_khusus_saldo_awal_key($akun);
    if ($kunci === '') { return 0.0; }
    if (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun'])) {
        $t = 0.0;
        foreach (($db['saldo_awal_tahun']['kas_khusus'] ?? []) as $sid => $vals) {
            if ($santriId !== '' && (string)$sid !== $santriId) { continue; }
            $t += (float)($vals[$kunci] ?? 0);
        }
        return $t;
    }
    $t = 0.0;
    foreach ($db['santri'] as $s) {
        if ($santriId !== '' && (string)($s['id'] ?? '') !== $santriId) { continue; }
        $t += (float)($s[$kunci] ?? 0);
    }
    return $t;
}

/** Saldo kas khusus tiap santri — saldo awal (carry bila ada) + mutasi jurnal tahun berjalan */
function saldo_kas_khusus_semua(array $db, string $akun): array {
    $jml = [];
    foreach ($db['jurnal'] as $x) {
        $arah  = ($x['arah'] ?? 'masuk') === 'keluar' ? 'keluar' : 'masuk';
        $cocok = ($arah === 'masuk' && (string)($x['akun'] ?? '') === $akun)
              || ($arah === 'keluar' && (string)($x['sumber_dana'] ?? '') === $akun);
        if (!$cocok) { continue; }
        $xs = trim((string)($x['santri_id'] ?? ''));
        $xn = trim((string)($x['nama'] ?? ''));
        $rowKey = $xs !== '' ? 's:' . $xs : ($xn !== '' ? 'n:' . lower($xn) : '__tanpa');
        $jml[$rowKey] = ($jml[$rowKey] ?? 0) + ($arah === 'masuk' ? (float)$x['nominal'] : -(float)$x['nominal']);
    }
    $kunci = kas_khusus_saldo_awal_key($akun);
    $carry = (isset($db['saldo_awal_tahun']) && is_array($db['saldo_awal_tahun']))
           ? ($db['saldo_awal_tahun']['kas_khusus'] ?? []) : null;
    $out = [];
    $ids = [];
    $byId = [];
    foreach ($db['santri'] as $s) {
        $id = (string)($s['id'] ?? '');
        if ($id !== '') { $ids[$id] = true; $byId[$id] = $s; }
    }
    /* santri yang sudah tidak ada di Data Santri tapi saldonya terbawa tetap ikut */
    foreach (array_keys($carry ?? []) as $id) { $ids[(string)$id] = true; }
    foreach (array_keys($ids) as $id) {
        $base = $carry !== null
              ? (float)($carry[$id][$kunci] ?? 0.0)
              : (float)(($byId[$id][$kunci] ?? 0.0));
        $out[$id] = $base + (float)($jml['s:' . $id] ?? 0);
    }
    return $out;
}

function tagihan_sisa(array $db, array $tagihan): float {
    $bayar = 0.0;
    foreach ($db['pembayaran'] as $p) {
        if (($p['tagihan_id'] ?? '') === $tagihan['id']) { $bayar += (float)$p['jumlah']; }
    }
    return max(0, (float)$tagihan['nominal'] - $bayar);
}

function tagihan_status(array $db, array $tagihan): string {
    $nominal = (float)$tagihan['nominal'];
    $dibayar = $nominal - tagihan_sisa($db, $tagihan);
    if ($dibayar <= 0) { return 'belum'; }
    if ($dibayar >= $nominal) { return 'lunas'; }
    return 'sebagian';
}

/** Jadwal angsur sebuah tagihan dari record kepulangan: [{tanggal, nominal}] urut tanggal.
 *  Entri format lama (string tanggal tanpa nominal) tidak dipakai perhitungan bulanan. */
function kepulangan_angsur_plan(array $db, string $tagihanId): array {
    if ($tagihanId === '') { return []; }
    foreach (($db['kepulangan'] ?? []) as $rec) {
        if (!is_array($rec['angsur'] ?? null)) { continue; }
        $list = $rec['angsur'][$tagihanId] ?? null;
        if (!is_array($list)) { continue; }
        $plan = [];
        foreach ($list as $e) {
            if (!is_array($e)) { continue; }                 // entri lama (string) — tanpa nominal
            $tgl = trim((string)($e['tanggal'] ?? ''));
            $nom = (float)($e['nominal'] ?? 0);
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $tgl) && $nom > 0) {
                $plan[] = ['tanggal' => $tgl, 'nominal' => $nom];
            }
        }
        if ($plan) {
            usort($plan, function ($a, $b) { return strcmp($a['tanggal'], $b['tanggal']); });
            return $plan;
        }
    }
    return [];
}

/** Sisa tagihan untuk DITAMPILKAN — bila tagihan punya jadwal angsur, tampilkan
 *  nominal angsuran BULAN BERJALAN (bukan total sisa). Aturan:
 *  - tanpa jadwal / nominal cicilan tidak lengkap → sisa riil (perilaku lama)
 *  - jadwal ada → (total angsuran s/d akhir bulan berjalan − total bayar),
 *    dibatasi [0, sisa]; bila hasilnya ≤ 0 (sudah bayar di muka / jadwal masih
 *    masa depan) → sisa riil */
function tagihan_tampil_sisa(array $db, array $tagihan): float {
    $sisa = tagihan_sisa($db, $tagihan);
    if ($sisa <= 0) { return 0.0; }
    $plan = kepulangan_angsur_plan($db, (string)($tagihan['id'] ?? ''));
    if (!$plan) { return $sisa; }
    $bulan = substr(date('Y-m-d'), 0, 7);
    $jatuh = 0.0;
    foreach ($plan as $a) {
        if (substr($a['tanggal'], 0, 7) <= $bulan) { $jatuh += $a['nominal']; }
    }
    $bayar  = (float)$tagihan['nominal'] - $sisa;
    $tampil = $jatuh - $bayar;
    return $tampil > 0.01 ? min($tampil, $sisa) : $sisa;
}

function kategori_map(array $db): array {
    $m = [];
    foreach ($db['kategori'] as $k) { $m[$k['id']] = $k; }
    return $m;
}

function find_by_id(array $list, string $id) {
    foreach ($list as $x) { if (($x['id'] ?? '') === $id) { return $x; } }
    return null;
}

function ringkas_tagihan(array $db, array $t): array {
    $s = find_by_id($db['santri'], $t['santri_id']);
    $j = find_by_id($db['jenis_tagihan'], $t['jenis_id']);
    $riwayat = [];
    $totalBayar = 0.0;
    foreach ($db['pembayaran'] as $p) {
        if (($p['tagihan_id'] ?? '') === $t['id']) {
            $riwayat[]  = $p;
            $totalBayar += (float)$p['jumlah'];
        }
    }
    usort($riwayat, function ($a, $b) { return strcmp($b['tanggal'] ?? '', $a['tanggal'] ?? ''); });
    $sisa = tagihan_sisa($db, $t);
    return array_merge($t, [
        'nama_santri' => $s ? $s['nama'] : '(dihapus)',
        'nis'         => $s ? $s['nis'] : '-',
        'kelas'       => $s ? $s['kelas'] : '-',
        'jenis'       => $j ? $j['nama'] : '-',
        'total_bayar' => $totalBayar,
        'sisa'        => $sisa,
        'tampil_sisa' => tagihan_tampil_sisa($db, $t),
        'status'      => tagihan_status($db, $t),
        'riwayat'     => $riwayat,
    ]);
}

/* ---------------------------------------------------------------
 * Data demo — 30 santri, kas & iuran 3 bulan terakhir
 * --------------------------------------------------------------- */
function seed_demo(): array {
    $db = db_default();
    /* ikut TAHUN AKTIF — data demo selalu masuk ke tahun yang sedang dibuka */
    $y  = db_tahun();
    $bln = (int)substr(db_periode_sekarang($db), 5, 2);   // 1-12 bulan acuan
    $m  = min(11, max(2, $bln - 1));                     // 0-11, dijaga agar 3 periode tetap dalam tahun $y

    $katDefs = [
        ['Sumbangan', 'masuk', '#16a34a'],
        ['Bazar / Kegiatan', 'masuk', '#0ea5e9'],
        ['Iuran Santri', 'masuk', '#22c55e'],
        ['Zakat / Infaq', 'masuk', '#84cc16'],
        ['Makan Santri', 'keluar', '#ef4444'],
        ['Gaji Pengajar', 'keluar', '#f97316'],
        ['Operasional', 'keluar', '#eab308'],
        ['Sarana & Prasarana', 'keluar', '#a855f7'],
        ['Kegiatan Santri', 'keluar', '#ec4899'],
    ];
    foreach ($katDefs as $kd) {
        $db['kategori'][] = ['id' => uid($db, 'kategori'), 'nama' => $kd[0], 'jenis' => $kd[1], 'warna' => $kd[2]];
    }
    $katIuranId = $db['kategori'][2]['id'];

    $asrama = ['Asrama Al-Fatih', 'Asrama Al-Hikmah', 'Asrama An-Nur', 'Asrama Ar-Rahman'];
    $kelas  = ['TMI 1', 'TMI 2', 'TMI 3', 'TMI 4', 'MTs 1', 'MTs 2', 'MA 1', 'MA 2'];
    $nama = [
        'Ahmad Fauzi', 'Muhammad Rizki', 'Abdul Rahman', 'Yusuf Maulana', 'Hafidz Alfarizi',
        'Zainal Abidin', 'Umar Said', 'Hamzah Ridwan', 'Bilal Hakim', 'Farhan Nugroha',
        'Ikhwan Setiawan', 'Rasyid Pratama', 'Galih Ramadhan', 'Ilham Maulana', 'Ridwan Kamil',
        'Deni Hermawan', 'Fajar Nurcahyo', 'Andi Saputra', 'Bagus Wicaksono', 'Chandra Kirana',
        'Dzikri Ramadhan', 'Eko Prasetyo', 'Faisal Hakim', 'Ghali Izuddin', 'Hasan Basri',
        'Irfan Hakim', 'Jamal Mirdad', 'Lukman Hakim', 'Mansur Shiddiq', 'Naufal Rasyid',
    ];
    foreach ($nama as $i => $n) {
        $s = [
            'id'      => uid($db, 'santri'),
            'no'      => $i + 1,
            'nis'     => '25' . str_pad((string)($i + 1), 4, '0', STR_PAD_LEFT),
            'nama'    => $n,
            'kelas'   => $kelas[$i % count($kelas)],
            'no_wa'   => '08' . substr((string)(1200000000 + $i * 137), 0, 10),
            'telepon' => '08' . substr((string)(1200000000 + $i * 137), 0, 10),
            'asrama'  => $asrama[$i % count($asrama)],
            'status'  => $i < 26 ? 'aktif' : 'cuti',
            'custom'  => [],
            'dibuat'  => date('c', mktime(0, 0, 0, $m + 1, 1, $y)),
        ];
        // tagihan bulanan contoh: 3 bulan terakhir (termasuk bulan acuan)
        $bulanIni = $m + 1;
        for ($b = max(1, $bulanIni - 2); $b <= $bulanIni; $b++) {
            $suf = str_pad((string)$b, 2, '0', STR_PAD_LEFT);
            $s['spp_' . $suf]     = 650000;
            $s['infaq_' . $suf]   = 150000;
            $s['laundry_' . $suf] = 50000;
        }
        $s['administrasi_awal'] = 250000;
        $s['daftar_ulang']      = 300000;
        if ($i % 5 === 0) { $s['tunggakan_spp'] = 650000; }
        if ($i % 7 === 0) { $s['wakaf'] = 100000; $s['study_tour'] = 200000; }
        if ($i % 4 === 0) { $s['bimbel'] = 350000; $s['rihlah'] = 150000; $s['akhirusanah'] = 500000; }
        $db['santri'][] = $s;
    }

    $db['jenis_tagihan'] = [
        ['id' => uid($db, 'jenis_tagihan'), 'nama' => 'Uang Makan', 'nominal' => 400000, 'aktif' => true],
        ['id' => uid($db, 'jenis_tagihan'), 'nama' => 'Uang Sekolah', 'nominal' => 250000, 'aktif' => true],
        ['id' => uid($db, 'jenis_tagihan'), 'nama' => 'Uang Kegiatan', 'nominal' => 100000, 'aktif' => true],
        ['id' => uid($db, 'jenis_tagihan'), 'nama' => 'Uang Asrama', 'nominal' => 150000, 'aktif' => true],
    ];

    // 3 periode terakhir
    $periodes = [];
    for ($i = 2; $i >= 0; $i--) {
        $periodes[] = date('Y-m', mktime(0, 0, 0, $m - $i + 1, 1, $y));
    }
    $aktif = array_values(array_filter($db['santri'], function ($s) { return $s['status'] === 'aktif'; }));
    foreach ($periodes as $p) {
        foreach ($aktif as $s) {
            foreach ($db['jenis_tagihan'] as $jt) {
                $db['tagihan'][] = [
                    'id'        => uid($db, 'tagihan'),
                    'santri_id' => $s['id'],
                    'periode'   => $p,
                    'jenis_id'  => $jt['id'],
                    'nominal'   => $jt['nominal'],
                    'dibuat'    => date('c'),
                ];
            }
        }
    }

    // periode paling lama: lunas; periode tengah: setengah dibayar
    foreach ($db['tagihan'] as $t) {
        if ($t['periode'] === $periodes[0]) {
            $s = find_by_id($db['santri'], $t['santri_id']);
            $db['pembayaran'][] = [
                'id' => uid($db, 'pembayaran'), 'tagihan_id' => $t['id'],
                'tanggal' => $periodes[0] . '-05', 'jumlah' => $t['nominal'],
                'metode' => 'Tunai', 'petugas' => 'Bendahara', 'keterangan' => 'Lunas',
            ];
            $db['transaksi'][] = [
                'id' => uid($db, 'transaksi'), 'tanggal' => $periodes[0] . '-05', 'jenis' => 'masuk',
                'kategori_id' => $katIuranId, 'jumlah' => $t['nominal'],
                'keterangan' => 'Iuran ' . $periodes[0] . ' - ' . ($s ? $s['nama'] : ''),
                'ref' => $t['id'], 'dibuat' => date('c'),
            ];
        } elseif ($t['periode'] === $periodes[1]) {
            $s   = find_by_id($db['santri'], $t['santri_id']);
            $jml = (int)(round($t['nominal'] / 2 / 5000) * 5000);
            $db['pembayaran'][] = [
                'id' => uid($db, 'pembayaran'), 'tagihan_id' => $t['id'],
                'tanggal' => $periodes[1] . '-10', 'jumlah' => $jml,
                'metode' => 'Transfer', 'petugas' => 'Bendahara', 'keterangan' => 'Angsuran',
            ];
            $db['transaksi'][] = [
                'id' => uid($db, 'transaksi'), 'tanggal' => $periodes[1] . '-10', 'jenis' => 'masuk',
                'kategori_id' => $katIuranId, 'jumlah' => $jml,
                'keterangan' => 'Iuran ' . $periodes[1] . ' - ' . ($s ? $s['nama'] : ''),
                'ref' => $t['id'], 'dibuat' => date('c'),
            ];
        }
    }

    // transaksi operasional manual
    $manual = [
        [0, 3, 'keluar', 'Makan Santri', 12500000, 'Belanja beras & lauk mingguan'],
        [0, 6, 'keluar', 'Gaji Pengajar', 18000000, 'Gaji bulanan 12 guru'],
        [0, 9, 'keluar', 'Operasional', 1250000, 'Listrik & air'],
        [0, 12, 'masuk', 'Sumbangan', 15000000, 'Donatur H. Sofyan'],
        [0, 15, 'keluar', 'Sarana & Prasarana', 3500000, 'Renovasi kamar mandi'],
        [0, 20, 'masuk', 'Sumbangan', 45000000, 'Waqaf Keluarga H. Abdurrahman'],
        [1, 2, 'keluar', 'Makan Santri', 11800000, 'Belanja beras & lauk mingguan'],
        [1, 5, 'keluar', 'Gaji Pengajar', 18000000, 'Gaji bulanan 12 guru'],
        [1, 8, 'masuk', 'Zakat / Infaq', 12500000, 'Infaq jamaah Jumat & donatur kecil'],
        [1, 14, 'keluar', 'Kegiatan Santri', 2200000, 'Lomba keagamaan'],
        [1, 20, 'masuk', 'Bazar / Kegiatan', 8600000, 'Bazar Ramadhan pesantren'],
        [2, 2, 'keluar', 'Makan Santri', 13200000, 'Belanja beras & lauk mingguan'],
        [2, 5, 'keluar', 'Gaji Pengajar', 18000000, 'Gaji bulanan 12 guru'],
        [2, 11, 'keluar', 'Operasional', 980000, 'Perlengkapan dapur'],
        [2, 18, 'masuk', 'Sumbangan', 30000000, 'Donatur Yayasan Al-Ihsan'],
        [2, 22, 'keluar', 'Sarana & Prasarana', 6400000, 'Perbaikan atap aula'],
    ];
    foreach ($manual as $mn) {
        $ds  = date('Y-m-d', mktime(0, 0, 0, $m - $mn[0] + 1, $mn[1], $y));
        $kid = null;
        foreach ($db['kategori'] as $k) { if ($k['nama'] === $mn[3]) { $kid = $k['id']; break; } }
        $db['transaksi'][] = [
            'id' => uid($db, 'transaksi'), 'tanggal' => $ds, 'jenis' => $mn[2],
            'kategori_id' => $kid, 'jumlah' => $mn[4], 'keterangan' => $mn[5], 'dibuat' => date('c'),
        ];
    }
    // jurnal pemasukan contoh
    $katJurnal  = kategori_jurnal($db);
    $jenisList  = jenis_tagihan_list($db);
    $metodeSeed = ['Cas', 'BRI', 'BSI', 'BPD'];
    $bulanTag   = str_pad((string)max(1, $m + 1), 2, '0', STR_PAD_LEFT);
    for ($ji = 0; $ji < 8; $ji++) {
        $s   = $db['santri'][$ji];
        $key = ['spp_' . $bulanTag, 'infaq_' . $bulanTag, 'daftar_ulang', 'bimbel'][$ji % 4];
        $nilai = santri_nilai_tagihan($s, $key, $db);
        if ($nilai <= 0) { $nilai = 50000; }
        $label = $key;
        foreach ($jenisList as $jl) { if ($jl['key'] === $key) { $label = $jl['nama']; break; } }
        $no = bkm_nomor($db, true);
        $tg = date('Y-m-d', mktime(0, 0, 0, $m + 1, min(25, $ji * 3 + 2), $y));
        $j  = [
            'id'             => uid($db, 'jurnal'),
            'tanggal'        => $tg,
            'no_bkm'         => $no,
            'arah'           => 'masuk',
            'santri_id'      => $s['id'],
            'nama'           => $s['nama'],
            'kelas'          => $s['kelas'],
            'jenis_transaksi'=> $metodeSeed[$ji % 4],
            'tagihan_jenis'  => $key,
            'akun'           => akun_dari_tagihan($key, $db),
            'nominal'        => $nilai,
            'keterangan'     => '',
            'dibuat'         => date('c'),
        ];
        $db['jurnal'][] = $j;
        $db['transaksi'][] = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tg,
            'jenis'       => 'masuk',
            'kategori_id' => $katJurnal['id'],
            'jumlah'      => $nilai,
            'keterangan'  => $no . ' • ' . $s['nama'] . ' • ' . $label,
            'ref'         => $j['id'],
            'ref_tipe'    => 'jurnal',
            'dibuat'      => date('c'),
        ];
    }

    // jurnal kas keluar contoh
    $katJurnalKeluar = kategori_jurnal_keluar($db);
    $keluarSeed = [
        [3, 'Biaya Listrik', 'Dana BOS', 'Cas', 950000, 'Listrik aula & asrama'],
        [8, 'Biaya Konsumsi Santri', 'Dana Lazis', 'BRI', 2500000, 'Konsumsi mingguan dapur'],
        [14, 'Biaya Kebersihan', 'Dana BOS', 'Cas', 350000, 'Perlengkapan kebersihan'],
    ];
    foreach ($keluarSeed as $ks) {
        $no  = bkk_nomor($db, true);
        $tg  = date('Y-m-d', mktime(0, 0, 0, $m + 1, $ks[0], $y));
        $j   = [
            'id'             => uid($db, 'jurnal'),
            'tanggal'        => $tg,
            'no_bkk'         => $no,
            'arah'           => 'keluar',
            'santri_id'      => '',
            'nama'           => '',
            'kelas'          => '-',
            'jenis_transaksi'=> $ks[3],
            'tagihan_jenis'  => '',
            'akun'           => $ks[1],
            'sumber_dana'    => $ks[2],
            'nominal'        => $ks[4],
            'keterangan'     => $ks[5],
            'dibuat'         => date('c'),
        ];
        $db['jurnal'][] = $j;
        $db['transaksi'][] = [
            'id'          => uid($db, 'transaksi'),
            'tanggal'     => $tg,
            'jenis'       => 'keluar',
            'kategori_id' => $katJurnalKeluar['id'],
            'jumlah'      => $ks[4],
            'keterangan'  => $no . ' • ' . $ks[1] . ' ← ' . $ks[2] . ' • ' . $ks[5],
            'ref'         => $j['id'],
            'ref_tipe'    => 'jurnal',
            'dibuat'      => date('c'),
        ];
    }

    usort($db['transaksi'], function ($a, $b) { return strcmp($b['tanggal'], $a['tanggal']); });
    return $db;
}
