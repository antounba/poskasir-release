// File: pos-backend/migrations/002_add_qris_limit_tarik.js
// Menambahkan kolom limit_tarik per akun QRIS (default Rp 5.000.000 untuk BRI/BRIS, 0 = tanpa batas).

module.exports = {
    async up({ db, helpers }) {
        const exists = await helpers.tableExists('qris_accounts');
        if (!exists) return;

        const added = await helpers.ensureColumn(
            'qris_accounts',
            'limit_tarik',
            'DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER is_realtime'
        );

        if (added) {
            await db.query(
                "UPDATE qris_accounts SET limit_tarik = 5000000 WHERE UPPER(provider) IN ('BRI', 'BRIS') AND limit_tarik = 0"
            );
        }
    }
};
