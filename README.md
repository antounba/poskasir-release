# POSKasir Release (Public)

Repository rilis resmi aplikasi **POSKasir** untuk pembaruan otomatis pada **Localhost (Laragon/Windows)** maupun **Hosting / VPS (aaPanel / Nginx / PM2)**.

- **Versi Terbaru:** `v2.2`
- **Manifest URL:** `https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json`
- **Paket ZIP:** `poskasir-v2.2.zip`
- **SHA-256:** `06e6dff8406bf985b451229a5f5049b62257c22001a3b7f38b62457bfae96b92`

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
