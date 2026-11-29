// File: controllers/notaTemplateController.js
const db = require('../config/db');

// Inisialisasi skema tabel nota_template dan kolom settings.fonnte_token
exports.ensureSchemaUpdates = async () => {
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS \`nota_template\` (
                \`id\` int NOT NULL AUTO_INCREMENT,
                \`template_type\` varchar(20) NOT NULL DEFAULT 'thermal',
                \`paper_width\` varchar(20) NOT NULL DEFAULT '58',
                \`paper_size\` varchar(20) NOT NULL DEFAULT 'A4',
                \`settings_json\` longtext NOT NULL,
                \`created_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
                \`updated_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (\`id\`),
                UNIQUE KEY \`uniq_template_type\` (\`template_type\`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
        `);

        // Cek kolom fonnte_token pada tabel settings
        const [settingCols] = await db.query(`SHOW COLUMNS FROM \`settings\` LIKE 'fonnte_token'`);
        if (!settingCols || settingCols.length === 0) {
            await db.query(`ALTER TABLE \`settings\` ADD COLUMN \`fonnte_token\` VARCHAR(255) DEFAULT NULL`);
            console.log('✅ Kolom settings.fonnte_token berhasil ditambahkan ke tabel settings.');
        }

        console.log('✅ Inisialisasi skema nota_template & settings selesai.');
    } catch (err) {
        console.error('⚠️ Inisialisasi skema nota_template/settings gagal:', err.message);
    }
};

exports.getTemplates = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM nota_template');
        const templates = {};
        for (const row of rows) {
            try {
                templates[row.template_type] = JSON.parse(row.settings_json);
                if (row.paper_width) templates[row.template_type].paperWidth = row.paper_width;
                if (row.paper_size) templates[row.template_type].paperSize = row.paper_size;
            } catch {
                templates[row.template_type] = null;
            }
        }

        const resultTemplates = Object.keys(templates).length > 0 ? templates : null;
        return res.json({
            success: true,
            templates: resultTemplates,
            data: resultTemplates
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.saveTemplate = async (req, res) => {
    try {
        const body = req.body || {};
        const { template_type, paper_width, paper_size, settings, thermal, office } = body;

        // Jika dikirim sekaligus thermal dan office
        if (thermal || office) {
            if (thermal) {
                const width = String(thermal.paperWidth || '58').includes('80') ? '80' : '58';
                await db.query(`
                    INSERT INTO nota_template (template_type, paper_width, paper_size, settings_json)
                    VALUES ('thermal', ?, 'auto', ?)
                    ON DUPLICATE KEY UPDATE paper_width = VALUES(paper_width), settings_json = VALUES(settings_json)
                `, [width, JSON.stringify(thermal)]);

                await db.query('UPDATE settings SET paper_size = ? LIMIT 1', [width === '80' ? '80mm' : '58mm']).catch(() => {});
            }

            if (office) {
                const size = office.paperSize || 'A4';
                await db.query(`
                    INSERT INTO nota_template (template_type, paper_width, paper_size, settings_json)
                    VALUES ('office', 'auto', ?, ?)
                    ON DUPLICATE KEY UPDATE paper_size = VALUES(paper_size), settings_json = VALUES(settings_json)
                `, [size, JSON.stringify(office)]);
            }

            return res.json({
                success: true,
                message: 'Desain template struk (thermal & office) berhasil disimpan ke database.'
            });
        }

        // Simpan per template_type
        const type = template_type === 'office' ? 'office' : 'thermal';
        const pWidth = String(paper_width || settings?.paperWidth || '58').includes('80') ? '80' : '58';
        const pSize = paper_size || settings?.paperSize || 'A4';
        const jsonStr = JSON.stringify(settings || {});

        await db.query(`
            INSERT INTO nota_template (template_type, paper_width, paper_size, settings_json)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE paper_width = VALUES(paper_width), paper_size = VALUES(paper_size), settings_json = VALUES(settings_json)
        `, [type, pWidth, pSize, jsonStr]);

        if (type === 'thermal') {
            await db.query('UPDATE settings SET paper_size = ? LIMIT 1', [pWidth === '80' ? '80mm' : '58mm']).catch(() => {});
        }

        return res.json({
            success: true,
            message: `Template ${type} berhasil disimpan ke database.`
        });
    } catch (err) {
        console.error('Error save nota_template:', err);
        return res.status(500).json({ success: false, message: err.message });
    }
};
