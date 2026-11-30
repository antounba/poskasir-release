# POSKasir Release (Public)

Repository rilis resmi aplikasi **POSKasir** untuk pembaruan otomatis pada **Localhost (Laragon/Windows)** maupun **Hosting / VPS (aaPanel / Nginx / PM2)**.

- **Versi Terbaru:** `v1.2.7`
- **Manifest URL:** `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
- **Paket ZIP:** `poskasir-v1.2.7.zip`
- **SHA-256:** `d2b0d2bc204d98cd769646686fa6ea7e25ab796059a69b0076ba9af088f54aa8`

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
