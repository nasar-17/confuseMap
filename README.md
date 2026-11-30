# TanyaJawab

Diskusi kelas tanpa akun. Pedoman: `P13_PTIK A_Kelompok7_confuseMap.pdf`.

## Teknologi bersama

Node `node:22-alpine`, Express 5, Socket.IO 4, MySQL `mysql:8.4`, HTML/CSS/JavaScript, dan format Docker Compose modern tanpa atribut version (target Compose v2). Seluruh anggota menggunakan tag image yang sama dan dependency terkunci di package-lock.json; Docker menjalankan npm ci.

## Menjalankan

1. Salin .env.example ke .env.
2. Isi DB_PASSWORD dan MYSQL_ROOT_PASSWORD dengan dua nilai acak yang berbeda.
3. Instalasi baru di mesin tanpa data lama dapat memakai `DB_VOLUME=tanyajawab_db_data` di .env dan membuatnya sekali dengan `docker volume create tanyajawab_db_data`. Instalasi yang sudah memiliki volume `confusemap_db_data` langsung memakai volume itu.
4. Jalankan `docker compose up --build -d`.
5. Buka http://localhost:8080 dan /health untuk mengecek koneksi MySQL.

Proyek Compose bernama `tanyajawab`. Service web mendengarkan di 0.0.0.0:3000 dan dipetakan ke 8080. Service db dapat diakses di jaringan Compose melalui db:3306 dengan database `confusemap`. Volume MySQL eksternal menyimpan /var/lib/mysql dan tetap tersedia setelah `docker compose down`.

## Struktur

server.js adalah entry point. public/ untuk antarmuka, database/ untuk inisialisasi skema, tests/ untuk pengujian, docs/ untuk integrasi.

## Lingkup

Empat tabel mendukung sesi dengan kode/QR, peserta anonim, topik, dan polling suara. Socket.IO memakai transport WebSocket untuk pembaruan langsung per sesi. Prioritas dan status topik masih direncanakan. Tidak ada registrasi, login atau tabel users.

## Git

main menyimpan fondasi. nasar-dev dan rifqi-dev berangkat dari fondasi yang sama. Pekerjaan P14 berada di nasar-dev dan tidak di-merge ke main.

## Penggunaan pada nasar-dev

Fitur tersedia: buat sesi, kode enam karakter dan QR, tautan rahasia pengelola, gabung anonim, tambah/baca topik dosen dan mahasiswa, serta empat tabel MySQL. Buka halaman awal untuk membuat atau bergabung ke sesi. Simpan tautan rahasia melalui tombol di ruang dosen; tanpa akun, tautan tersebut menjadi akses pengelola. Token peserta digunakan ulang oleh browser untuk sesi yang sama.

Untuk akses QR melalui Wi-Fi, set `PUBLIC_BASE_URL=http://IP_WIFI_LAPTOP:8080` pada .env, lalu `docker compose up -d`. Gunakan IP laptop yang dapat dijangkau peserta. Buka origin yang sama pada browser dosen.

Peserta anonim dapat memilih **Bingung**, **Ingin dibahas**, atau **Paham** pada topik dosen dan peserta lain. Mengubah pilihan mengganti suara sebelumnya. Dosen dapat melihat rekap. Pembaruan topik, jumlah peserta, dan hasil polling tampil otomatis, termasuk saat WebSocket tersambung kembali.

Skema berada di [database/schema.sql](database/schema.sql). Startup menginisialisasi empat tabel secara idempoten pada volume baru maupun volume fondasi yang sudah ada. Suara disimpan di tabel `responses`.

Jalankan `npm test` setelah Docker siap. Pemeriksaan MySQL dan persistensi beserta kontrak API dan panduan integrasi P15 tersedia di [docs/integrasi-rifqi.md](docs/integrasi-rifqi.md). Validasi build, HTTP, MySQL dan persistensi juga dijalankan dengan binary resmi Compose v2.39.4 (SHA-256 diverifikasi). Instalasi Compose bawaan mesin tetap v5.6.0; deployment lanjutan tetap tugas tim.
