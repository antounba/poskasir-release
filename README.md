# POSKasir Release (Public)

Repository rilis resmi aplikasi **POSKasir** untuk pembaruan otomatis pada **Localhost (Laragon/Windows)** maupun **Hosting / VPS (aaPanel / Nginx / PM2)**.

- **Versi Terbaru:** `v2.2`
- **Manifest URL:** `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
- **Paket ZIP:** `poskasir-v2.2.zip`
- **SHA-256:** `2ddf09a8f9bc42099b6760d78b92ee94e2e5692537d72420a3ecdc3cb8adc09e`

## Cara Update
1. **Lewat Aplikasi (Direkomendasikan):**
   Buka menu **Pengaturan -> Backup & Update**, pastikan Sumber Update mengarah ke:
   - Manifest URL: `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
   - GitHub Repo: `antounba/poskasir-release`
   Klik **Cek Update** lalu klik **Update Sekarang (ZIP)** atau **Update via GitHub**.
   Database akan di-backup otomatis dan migrasi tabel/kolom baru dijalankan otomatis.

2. **Lewat Terminal (jika server hasil `git clone` repo release ini):**
   ```bash
   git pull origin main
   cd pos-backend && npm install --production
   pm2 restart pos-backend
   ```
   Migrasi database otomatis berjalan saat server backend start.
