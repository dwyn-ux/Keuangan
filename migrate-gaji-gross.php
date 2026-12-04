<?php
/**
 * Migrasi sekali-jalan — jurnal kas keluar batch gaji LUNAS → angka SEBELUM potongan.
 *
 * Aturan BARU (api.php gaji_grup_jurnal): baris jurnal & transaksi kas gaji
 * memakai angka GROSS (pokok SMP + pokok SMA + tunjangan + seluruh insentif utuh);
 * potongan TIDAK dijurnalkan — hanya tampil di slip & rincian periode.
 *
 * Batch yang terlanjur dibayar menurut aturan LAMA (net: potongan dipotong dari
 * grup jurnal) diperbarui DI TEMPAT oleh skrip ini:
 *   • baris lama  → nominal di-UPDATE (id, no_bkk, tanggal tetap; baris transaksi
 *                   kas dengan ref = jurnal ikut sinkron) — slip & riwayat WA tak tersentuh
 *   • grup hilang → baris BARU dibuat (dulu habis terpotong sampai 0) + id dicatat
 *                   ke items[].jurnal_ids supaya ikut terhapus bila batch dihapus
 *   • tidak disentuh → items[].total, batch.total (tetap SETELAH potongan), slip,
 *                   PDF rincian, pesan WhatsApp
 *
 * Idempoten — aman dijalankan berulang; baris yang sudah gross dibiarkan.
 * Hanya membaca/menulis file data — TANPA sesi, tanpa antrean WA.
 * Jalankan lewat CLI saat aplikasi tidak sedang dipakai:
 *
 *   php migrate-gaji-gross.php --dry   tampilkan rencana (tanpa menulis apa pun)
 *   php migrate-gaji-gross.php         terapkan
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("Skrip ini hanya bisa dijalankan lewat CLI: php migrate-gaji-gross.php\n");
}

require __DIR__ . '/db.php';

$dry = in_array('--dry', $argv ?? [], true);

/** identik gaji_jumlah(): volume>0 → volume×nominal (dibulatkan), selainnya nominal */
function mj_jumlah($nominal, $vol): float
{
    $n = (float)$nominal;
    $v = (float)$vol;
    return $v > 0 ? round($v * $n) : $n;
}

$db = db_load();
$aktif = db_tahun();
if (!isset($db['gaji']))      { $db['gaji'] = []; }
if (!isset($db['jurnal']))    { $db['jurnal'] = []; }
if (!isset($db['transaksi'])) { $db['transaksi'] = []; }

/* peta jenis insentif → akun pemasukan valid — identik gaji_akun_jenis() */
$akunJenis = [];
$listPemasukan = akun_pemasukan_list($db);
foreach (($db['jenis_insentif'] ?? []) as $jx) {
    $ak = trim((string)($jx['akun_pemasukan'] ?? ''));
    if ($ak !== '' && in_array($ak, $listPemasukan, true)) {
        $akunJenis[(string)$jx['id']] = $ak;
    }
}

$ubah = 0; $tambah = 0; $lewati = 0; $batchProses = 0;
$detail = [];

/** Proses seluruh batch lunas pada satu kumpulan data tahun. */
$proses = function (array &$gajiLst, array &$jurnal, array &$transaksi) use (
    &$ubah, &$tambah, &$lewati, &$batchProses, &$detail, $akunJenis, $dry, &$db
) {
    foreach ($gajiLst as $bi => $b) {
        if (!is_array($b) || (string)($b['status'] ?? '') !== 'lunas') { continue; }
        $noBkk = trim((string)($b['no_bkk'] ?? ''));
        if ($noBkk === '') { continue; }
        $batchProses++;
        $sumberBatch = (string)($b['sumber_dana'] ?? '');
        $items = isset($b['items']) && is_array($b['items']) ? $b['items'] : [];

        foreach ($items as $ii => $it) {
            if (!is_array($it)) { continue; }

            /* ---- grup GROSS aturan baru (potongan tidak dipotong) ---- */
            $grup = [];
            foreach ((isset($it['insentif_rinci']) && is_array($it['insentif_rinci']) ? $it['insentif_rinci'] : []) as $e) {
                if (!is_array($e)) { continue; }
                $n = mj_jumlah($e['nominal'] ?? 0, $e['volume'] ?? 0);
                if ($n <= 0) { continue; }
                $src = $sumberBatch;
                $jid = trim((string)($e['jenis_id'] ?? ''));
                if ($jid !== '' && isset($akunJenis[$jid])) { $src = $akunJenis[$jid]; }
                $grup[$src] = ($grup[$src] ?? 0.0) + $n;
            }
            $dasar = mj_jumlah($it['gaji_pokok'] ?? 0, $it['gaji_pokok_vol'] ?? 0)
                   + mj_jumlah($it['gaji_pokok_sma'] ?? 0, $it['gaji_pokok_sma_vol'] ?? 0)
                   + mj_jumlah($it['tunjangan'] ?? 0, $it['tunjangan_vol'] ?? 0);
            $grup[$sumberBatch] = ($grup[$sumberBatch] ?? 0.0) + $dasar;
            foreach ($grup as $kG => $vG) { if ($vG <= 0.004) { unset($grup[$kG]); } }

            /* ---- baris jurnal lama milik orang ini ---- */
            $idsAsli = [];
            if (isset($it['jurnal_ids']) && is_array($it['jurnal_ids'])) {
                $idsAsli = $it['jurnal_ids'];
            } elseif (trim((string)($it['jurnal_id'] ?? '')) !== '') {
                $idsAsli = [(string)$it['jurnal_id']];   // data sangat lama
            }
            $idxLama = [];      // sumber_dana → index $jurnal
            $idsHidup = [];
            foreach ($idsAsli as $jid) {
                $jid = trim((string)$jid);
                if ($jid === '') { continue; }
                $jIdx = null;
                foreach ($jurnal as $kj => $jx2) {
                    if ((string)($jx2['id'] ?? '') === $jid) { $jIdx = $kj; break; }
                }
                if ($jIdx === null) { continue; }        // id mati → dibuang dari daftar
                $accL = (string)($jurnal[$jIdx]['sumber_dana'] ?? '');
                if (isset($idxLama[$accL])) { continue; } // jangan dobel per akun
                $idxLama[$accL] = $jIdx;
                $idsHidup[] = $jid;
            }
            /* tanpa jurnal_ids (data lama) → cocokkan no_bkk + dibayarkan */
            if (!$idsHidup) {
                $namaCari = trim((string)($it['nama'] ?? ''));
                foreach ($jurnal as $kj => $jx2) {
                    if ((string)($jx2['arah'] ?? '') !== 'keluar') { continue; }
                    if ((string)($jx2['no_bkk'] ?? '') !== $noBkk) { continue; }
                    if (trim((string)($jx2['dibayarkan'] ?? '')) !== $namaCari) { continue; }
                    $accL = (string)($jurnal[$kj]['sumber_dana'] ?? '');
                    if (isset($idxLama[$accL])) { continue; }
                    $idxLama[$accL] = $kj;
                    $idsHidup[] = (string)$jurnal[$kj]['id'];
                }
            }

            $aksi = [];
            $idsBaru = [];
            foreach ($grup as $acc => $nom) {
                if (isset($idxLama[$acc])) {
                    $jIdx = $idxLama[$acc];
                    $lama = (float)$jurnal[$jIdx]['nominal'];
                    if (abs($lama - $nom) > 0.004) {
                        $aksi[] = 'ubah ' . $acc . ': ' . number_format($lama, 2, ',', '.') . ' → ' . number_format($nom, 2, ',', '.');
                        $ubah++;
                        if (!$dry) {
                            $jurnal[$jIdx]['nominal'] = $nom;
                            /* sinkron transaksi kas terkait — sama dengan PUT p=jurnal */
                            $jRef  = (string)$jurnal[$jIdx]['id'];
                            $namaJ = trim((string)($jurnal[$jIdx]['nama'] ?? ''));
                            $ketJ  = (string)($jurnal[$jIdx]['keterangan'] ?? '');
                            $akunJ = (string)($jurnal[$jIdx]['akun'] ?? '');
                            $kt = $noBkk . ' • ' . $akunJ . ' ← ' . $acc
                                . ($namaJ !== '' ? ' • ' . $namaJ : '')
                                . ($ketJ !== '' ? ' • ' . $ketJ : '');
                            foreach ($transaksi as $ti => $t) {
                                if ((string)($t['ref'] ?? '') === $jRef && (string)($t['ref_tipe'] ?? '') === 'jurnal') {
                                    $transaksi[$ti]['keterangan'] = $kt;
                                    $transaksi[$ti]['jumlah'] = $nom;
                                    break;
                                }
                            }
                        }
                    }
                    unset($idxLama[$acc]);
                } else {
                    $aksi[] = 'tambah ' . $acc . ': ' . number_format($nom, 2, ',', '.');
                    $tambah++;
                    if (!$dry) {
                        $nid = uid($db, 'jurnal');
                        $jurnal[] = [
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
                        $transaksi[] = [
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
            }

            /* baris lama tanpa grup (mustahil menurut rumus — data disunting manual) */
            foreach ($idxLama as $acc => $jIdx) {
                $aksi[] = 'LEWATI (tidak ada grup) ' . $acc . ': ' . number_format((float)$jurnal[$jIdx]['nominal'], 2, ',', '.');
                $lewati++;
            }

            /* perbarui/bersihkan jurnal_ids: buang id mati, tambah id baru */
            $idsAkhir = array_merge($idsHidup, $idsBaru);
            if (!$dry && $idsAkhir !== $idsAsli) {
                $gajiLst[$bi]['items'][$ii]['jurnal_ids'] = $idsAkhir;
            }

            if ($aksi) {
                $detail[] = trim((string)($b['periode'] ?? '')) . ' #' . ((int)$ii + 1) . ' '
                    . (string)($it['nama'] ?? '') . ': ' . implode('; ', $aksi);
            }
        }
    }
};

/* ---------- tahun aktif (jurnal & batch dalam $db) ---------- */
$ubah0 = $ubah; $tambah0 = $tambah;
$proses($db['gaji'], $db['jurnal'], $db['transaksi']);
$adaAktif = ($ubah > $ubah0 || $tambah > $tambah0);

/* ---------- tahun file lain (batch lunas di luar tahun aktif) ---------- */
foreach (glob(db_tahun_dir() . '/*.json') ?: [] as $f) {
    $y = (int)basename($f, '.json');
    if ($y === $aktif || $y < TAHUN_PERTAMA) { continue; }
    $raw = db_baca_tahun_raw($y);
    if (!is_array($raw)) { continue; }
    $adaLunas = false;
    foreach ((array)($raw['gaji'] ?? []) as $bX) {
        if (is_array($bX) && (string)($bX['status'] ?? '') === 'lunas' && trim((string)($bX['no_bkk'] ?? '')) !== '') {
            $adaLunas = true; break;
        }
    }
    if (!$adaLunas) { continue; }
    $raw = db_terapkan_nama_akun($raw);   // samakan rename akun seperti tahun aktif
    $gajiLst = (array)($raw['gaji'] ?? []);
    $jurnal   = (array)($raw['jurnal'] ?? []);
    $transaksi = (array)($raw['transaksi'] ?? []);
    $u0 = $ubah; $t0 = $tambah;
    $proses($gajiLst, $jurnal, $transaksi);
    if (!$dry && ($ubah > $u0 || $tambah > $t0)) {
        $raw['gaji'] = $gajiLst;
        $raw['jurnal'] = $jurnal;
        $raw['transaksi'] = $transaksi;
        db_tulis_json($f, $raw);
        echo "Tahun $y: file ditulis ulang.\n";
    }
}

/* ---------- simpan ---------- */
if (!$dry && ($adaAktif || $ubah > 0 || $tambah > 0)) {
    db_save($db);   // ikut menyimpan counter id baru & master
}

/* ---------- laporan ---------- */
echo "Batch lunas diproses : $batchProses\n";
echo "Baris diubah (UPDATE): $ubah\n";
echo "Baris ditambah (INSERT): $tambah\n";
echo "Dilewati (tanpa grup) : $lewati\n";
foreach ($detail as $d) { echo "  - $d\n"; }
if ($dry) {
    echo "[DRY] Tidak ada file yang ditulis. Jalankan tanpa --dry untuk menerapkan.\n";
} elseif ($ubah === 0 && $tambah === 0) {
    echo "Tidak ada yang perlu diubah — seluruh jurnal batch lunas sudah gross.\n";
} else {
    echo "Selesai. Verifikasi: buka menu Jurnal Kas / laporan cetak pada periode terkait.\n";
}
