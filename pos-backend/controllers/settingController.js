// File: controllers/settingController.js
const db = require('../config/db');

exports.getSettings = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM settings LIMIT 1');
        if (rows[0]) {
            delete rows[0].google_drive_refresh_token;
        }
        res.json({ success: true, data: rows[0] || null });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.updateSettings = async (req, res) => {
    try {
        const [existing] = await db.query('SELECT * FROM settings LIMIT 1');
        const currentSetting = existing[0] || {};

        const body = req.body || {};
        const nama_toko = body.nama_toko !== undefined ? body.nama_toko : (currentSetting.nama_toko || '');
        const alamat_toko = body.alamat_toko !== undefined ? body.alamat_toko : (currentSetting.alamat_toko || '');
        const telepon_toko = body.telepon_toko !== undefined ? body.telepon_toko : (currentSetting.telepon_toko || '');
        const header_struk = body.header_struk !== undefined ? body.header_struk : (currentSetting.header_struk || '');
        const footer_struk = body.footer_struk !== undefined ? body.footer_struk : (currentSetting.footer_struk || '');
        const paper_size = body.paper_size || currentSetting.paper_size || '58mm';
        const auto_print_struk = body.auto_print_struk !== undefined ? body.auto_print_struk : currentSetting.auto_print_struk;
        const min_profit_percent = body.min_profit_percent !== undefined ? Number(body.min_profit_percent) : (Number(currentSetting.min_profit_percent) || 2.00);
        const fonnte_token = body.fonnte_token !== undefined ? String(body.fonnte_token).trim() : (currentSetting.fonnte_token || null);

        let logo_toko = currentSetting.logo_toko || null;
        let stempel_toko = currentSetting.stempel_toko || null;

        if (req.files) {
            if (req.files.logo_toko && req.files.logo_toko[0]) {
                logo_toko = `/uploads/${req.files.logo_toko[0].filename}`;
            }
            if (req.files.stempel_toko && req.files.stempel_toko[0]) {
                stempel_toko = `/uploads/${req.files.stempel_toko[0].filename}`;
            }
        }

        const isAutoPrint = (auto_print_struk === '1' || auto_print_struk === 1 || auto_print_struk === 'true' || auto_print_struk === true) ? 1 : 0;

        if (!existing || existing.length === 0) {
            await db.query(
                `INSERT INTO settings (nama_toko, alamat_toko, telepon_toko, header_struk, footer_struk, paper_size, auto_print_struk, logo_toko, stempel_toko, min_profit_percent, fonnte_token) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [nama_toko, alamat_toko, telepon_toko, header_struk, footer_struk, paper_size, isAutoPrint, logo_toko, stempel_toko, min_profit_percent, fonnte_token]
            );
        } else {
            await db.query(
                `UPDATE settings SET nama_toko=?, alamat_toko=?, telepon_toko=?, header_struk=?, footer_struk=?, paper_size=?, auto_print_struk=?, logo_toko=?, stempel_toko=?, min_profit_percent=?, fonnte_token=? WHERE id=?`,
                [nama_toko, alamat_toko, telepon_toko, header_struk, footer_struk, paper_size, isAutoPrint, logo_toko, stempel_toko, min_profit_percent, fonnte_token, currentSetting.id]
            );
        }

        return res.json({ success: true, message: 'Pengaturan toko berhasil disimpan!' });
    } catch (err) {
        console.error('Error Save Settings:', err.message);
        return res.status(500).json({ success: false, message: err.message });
    }
};