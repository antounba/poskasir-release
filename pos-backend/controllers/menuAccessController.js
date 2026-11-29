const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const configPath = path.join(__dirname, '../data/menu-access.json');
const defaults = {
    pos: { enabled: true, requireAdminPassword: false },
    riwayat: { enabled: true, requireAdminPassword: false },
    cashbon: { enabled: true, requireAdminPassword: false },
    qris_tarik: { enabled: true, requireAdminPassword: false },
    barcode: { enabled: true, requireAdminPassword: true },
    master: { enabled: true, requireAdminPassword: true },
    pembelian: { enabled: true, requireAdminPassword: true },
    opname: { enabled: true, requireAdminPassword: true },
    laporan: { enabled: true, requireAdminPassword: true },
    receipt_designer: { enabled: true, requireAdminPassword: true },
    setting: { enabled: true, requireAdminPassword: true },
    'master.barang': { enabled: true, requireAdminPassword: true },
    'master.kategori': { enabled: true, requireAdminPassword: true },
    'master.satuan': { enabled: true, requireAdminPassword: true },
    'master.pelanggan': { enabled: true, requireAdminPassword: true },
    'master.deposit': { enabled: true, requireAdminPassword: true },
    'master.supplier': { enabled: true, requireAdminPassword: true }
};

const normalizeConfig = (input = {}) => Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
        const saved = input[key] || {};
        return [key, {
            enabled: saved.enabled !== false,
            requireAdminPassword: typeof saved.requireAdminPassword === 'boolean'
                ? saved.requireAdminPassword
                : fallback.requireAdminPassword
        }];
    })
);

const readConfig = async () => {
    try {
        return normalizeConfig(JSON.parse(await fs.readFile(configPath, 'utf8')));
    } catch (error) {
        if (error.code === 'ENOENT') return normalizeConfig();
        throw error;
    }
};

exports.getMenuAccess = async (req, res) => {
    try {
        return res.json({ success: true, data: await readConfig() });
    } catch (error) {
        console.error('Gagal membaca konfigurasi akses menu:', error);
        return res.status(500).json({ success: false, message: 'Konfigurasi akses menu tidak dapat dibaca.' });
    }
};

exports.saveMenuAccess = async (req, res) => {
    let temporaryPath;
    try {
        if (!req.body?.data || typeof req.body.data !== 'object' || Array.isArray(req.body.data)) {
            return res.status(400).json({ success: false, message: 'Data konfigurasi menu tidak valid.' });
        }
        const config = normalizeConfig(req.body?.data);
        await fs.mkdir(path.dirname(configPath), { recursive: true });
        temporaryPath = `${configPath}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
        await fs.writeFile(temporaryPath, JSON.stringify(config, null, 2), 'utf8');
        await fs.rename(temporaryPath, configPath);
        return res.json({ success: true, message: 'Konfigurasi akses menu tersimpan.', data: config });
    } catch (error) {
        if (temporaryPath) {
            try {
                await fs.unlink(temporaryPath);
            } catch (cleanupError) {
                if (cleanupError.code !== 'ENOENT') console.error('Gagal membersihkan file konfigurasi sementara:', cleanupError);
            }
        }
        console.error('Gagal menyimpan konfigurasi akses menu:', error);
        return res.status(500).json({ success: false, message: 'Konfigurasi akses menu gagal disimpan.' });
    }
};
