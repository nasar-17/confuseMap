# Integrasi P14 untuk Rifqi

Pedoman utama: P13_PTIK A_Kelompok7_confuseMap.pdf. Pembatasan tahap dari instruksi pengerjaan: respons, prioritas, status dan WebSocket baru P15.

## Cabang dan kepemilikan

main berisi fondasi; rifqi-dev dibuat dari commit fondasi yang sama. Seluruh perubahan P14 Nasaruddin berada di nasar-dev. Belum ada merge ke main. Rifqi dapat meninjau diff main...nasar-dev dan mengintegrasikan perubahan setelah koordinasi tim. Penyempurnaan Docker, deployment dan diagram arsitektur tetap tugas Rifqi.

## Menjalankan dan LAN

Gunakan node:22-alpine dan mysql:8.4 seperti main. Jangan mengganti image per anggota. npm ci menggunakan package-lock.json. Buat .env dari .env.example dengan password lokal sendiri. Set PUBLIC_BASE_URL=http://IP_WIFI_LAPTOP:8080 sebelum docker compose up --build -d. Nilai harus berupa origin HTTP/HTTPS tanpa path, query, fragment atau kredensial. QR dan tautan peserta menggunakan origin ini, bukan Host header request. Perubahan .env memerlukan docker compose up -d untuk membuat ulang container web. IP DHCP dapat berubah; periksa ulang sebelum demo.

Gambar topik disimpan pada volume `uploads_data` yang dipakai bersama oleh web dan service `samba`. Host dapat membuka share `uploads` memakai `SAMBA_USER`/`SAMBA_PASSWORD`; default host port 4450 agar tidak bentrok dengan SMB bawaan Windows, dan dapat diubah ke 445 bila bebas. Jangan memakai `docker compose down -v` karena volume gambar ikut terhapus.

Browser dosen juga sebaiknya membuka origin IP yang sama agar penyimpanan token konsisten. Perangkat peserta harus berada di jaringan yang sama; akses masuk TCP 8080 pada firewall dan isolasi klien Wi-Fi perlu diperiksa oleh tim saat demo. Port MySQL tidak dipublikasikan ke host.

## Kontrak HTTP

Semua request dan response API memakai JSON kecuali QR PNG. Error: {"error":"pesan"}. Request terlindungi memakai Authorization: Bearer TOKEN. Role berasal dari token di server, bukan field dari browser.

| Method | Path                       | Akses / kontrak                                                                                       |
| ------ | -------------------------- | ----------------------------------------------------------------------------------------------------- |
| GET    | /health                    | 200 status=ok, database=connected; 503 ketika MySQL tidak tersedia                                    |
| POST   | /api/sessions              | Publik, body title (1–120 karakter setelah trim). 201: code, title, managerToken, managerUrl, joinUrl |
| POST   | /api/sessions/:code/join   | Publik, body {}. 201: code, title, participantToken                                                   |
| GET    | /api/sessions/:code        | Kedua token. code, title, createdAt, role, participantCount, joinUrl                                  |
| GET    | /api/sessions/:code/topics | Kedua token. Setiap topik memuat id, content, authorRole, createdAt, dan poll berisi counts, choice, canVote. |
| POST   | /api/sessions/:code/topics | Kedua token, JSON `content` (1–1000 karakter setelah trim) **atau** multipart `content` + `image` opsional. 201: id, content, authorRole, image (null jika tanpa gambar) |
| POST   | /api/sessions/:code/topics/:topicId/vote | Peserta anonim, body kind. 200: {choice}. Mengganti suara sebelumnya; peserta boleh memilih topiknya sendiri. |
| GET    | /api/sessions/:code/attachments/:imageId | URL bertanda tangan (exp + sig) dari payload topik. image/png, image/jpeg, atau image/webp. Tidak memakai Bearer. |
| GET    | /api/sessions/:code/qr     | Hanya pengelola, image/png. QR berisi URL publik /join/CODE?via=qr tanpa token                        |

Kode enam karakter memakai A–Z dan 2–9; generator menghindari I dan O. Status error: 400 input, 401 token tidak ada/format salah, 403 token bukan milik sesi/role salah, 404 sesi/endpoint tidak ada, 413 body terlalu besar, 429 batas request, 500/503 gangguan layanan. ID bertipe string untuk mencegah kehilangan presisi BIGINT. POST dibatasi 120 per IP per menit pada satu proses demo; evaluasi ulang saat integrasi kelas besar atau replikasi.

## Token dan antarmuka

Token acak 32 byte diberikan sekali pada create/join. MySQL hanya menyimpan SHA-256 manager_token_hash atau token_hash. Tautan pengelola /session/CODE#manager=TOKEN menggunakan fragment; browser segera memindahkan token ke sessionStorage lalu menghapus fragment dari address bar. Pengelola harus menyimpan tautan rahasia sebelum menutup tab. Peserta menyimpan token pada localStorage dengan key confusemap:participant:CODE. Bergabung ulang melalui UI menggunakan token lama jika masih valid; API join sendiri selalu menciptakan peserta baru. Menghapus penyimpanan browser membuat identitas anonim baru.

Tidak ada users, akun, login, nama peserta, atau token yang dikirim melalui daftar topik. Isi topik dirender dengan textContent. Jangan menambahkan token ke log, QR atau payload broadcast. manager_token_hash juga tidak boleh dikirim ke klien. HTTPS dan kebijakan operasional deployment diselesaikan pada tahap deployment tim.

Halaman: / untuk buat/gabung, /join/CODE untuk kode terisi, /session/CODE untuk dosen/mahasiswa berdasarkan token. CSS responsif, tanpa framework.

## Skema dan integrasi P15

Skema ada di database/schema.sql. Lima tabel InnoDB: sessions, participants, topics, responses, attachments. sessions menyimpan kode unik dan hash token pengelola. participants memiliki session_id dan hash token unik. topics memiliki session_id, content, author_role (dosen/mahasiswa) dan participant_id nullable hanya untuk dosen. Urutan topik saat ini berdasarkan created_at lalu id, tanpa prioritas. attachments menyimpan satu referensi gambar per topik (UNIQUE topic_id), nama asli, nama file acak, MIME kanonik, dan ukuran; isi file berada di volume Samba, bukan MySQL.

responses menyimpan polling suara dengan nilai bingung / ingin_dibahas / paham. Unik (participant_id, topic_id) membatasi satu suara per peserta/topik. Foreign key komposit memastikan peserta dan topik berasal dari sesi yang sama. Peserta anonim dapat memilih pada topik dosen maupun topiknya sendiri. Rekap tersedia untuk semua anggota sesi. API hanya mengembalikan pilihan pribadi untuk token peserta yang membuat pilihan.

Gambar topik bersifat opsional dan maksimal satu per topik. Server menerima multipart field `image` maksimal 5 MB, memeriksa signature, struktur, dan dimensi (maksimal 10000 × 10000 piksel) PNG, JPEG, atau WebP, lalu menyimpan file dengan nama acak di `UPLOAD_DIR` (volume `uploads_data`) sebelum menulis metadata. Format yang tidak cocok ditolak 400, berkas terlalu besar 413. Payload topik memuat `image: {id, url, mime, size, name}` atau `image: null`. URL memakai HMAC berumur 12 jam yang mengikat kode sesi dan ID gambar, sehingga hanya pembaca topik terautentikasi yang menerima tautan; endpoint gambar tidak menerima Bearer dan tidak dapat diakses tanpa signature yang sah. Cache gambar bersifat privat. Samba hanya menyajikan volume yang sama kepada host dengan kredensial admin; akses peserta tetap melalui HTTP.

MySQL init mount hanya berjalan pada volume baru. Untuk volume fondasi yang sudah ada, server menjalankan CREATE TABLE IF NOT EXISTS saat startup secara berurutan. Ini hanya bootstrap idempoten, bukan sistem migrasi. Perubahan kolom setelah P14 harus memakai migrasi terkontrol; jangan menghapus volume untuk memperbarui skema berisi data.

Socket.IO 4 memakai server dan port HTTP yang sama dengan transport WebSocket. Klien mengirim {code, token} di auth handshake dan server membatasi room berdasarkan sesi yang terverifikasi. Event `session:changed` tanpa payload dikirim setelah perubahan tersimpan di MySQL. Klien menarik data sesi dan topik saat menerima event, saat koneksi pertama, dan saat tersambung kembali.

## Menjalankan pemeriksaan P14

Dengan Docker sudah aktif:

```powershell
npm test
Get-Content -Raw tests/database-check.cjs | docker compose exec -T web node -
node tests/persistence.cjs
```

npm test berjalan dari host Node 22 menggunakan fetch bawaan dan membuat sesi dengan awalan **P14_TEST**. Uji database dijalankan segera setelah npm test dan memeriksa tabel, data tersimpan, constraint serta rollback fixture responses. Uji persistence membuat fixture sendiri dan menjalankan down/up tanpa -v, sehingga aplikasi berhenti sejenak. Jalankan hanya saat tidak sedang demo. TEST_BASE_URL opsional, default http://localhost:8080. Fixture sesi uji sengaja diberi awalan khusus agar bisa dibersihkan tanpa menyentuh data kelas.

Target tim Compose v2. Mesin menyediakan Compose v5.6.0, sehingga validasi tambahan memakai binary resmi Compose v2.39.4 di folder sementara dengan checksum SHA-256 diverifikasi. Build, HTTP, MySQL dan persistensi lulus dengan v2.39.4. Instalasi sistem tidak diganti. TEST_COMPOSE_BIN opsional pada tests/persistence.cjs untuk memilih executable Compose standalone; bila kosong script menggunakan docker compose. Bukti deployment, diagram, dan pengujian perangkat fisik tetap diselesaikan Rifqi. Tidak ada screenshot atau laporan yang dibuat.
