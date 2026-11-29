# Database Migrations (`pos-backend/migrations/`)

Folder ini berisi skrip migrasi database yang dijalankan **otomatis** oleh `pos-backend/utils/migrationRunner.js` ketika:
1. Admin menekan tombol **Update** di aplikasi (`POST /api/system/apply-update`), baik mode **ZIP** maupun mode **Git**.
2. Server backend dijalankan / di-restart (`node server.js`).

Semua migrasi yang sudah dijalankan dicatat pada tabel `schema_migrations` agar **tidak pernah dijalankan dua kali**.

## Cara Menambah Perubahan Tabel atau Kolom di Update Berikutnya

Buat file baru dengan urutan angka di depan, misalnya `002_add_kolom_catatan.js` atau `002_add_tabel_baru.sql`.

### Contoh 1: File `.js` (Direkomendasikan — paling aman untuk MariaDB/MySQL)
```js
module.exports = {
    async up({ db, helpers }) {
        // 1. Tambah tabel baru (aman jika sudah ada)
        await helpers.ensureTable(`
            CREATE TABLE IF NOT EXISTS promo_diskon (
                id INT AUTO_INCREMENT PRIMARY KEY,
                nama VARCHAR(150) NOT NULL,
                potongan DECIMAL(15,2) DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // 2. Tambah kolom baru (otomatis cek dulu apakah kolom sudah ada)
        await helpers.ensureColumn('products', 'catatan_internal', 'TEXT NULL');

        // 3. Tambah index (otomatis cek dulu apakah index sudah ada)
        await helpers.ensureIndex('products', 'idx_products_catatan', 'catatan_internal(50)');
    }
};
```

### Contoh 2: File `.sql`
```sql
CREATE TABLE IF NOT EXISTS contoh_tabel (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nama VARCHAR(100) NOT NULL
);

ALTER TABLE settings ADD COLUMN contoh_kolom VARCHAR(100) NULL;
```

> **Aturan Keamanan:** Jangan pernah menulis perintah `DROP`, `TRUNCATE`, atau `DELETE` tanpa persetujuan eksplisit agar data production tetap 100% aman saat update.
