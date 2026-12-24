# Panduan Setup Firebase — Quiz Survivor: Impostor Hunt

Game ini menggunakan **Firebase Realtime Database** (bukan Firestore), **Firebase Authentication**, dan **Firebase Hosting**.

> **Catatan:** Sebelum Firebase dikonfigurasi, game tetap bisa langsung dimainkan dan diuji dalam **Mode Lokal (Offline / Multi-Tab Browser)** memakai `BroadcastChannel`. Setelah variabel `VITE_FIREBASE_*` diisi, aplikasi otomatis beralih ke Firebase Realtime Database sungguhan.

---

## Langkah 1: Buat Project Firebase
1. Buka [Firebase Console](https://console.firebase.google.com/).
2. Klik **Add project / Tambah project** (misal: `quiz-survivor-kelas`).
3. Matikan Google Analytics jika tidak diperlukan, lalu klik **Create project**.

## Langkah 2: Aktifkan Realtime Database (Region Singapura)
1. Di menu kiri, pilih **Build > Realtime Database**.
2. Klik **Create Database**.
3. **PENTING:** Pilih lokasi **`asia-southeast1` (Singapura)** agar latensi dari Indonesia paling rendah.
4. Pilih **Start in locked mode**, lalu klik **Enable**.
5. Buka tab **Rules**, salin seluruh isi file `database.rules.json` dari repo ini, tempel, lalu klik **Publish**.

## Langkah 3: Aktifkan Authentication & Buat Akun Admin
1. Di menu kiri, pilih **Build > Authentication > Get started**.
2. Di tab **Sign-in method**, aktifkan DUA metode:
   - **Email/Password** → Enable → Save.
   - **Anonymous** → Enable → Save (dipakai otomatis di belakang layar oleh perangkat siswa, siswa tidak perlu akun Firebase).
3. Di tab **Users**, klik **Add user** untuk membuat akun admin secara manual:
   - **Email:** `admin@quizsurvivor.app`
   - **Password:** password pilihan Anda (disarankan minimal 8 karakter; jangan tulis password di kode client).
4. Saat login ke **Panel Host (Admin)** di aplikasi, cukup ketik username `admin` dan password yang baru Anda buat.

## Langkah 4: Daftarkan Web App & Isi Konfigurasi
1. Klik ikon roda gigi **Project settings** > tab **General**.
2. Di bagian **Your apps**, klik ikon Web (`</>`).
3. Beri nama (misal `quiz-survivor-web`), lalu klik **Register app**.
4. Salin nilai `firebaseConfig` ke file `.env` (atau Environment Variables saat deploy):

```env
VITE_FIREBASE_API_KEY="ISI_DARI_FIREBASE_CONSOLE"
VITE_FIREBASE_AUTH_DOMAIN="NAMA_PROJECT.firebaseapp.com"
VITE_FIREBASE_DATABASE_URL="https://NAMA_PROJECT-default-rtdb.asia-southeast1.firebasedatabase.app"
VITE_FIREBASE_PROJECT_ID="NAMA_PROJECT"
VITE_FIREBASE_STORAGE_BUCKET="NAMA_PROJECT.appspot.com"
VITE_FIREBASE_MESSAGING_SENDER_ID="ISI_SENDER_ID"
VITE_FIREBASE_APP_ID="ISI_APP_ID"
```

## Langkah 5: Deploy ke Firebase Hosting (Opsional)
```bash
npm install -g firebase-tools
firebase login
firebase init hosting   # pilih folder build: dist, SPA: Yes
npm run build
firebase deploy
```

## Ringkasan Keamanan Rules (`database.rules.json`)
- **`students/`, `answerKeys/`, `results/`, `matchLogs/`, `presets/`, `hostSnapshot/`**: hanya bisa dibaca & ditulis oleh admin (`auth.token.email === 'admin@quizsurvivor.app'`).
- **`questions/$slotId`**: hanya `slot1` sampai `slot10`, bebas field kunci jawaban.
- **`rooms/$code/playersPublic`**: bisa dibaca siswa (tanpa role rahasia).
- **`rooms/$code/playersPrivate/$uid`**: hanya pemilik `$uid` dan admin (menyimpan role rahasia & daftar sesama impostor).
- **`rooms/$code/positions/$uid`**: siswa hanya boleh menulis posisinya sendiri dengan validasi rentang angka.
- **`rooms/$code/intents/$uid`**: hanya bisa ditulis pemilik `$uid` dan dibaca admin; `loginRequest` dihapus host segera setelah diverifikasi.
