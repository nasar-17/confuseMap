# ConfuseMap

Diskusi kelas tanpa akun. Pedoman: `P13_PTIK A_Kelompok7_confuseMap.pdf`.

## Teknologi bersama

Node `node:22-alpine`, Express 5, Socket.IO 4 (disiapkan untuk P15), MySQL `mysql:8.4`, HTML/CSS/JavaScript, dan format Docker Compose modern tanpa atribut version (target Compose v2). Seluruh anggota menggunakan tag image yang sama dan dependency terkunci di package-lock.json; Docker menjalankan npm ci.

## Menjalankan

1. Salin .env.example ke .env.
2. Isi DB_PASSWORD dan MYSQL_ROOT_PASSWORD dengan dua nilai acak yang berbeda.
3. Jalankan `docker compose up --build -d`.
4. Buka http://localhost:8080 dan /health untuk mengecek koneksi MySQL.

Service web mendengarkan 0.0.0.0:3000, dipetakan ke 8080. Service db hanya dapat diakses di jaringan Compose: db:3306, database confusemap. Volume db_data menyimpan /var/lib/mysql. `docker compose down` mempertahankan data; opsi -v menghapus data.

## Struktur

server.js adalah entry point. public/ untuk antarmuka, database/ untuk inisialisasi skema, tests/ untuk pengujian, docs/ untuk integrasi.

## Lingkup

P14 Nasaruddin: empat tabel, antarmuka, sesi dengan kode/QR, peserta anonim dan topik. P15: respons, prioritas, status dan Socket.IO dengan transport WebSocket saja, tanpa fallback polling. Rifqi melanjutkan penyempurnaan Docker, deployment, diagram, dan integrasi WebSocket. Tidak ada registrasi, login atau tabel users.

## Git

main menyimpan fondasi. nasar-dev dan rifqi-dev berangkat dari fondasi yang sama. Pekerjaan P14 berada di nasar-dev dan tidak di-merge ke main.

## P14 pada nasar-dev

Fitur tersedia: buat sesi, kode enam karakter dan QR, tautan rahasia pengelola, gabung anonim, tambah/baca topik dosen dan mahasiswa, serta empat tabel MySQL. Buka halaman awal untuk membuat atau bergabung ke sesi. Simpan tautan rahasia melalui tombol di ruang dosen; tanpa akun, tautan tersebut menjadi akses pengelola. Token peserta digunakan ulang oleh browser untuk sesi yang sama.

Untuk akses QR melalui Wi-Fi, set `PUBLIC_BASE_URL=http://IP_WIFI_LAPTOP:8080` pada .env, lalu `docker compose up -d`. Gunakan IP laptop yang dapat dijangkau peserta, bukan localhost atau IP virtual WSL. Buka origin yang sama pada browser dosen. Pembaruan topik antar-browser pada P14 memakai tombol Muat ulang, tanpa polling otomatis.

Skema berada di [database/schema.sql](database/schema.sql). Startup menginisialisasi empat tabel secara idempoten pada volume baru maupun volume fondasi yang sudah ada. Tabel responses baru disiapkan; fitur respons, prioritas, status dan WebSocket belum aktif.

Jalankan `npm test` setelah Docker siap. Pemeriksaan MySQL dan persistensi beserta kontrak API dan panduan integrasi P15 tersedia di [docs/integrasi-rifqi.md](docs/integrasi-rifqi.md). Validasi build, HTTP, MySQL dan persistensi juga dijalankan dengan binary resmi Compose v2.39.4 (SHA-256 diverifikasi). Instalasi Compose bawaan mesin tetap v5.6.0; deployment lanjutan tetap tugas tim.
