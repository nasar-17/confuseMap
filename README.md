# TanyaJawab

Diskusi kelas tanpa akun. Pedoman: `P13_PTIK A_Kelompok7_confuseMap.pdf`.

## Teknologi bersama

Node `node:22-alpine`, Express 5, Socket.IO 4, MySQL `mysql:8.4`, Samba `dockurr/samba`, Multer 2, HTML/CSS/JavaScript, dan format Docker Compose modern tanpa atribut version (target Compose v2). Seluruh anggota menggunakan tag image yang sama dan dependency terkunci di package-lock.json; Docker menjalankan npm ci.

## Menjalankan

1. Salin .env.example ke .env.
2. Isi DB_PASSWORD, MYSQL_ROOT_PASSWORD, dan SAMBA_PASSWORD dengan nilai acak yang berbeda.
3. Volume MySQL memakai nama `confusemap_db_data` secara default dan dibuat otomatis bila belum ada; data lama tetap dipakai. Nama lain dapat dipilih lewat `DB_VOLUME` di .env.
4. Jalankan `docker compose up -d --build`.
5. Buka http://localhost:8080 dan /health untuk mengecek koneksi MySQL.
6. Opsional: buka share SMB di `smb://localhost:4450/uploads` (macOS/Linux) dengan SAMBA_USER dan SAMBA_PASSWORD. Windows 11 24H2+ dapat memakai `New-SmbMapping -RemotePath \\localhost\uploads -TcpPort 4450 -UserName <user> -Password <pass>` dari PowerShell admin. Jika port 445 bebas, set `SAMBA_PORT=445` agar `\\localhost\uploads` langsung dapat dibuka.

Proyek Compose bernama `tanyajawab`. Service web mendengarkan di 0.0.0.0:3000 dan dipetakan ke 8080. Service db dapat diakses di jaringan Compose melalui db:3306 dengan database `confusemap`. Volume bernama menyimpan data MySQL dan gambar. Gunakan `docker compose down` tanpa opsi penghapusan volume untuk mempertahankan keduanya.

## Struktur

server.js adalah entry point. public/ untuk antarmuka, database/ untuk inisialisasi skema, tests/ untuk pengujian, docs/ untuk integrasi, dan volume `uploads_data` untuk gambar yang dibagikan ke Samba.

## Lingkup

Lima tabel mendukung sesi dengan kode/QR, peserta anonim, topik, polling suara, dan referensi gambar. Socket.IO memakai transport WebSocket untuk pembaruan langsung per sesi. Prioritas dan status topik masih direncanakan. Tidak ada registrasi, login atau tabel users.

Topik dapat menyertakan satu gambar opsional (JPG, PNG, atau WebP, maksimal 5 MB) untuk dosen maupun mahasiswa. File disimpan pada volume Samba `uploads_data`, MySQL hanya menyimpan referensi dan metadata di tabel `attachments`. Server memvalidasi ukuran, format, dan isi berkas; gambar disajikan lewat URL bertanda tangan yang hanya dibuat untuk peserta sesi terkait. Gambar tampil real-time, dimuat lazy, dan dapat diperbesar dengan satu klik. Volume tetap ada setelah container dibuat ulang; `docker compose down -v` akan menghapusnya.

## Penggunaan

Fitur tersedia: buat sesi, kode enam karakter dan QR, tautan rahasia pengelola, gabung anonim, tambah/baca topik dosen dan mahasiswa dengan gambar opsional, polling, serta lima tabel MySQL. Buka halaman awal untuk membuat atau bergabung ke sesi. Simpan tautan rahasia melalui tombol di ruang dosen; tanpa akun, tautan tersebut menjadi akses pengelola. Token peserta digunakan ulang oleh browser untuk sesi yang sama.

Untuk akses QR melalui Wi-Fi, set `PUBLIC_BASE_URL=http://IP_WIFI_LAPTOP:8080` pada .env, lalu `docker compose up -d`. Gunakan IP laptop yang dapat dijangkau peserta. Buka origin yang sama pada browser dosen.

Peserta anonim dapat memilih **Bingung** atau **Paham** pada topik dosen, peserta lain, dan topiknya sendiri. Mengubah pilihan mengganti suara sebelumnya. Dosen dapat melihat rekap. Pembaruan topik, jumlah peserta, dan hasil polling tampil otomatis, termasuk saat WebSocket tersambung kembali.

Skema berada di [database/schema.sql](database/schema.sql). Startup menginisialisasi lima tabel secara idempoten pada volume baru maupun volume fondasi yang sudah ada. Suara disimpan di tabel `responses`, sedangkan `attachments` hanya menyimpan referensi gambar (nama file acak, MIME, ukuran); isi file berada di Samba. Menambah tabel baru tidak mengubah atau menghapus data lama. Mahasiswa dapat memilih pada topiknya sendiri; dosen tetap tidak memilih.

Log JSON dapat dilihat dengan `docker compose logs -f web`. Dosen dapat membuka **Riwayat log** dari ruangnya; modal menerima entri baru secara realtime lewat WebSocket dan hanya memuat log untuk sesi tersebut. Mahasiswa tidak dapat mengakses endpoint atau kanal log. Modal menampilkan maksimal 100 entri terbaru dari buffer proses web (maksimal 2.000 entri dan direset saat proses dimulai ulang). Untuk mengurangi noise, permintaan GET yang berhasil tidak dicatat; aksi POST dan permintaan gagal tetap dicatat bersama IP, identitas peserta, serta browser dan sistem operasi yang diperkirakan dari User-Agent. Informasi perangkat berasal dari browser dan dapat diubah oleh pengirim, jadi bukan identitas komputer yang unik. Log pembuatan topik menyertakan teks topik dan nama, tipe, ukuran, serta pratinjau gambar lampiran. Log audit juga mencatat pembuatan/penggabungan sesi, perubahan suara, serta koneksi WebSocket. Token autentikasi dan tanda tangan URL gambar tidak disimpan dalam log; tautan pratinjau dibuat saat log dikirim ke dosen. Di balik reverse proxy, IP koneksi dapat berupa IP proxy. Header `X-Forwarded-For`, jika ada, dicatat terpisah sebagai informasi dari pengirim.

Jalankan `npm test` setelah Docker siap jika Node.js tersedia di host. Pemeriksaan MySQL dan persistensi beserta kontrak API tersedia di [docs/integrasi-rifqi.md](docs/integrasi-rifqi.md).
