// File: pos-backend/migrations/001_init_update_and_core_schema.js
// Migrasi baseline: memastikan tabel app_update_config memiliki kolom tracking migrasi
// dan nilai default mengarah ke repo rilis resmi antounba/poskasir-release.

const DEFAULT_RELEASE_REPO = 'antounba/poskasir-release';
const DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json';

module.exports = {
    async up({ db, helpers }) {
        await helpers.ensureTable(`
            CREATE TABLE IF NOT EXISTS app_update_config (
                id INT PRIMARY KEY DEFAULT 1,
                manifest_url VARCHAR(500) NULL,
                github_repo VARCHAR(200) NULL,
                frontend_dist_path VARCHAR(500) NULL,
                last_updated_at DATETIME NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);

        await helpers.ensureColumn('app_update_config', 'last_migration', 'VARCHAR(255) NULL AFTER last_updated_at');

        const [rows] = await db.query('SELECT id, manifest_url, github_repo FROM app_update_config WHERE id = 1 LIMIT 1');
        if (!rows.length) {
            await db.query(
                'INSERT INTO app_update_config (id, manifest_url, github_repo) VALUES (1, ?, ?)',
                [DEFAULT_MANIFEST_URL, DEFAULT_RELEASE_REPO]
            );
        } else {
            const current = rows[0];
            if (!String(current.manifest_url || '').trim() && !String(current.github_repo || '').trim()) {
                await db.query(
                    'UPDATE app_update_config SET manifest_url = ?, github_repo = ? WHERE id = 1',
                    [DEFAULT_MANIFEST_URL, DEFAULT_RELEASE_REPO]
                );
            }
        }
    }
};
