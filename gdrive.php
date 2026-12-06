<?php
/**
 * Google Drive (Service Account) — arsip gambar kwitansi & bukti jurnal.
 *
 * Kenapa: foto bukti transfer / foto nota / tanda tangan penerima / PNG kwitansi
 * menumpuk di hosting dan cepat memakan kuota. Modul ini menyalinnya ke folder
 * Google Drive milik pesantren, lalu file lokal dipangkas otomatis setelah
 * N hari (gdrive_cache_hari) — Drive jadi arsip utama, lokal jadi cache.
 *
 * Alur:
 *   simpan  → gd_simpan_lokal()  mengunggah langsung (bila aktif); gagal → antre
 *   baca    → gd_unduh()         mengambil lagi dari Drive bila file lokal hilang
 *   hapus   → gd_hapus_arsip()   ikut dihapus di Drive (tak ada hantu)
 *   rutin   → gd_jalan()         unggah antrean + pangkas cache (dipanggil otomatis)
 *
 * Kredensial: file JSON service account disimpan di data/gdrive-sa.json
 * (diunggah lewat halaman Pengaturan → Google Drive), folder tujuan diisi ID-nya.
 * Base URL API bisa dialihkan lewat pengaturan gdrive_base (dipakai uji).
 */

const GD_DATA       = __DIR__ . '/data';
const GD_SCOPE      = 'https://www.googleapis.com/auth/drive';
const GD_API_GOOGLE = 'https://www.googleapis.com';
const GD_TOK_GOOGLE = 'https://oauth2.googleapis.com/token';

/* =========================================================
 * PENGIATAN & PENYIAPAN
 * ========================================================= */

function gd_setelan(array $db): array {
    $p = (isset($db['pengaturan']) && is_array($db['pengaturan'])) ? $db['pengaturan'] : [];
    $base = rtrim(trim((string)($p['gdrive_base'] ?? '')), '/');
    if ($base === '') { $api = GD_API_GOOGLE; $tok = GD_TOK_GOOGLE; }
    else              { $api = $base;         $tok = $base . '/token'; }
    return [
        'aktif'      => (string)($p['gdrive_aktif'] ?? '') === '1',
        'folder'     => trim((string)($p['gdrive_folder'] ?? '')),
        'cache_hari' => max(0, (int)($p['gdrive_cache_hari'] ?? 90)),
        'api'        => $api,
        'token_url'  => $tok,
    ];
}

/** siap dipakai = ada folder + ada kunci service account */
function gd_siap(array $c): bool {
    return $c['folder'] !== '' && is_file(GD_DATA . '/gdrive-sa.json');
}

function gd_sa(): ?array {
    $f = GD_DATA . '/gdrive-sa.json';
    if (!is_file($f)) { return null; }
    $j = json_decode((string)@file_get_contents($f), true);
    if (!is_array($j) || empty($j['client_email']) || empty($j['private_key'])) { return null; }
    return $j;
}

/** path absolut dari relatif (hanya di dalam folder aplikasi) */
function gd_abs(string $rel): string {
    $rel = str_replace('\\', '/', $rel);
    $rel = ltrim($rel, '/');
    return __DIR__ . '/' . $rel;
}

/** hanya jenis berkas arsip yang boleh disentuh modul ini */
function gd_wajar_arsip(string $rel): bool {
    $rel = str_replace('\\', '/', $rel);
    if (preg_match('#^assets/img/(bukti_transfer|bukti_nota|ttd_penerima)_[A-Za-z0-9._-]+$#', $rel)) { return true; }
    if (preg_match('#^data/(kwitansi|surat|gaji)/[A-Za-z0-9._-]+$#', $rel)) { return true; }
    return false;
}

function gd_mime(string $rel): string {
    $e = strtolower(pathinfo($rel, PATHINFO_EXTENSION));
    $m = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif',
          'webp' => 'image/webp', 'bmp' => 'image/bmp', 'avif' => 'image/avif'];
    return $m[$e] ?? 'application/octet-stream';
}

/* =========================================================
 * HTTP + TOKEN SERVICE ACCOUNT (JWT → access token)
 * ========================================================= */

function gd_http(string $url, string $method = 'GET', array $headers = [], ?string $body = null, int $timeout = 15): array {
    $ch = curl_init();
    curl_setopt_array($ch, [
        CURLOPT_URL            => $url,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CUSTOMREQUEST  => $method,
        CURLOPT_TIMEOUT        => $timeout,
        CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_HTTPHEADER     => $headers,
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    if ($body !== null) { curl_setopt($ch, CURLOPT_POSTFIELDS, $body); }
    $res  = curl_exec($ch);
    $err  = curl_error($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if ($res === false) { return ['code' => 0, 'body' => '', 'err' => ($err !== '' ? $err : 'gagal koneksi')]; }
    return ['code' => $code, 'body' => (string)$res, 'err' => ''];
}

function gd_jwt(array $sa, array $c): string {
    $b64 = function (string $d): string { return rtrim(strtr(base64_encode($d), '+/', '-_'), '='); };
    $now = time();
    $head  = $b64(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claim = $b64(json_encode([
        'iss'   => (string)$sa['client_email'],
        'scope' => GD_SCOPE,
        'aud'   => $c['token_url'],
        'iat'   => $now,
        'exp'   => $now + 3600,
    ]));
    $unsigned = $head . '.' . $claim;
    $sig = '';
    if (openssl_sign($unsigned, $sig, (string)$sa['private_key'], 'sha256WithRSAEncryption') !== true) { return ''; }
    return $unsigned . '.' . $b64($sig);
}

/** access token (di-cache di data/gdrive-token.json ±50 menit) */
function gd_token(array $c): array {
    $f = GD_DATA . '/gdrive-token.json';
    if (is_file($f)) {
        $j = json_decode((string)@file_get_contents($f), true);
        if (is_array($j) && (string)($j['token'] ?? '') !== '' && (int)($j['exp'] ?? 0) > time() + 60) {
            return ['token' => (string)$j['token'], 'err' => ''];
        }
    }
    $sa = gd_sa();
    if ($sa === null) { return ['token' => '', 'err' => 'Kunci service account (JSON) belum diunggah']; }
    $jwt = gd_jwt($sa, $c);
    if ($jwt === '') { return ['token' => '', 'err' => 'Kunci private pada JSON tidak valid (gagal menandatangani)']; }
    $h = gd_http($c['token_url'], 'POST', ['Content-Type: application/x-www-form-urlencoded'],
        http_build_query(['grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $jwt]), 20);
    $j = json_decode($h['body'], true);
    $tok = is_array($j) ? (string)($j['access_token'] ?? '') : '';
    if ($tok === '') {
        $pesan = is_array($j) ? trim((string)($j['error_description'] ?? '')) : '';
        if ($pesan === '' && is_array($j)) { $pesan = trim((string)($j['error']['message'] ?? '')); }
        if ($pesan === '') { $pesan = $h['err'] !== '' ? $h['err'] : ('HTTP ' . $h['code']); }
        return ['token' => '', 'err' => 'Gagal mendapatkan token Drive: ' . $pesan];
    }
    $exp = time() + max(60, (int)($j['expires_in'] ?? 3600) - 300);
    @file_put_contents($f, json_encode(['token' => $tok, 'exp' => $exp]), LOCK_EX);
    return ['token' => $tok, 'err' => ''];
}

/* =========================================================
 * INDEKS (relatif → id file Drive)
 * ========================================================= */

function gd_index_baca(): array {
    $f = GD_DATA . '/gdrive-index.json';
    if (!is_file($f)) { return []; }
    $j = json_decode((string)@file_get_contents($f), true);
    return is_array($j) ? $j : [];
}

function gd_index_tulis(array $idx): void {
    @file_put_contents(GD_DATA . '/gdrive-index.json',
        json_encode($idx, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
}

function gd_index_set(string $rel, array $v): void {
    $idx = gd_index_baca();
    $idx[$rel] = $v;
    gd_index_tulis($idx);
}

function gd_index_hapus(string $rel): void {
    $idx = gd_index_baca();
    unset($idx[$rel]);
    gd_index_tulis($idx);
}

/* =========================================================
 * UNGGAH / UNDUH / HAPUS
 * ========================================================= */

/**
 * Unggah satu file lokal ke folder Drive; hasilnya dicatat di indeks.
 * $paksa = true → perbarui isi bila sudah terindeks (file lokal ditimpa —
 * kwitansi digenerate ulang, bukti diganti — tanpa paksa Drive jadi basi).
 */
function gd_unggah(string $rel, array $c, bool $paksa = false): array {
    if ($rel === '' || !gd_wajar_arsip($rel)) { return ['ok' => false, 'err' => 'Bukan berkas arsip']; }
    $abs = gd_abs($rel);
    if (!is_file($abs)) { return ['ok' => false, 'err' => 'File lokal tidak ada']; }
    $idx = gd_index_baca();
    $idLama = (string)($idx[$rel]['id'] ?? '');
    $sudahOk = !empty($idx[$rel]['ok']) && $idLama !== '';
    $t = gd_token($c);
    if ($t['err'] !== '') { return ['ok' => false, 'err' => $t['err']]; }

    /* sudah ada & tidak dipaksa → lewati (jangan buang kuota unggah ulang) */
    if ($sudahOk && !$paksa) {
        return ['ok' => true, 'id' => $idLama, 'err' => '', 'sudah' => true];
    }

    $isi = (string)file_get_contents($abs);

    /* sudah ada & dipaksa → timpa isi file Drive (PATCH uploadType=media) */
    if ($sudahOk) {
        $r = gd_http($c['api'] . '/upload/drive/v3/files/' . rawurlencode($idLama) . '?uploadType=media',
            'PATCH', ['Authorization: Bearer ' . $t['token'], 'Content-Type: ' . gd_mime($rel)],
            $isi, 30);
        $j = json_decode($r['body'], true);
        if ($r['code'] < 200 || $r['code'] >= 300) {
            $pesan = is_array($j) ? trim((string)($j['error']['message'] ?? '')) : '';
            if ($pesan === '') { $pesan = $r['err'] !== '' ? $r['err'] : ('HTTP ' . $r['code']); }
            /* indeks lama dipertahankan (Drive masih punya salinan lama) → antre ulang */
            gd_index_set($rel, ['id' => $idLama, 'ok' => false, 'ts' => time(), 'err' => $pesan]);
            return ['ok' => false, 'err' => $pesan];
        }
        gd_index_set($rel, ['id' => $idLama, 'ok' => true, 'ts' => time()]);
        return ['ok' => true, 'id' => $idLama, 'err' => '', 'diperbarui' => true];
    }

    $meta = json_encode(['name' => basename($rel), 'parents' => [$c['folder']]],
        JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $bnd = 'gd' . bin2hex(random_bytes(12));
    $body = "--$bnd\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n"
          . "--$bnd\r\nContent-Type: " . gd_mime($rel) . "\r\n\r\n$isi\r\n--$bnd--\r\n";

    $r = gd_http($c['api'] . '/upload/drive/v3/files?uploadType=multipart&fields=id', 'POST',
        ['Authorization: Bearer ' . $t['token'], 'Content-Type: multipart/related; boundary=' . $bnd],
        $body, 30);
    $j = json_decode($r['body'], true);
    $id = is_array($j) ? (string)($j['id'] ?? '') : '';
    if ($id === '') {
        $pesan = is_array($j) ? trim((string)($j['error']['message'] ?? '')) : '';
        if ($pesan === '') { $pesan = $r['err'] !== '' ? $r['err'] : ('HTTP ' . $r['code']); }
        gd_index_set($rel, ['id' => '', 'ok' => false, 'ts' => time(), 'err' => $pesan]);
        return ['ok' => false, 'err' => $pesan];
    }
    gd_index_set($rel, ['id' => $id, 'ok' => true, 'ts' => time()]);
    return ['ok' => true, 'id' => $id, 'err' => ''];
}

/** cari id file di folder Drive berdasarkan nama — dipakai bila indeks hilang */
function gd_cari_id(string $rel, array $c): string {
    $idx = gd_index_baca();
    if (!empty($idx[$rel]['ok']) && (string)($idx[$rel]['id'] ?? '') !== '') { return (string)$idx[$rel]['id']; }
    $t = gd_token($c);
    if ($t['err'] !== '') { return ''; }
    $q = "name='" . str_replace("'", "\\'", basename($rel)) . "' and '"
       . str_replace("'", "\\'", $c['folder']) . "' in parents and trashed=false";
    $url = $c['api'] . '/drive/v3/files?pageSize=10&fields=files(id,name)&q=' . rawurlencode($q);
    $r = gd_http($url, 'GET', ['Authorization: Bearer ' . $t['token']], null, 20);
    $j = json_decode($r['body'], true);
    $list = (is_array($j) && isset($j['files']) && is_array($j['files'])) ? $j['files'] : [];
    foreach ($list as $f) {
        if ((string)($f['name'] ?? '') !== basename($rel)) { continue; }
        $id = (string)($f['id'] ?? '');
        if ($id !== '') { gd_index_set($rel, ['id' => $id, 'ok' => true, 'ts' => time()]); return $id; }
    }
    return '';
}

/** ambil dari Drive ke file lokal — true bila file lokal siap dipakai */
function gd_unduh(string $rel, array $c): bool {
    if ($rel === '' || !gd_siap($c)) { return false; }
    $abs = gd_abs($rel);
    if (is_file($abs)) { return true; }
    $id = gd_cari_id($rel, $c);
    if ($id === '') { return false; }
    $t = gd_token($c);
    if ($t['err'] !== '') { return false; }
    $url = $c['api'] . '/drive/v3/files/' . rawurlencode($id) . '?alt=media';
    $r = gd_http($url, 'GET', ['Authorization: Bearer ' . $t['token']], null, 40);
    if ($r['code'] !== 200 || $r['body'] === '') {
        /* id di indeks mungkin sudah tidak ada (file dihapus manual dari Drive) —
           buang indeks lalu cari ulang berdasarkan nama sebelum menyerah */
        gd_index_hapus($rel);
        $id2 = gd_cari_id($rel, $c);
        if ($id2 === '' || $id2 === $id) { return false; }
        $t = gd_token($c);
        if ($t['err'] !== '') { return false; }
        $r = gd_http($c['api'] . '/drive/v3/files/' . rawurlencode($id2) . '?alt=media', 'GET',
            ['Authorization: Bearer ' . $t['token']], null, 40);
        if ($r['code'] !== 200 || $r['body'] === '') { return false; }
    }
    $dir = dirname($abs);
    if (!is_dir($dir)) { @mkdir($dir, 0755, true); }
    $tmp = $abs . '.' . uniqid('', true) . '.tmp';
    if (@file_put_contents($tmp, $r['body']) === false) { return false; }
    if (!@rename($tmp, $abs)) { @unlink($tmp); return false; }
    return true;
}

/** hapus arsip di Drive (dipakai saat foto/nota dihapus dari jurnal) */
function gd_hapus_arsip(string $rel, array $c): void {
    if ($rel === '' || !gd_siap($c)) { return; }
    $id = gd_cari_id($rel, $c);
    if ($id !== '') {
        $t = gd_token($c);
        if ($t['token'] !== '') {
            gd_http($c['api'] . '/drive/v3/files/' . rawurlencode($id), 'DELETE',
                ['Authorization: Bearer ' . $t['token']], null, 15);
        }
    }
    gd_index_hapus($rel);
}

/* =========================================================
 * PANGGILAN DARI api.php
 * ========================================================= */

/** simpan gambar → ikut diunggah ke Drive (hanya bila arsip aktif) */
function gd_simpan_lokal(string $rel, array $db): void {
    if ($rel === '' || !gd_wajar_arsip($rel)) { return; }
    $c = gd_setelan($db);
    if (!$c['aktif'] || !gd_siap($c)) { return; }
    /* bila gagal (jaringan/lambat) indeks bertanda pending → gd_jalan() mencoba lagi.
       $paksa → file lokal yang ditimpa (kwitansi/bukti diganti) ikut menimpa isi Drive. */
    @gd_unggah($rel, $c, true);
}

/** daftar seluruh berkas arsip yang ada di lokal */
function gd_daftar_arsip(): array {
    $out = [];
    foreach (['data/kwitansi', 'data/surat', 'data/gaji'] as $d) {
        $abs = __DIR__ . '/' . $d;
        if (!is_dir($abs)) { continue; }
        foreach ((array)@scandir($abs) as $n) {
            if ($n === '.' || $n === '..' || !is_file($abs . '/' . $n)) { continue; }
            $rel = $d . '/' . $n;
            if (gd_wajar_arsip($rel)) { $out[] = $rel; }
        }
    }
    $img = __DIR__ . '/assets/img';
    if (is_dir($img)) {
        foreach ((array)@scandir($img) as $n) {
            if ($n === '.' || $n === '..' || !is_file($img . '/' . $n)) { continue; }
            $rel = 'assets/img/' . $n;
            if (gd_wajar_arsip($rel)) { $out[] = $rel; }
        }
    }
    return $out;
}

/**
 * Rutin berkala (dipanggil otomatis dari api.php, maksimal tiap 60 detik):
 *  1) mengunggah berkas arsip yang belum masuk Drive (termasuk yang tadi gagal)
 *  2) memangkas file lokal yang sudah lebih dari cache_hari sejak diarsipkan
 * File yang belum berhasil diunggah TIDAK PERNAH dipangkas.
 */
function gd_jalan(array $db, bool $paksa = false): array {
    $c = gd_setelan($db);
    if (!gd_siap($c)) { return ['ok' => false, 'err' => 'Google Drive belum siap']; }
    $stok  = GD_DATA . '/gdrive-jalan.txt';
    $last  = (int)@file_get_contents($stok);
    if (!$paksa && $last > 0 && (time() - $last) < 60) { return ['ok' => true, 'lewati' => true]; }
    @file_put_contents($stok, (string)time());

    $h = ['ok' => true, 'unggah' => 0, 'pangkas' => 0, 'gagal' => 0, 'err' => ''];
    $gagalBerturut = 0;

    $idx = gd_index_baca();
    foreach (gd_daftar_arsip() as $rel) {
        if ($h['unggah'] >= 15) { break; }
        if (!empty($idx[$rel]['ok'])) { continue; }
        $r = gd_unggah($rel, $c);
        if ($r['ok']) { $h['unggah']++; $gagalBerturut = 0; $idx = gd_index_baca(); }
        else {
            $h['gagal']++; $h['err'] = $r['err']; $gagalBerturut++;
            /* jaringan putus/token bermasalah → berhenti, jangan gantung request admin */
            if ($gagalBerturut >= 3) { break; }
        }
    }

    if ($c['cache_hari'] > 0) {
        $batas = time() - $c['cache_hari'] * 86400;
        $idx = gd_index_baca();
        foreach ($idx as $rel => $v) {
            if (empty($v['ok']) || !gd_wajar_arsip($rel)) { continue; }
            if ((int)($v['ts'] ?? 0) > $batas) { continue; }
            $abs = gd_abs($rel);
            if (is_file($abs)) { if (@unlink($abs)) { $h['pangkas']++; } }
        }
    }
    return $h;
}

/** status utk halaman Pengaturan */
function gd_status(array $db): array {
    $c   = gd_setelan($db);
    $idx = gd_index_baca();
    $ok = 0; $antre = 0;
    foreach ($idx as $v) { if (!empty($v['ok'])) { $ok++; } else { $antre++; } }
    return [
        'aktif'      => $c['aktif'],
        'folder'     => $c['folder'],
        'cache_hari' => $c['cache_hari'],
        'sa'         => gd_sa() !== null,
        'siap'       => gd_siap($c),
        'terarsip'   => $ok,
        'antre'      => $antre,
        'lokal'      => count(gd_daftar_arsip()),
    ];
}

/** uji koneksi: token + folder benar-benar terbaca */
function gd_uji(array $db): array {
    $c = gd_setelan($db);
    if ($c['folder'] === '') { return ['ok' => false, 'err' => 'Folder Drive belum diisi']; }
    if (gd_sa() === null)    { return ['ok' => false, 'err' => 'Kunci service account (JSON) belum diunggah']; }
    $t = gd_token($c);
    if ($t['err'] !== '') { return ['ok' => false, 'err' => $t['err']]; }
    $r = gd_http($c['api'] . '/drive/v3/files/' . rawurlencode($c['folder']) . '?fields=id,name,mimeType',
        'GET', ['Authorization: Bearer ' . $t['token']], null, 20);
    $j = json_decode($r['body'], true);
    if ($r['code'] !== 200 || !is_array($j) || empty($j['id'])) {
        $pesan = is_array($j) ? trim((string)($j['error']['message'] ?? '')) : '';
        if ($pesan === '') { $pesan = 'HTTP ' . $r['code']; }
        return ['ok' => false, 'err' => $pesan];
    }
    return ['ok' => true, 'nama' => (string)($j['name'] ?? ''), 'token' => true];
}

/** daftar folder di root Drive — utk memudahkan memilih folder tujuan */
function gd_daftar_folder(array $db): array {
    $c = gd_setelan($db);
    if (gd_sa() === null) { return ['ok' => false, 'err' => 'Kunci service account (JSON) belum diunggah', 'list' => []]; }
    $t = gd_token($c);
    if ($t['err'] !== '') { return ['ok' => false, 'err' => $t['err'], 'list' => []]; }
    $q = "mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents";
    $url = $c['api'] . '/drive/v3/files?pageSize=100&fields=files(id,name)&orderBy=name&q=' . rawurlencode($q);
    $r = gd_http($url, 'GET', ['Authorization: Bearer ' . $t['token']], null, 20);
    $j = json_decode($r['body'], true);
    $list = (is_array($j) && isset($j['files']) && is_array($j['files'])) ? $j['files'] : [];
    $out = [];
    foreach ($list as $f) {
        $out[] = ['id' => (string)($f['id'] ?? ''), 'nama' => (string)($f['name'] ?? '')];
    }
    return ['ok' => true, 'err' => '', 'list' => $out];
}

/** simpan kunci service account dari JSON yang diunggah admin */
function gd_simpan_sa(string $json): array {
    $j = json_decode($json, true);
    if (!is_array($j)) { return ['ok' => false, 'err' => 'File bukan JSON yang valid']; }
    if (empty($j['client_email']) || empty($j['private_key'])) {
        return ['ok' => false, 'err' => 'JSON tidak berisi client_email / private_key (bukan kunci service account?)'];
    }
    if (!is_dir(GD_DATA)) { @mkdir(GD_DATA, 0755, true); }
    if (@file_put_contents(GD_DATA . '/gdrive-sa.json', $json, LOCK_EX) === false) {
        return ['ok' => false, 'err' => 'Folder data tidak bisa ditulis'];
    }
    @unlink(GD_DATA . '/gdrive-token.json');   // token lama tak berlaku utk kunci baru
    return ['ok' => true, 'err' => '', 'email' => (string)$j['client_email']];
}
