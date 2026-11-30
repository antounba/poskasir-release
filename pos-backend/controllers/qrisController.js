// File: pos-backend/controllers/qrisController.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../config/db');

const sseClients = new Set();

async function ensureQrisTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS qris_accounts (
            id INT AUTO_INCREMENT PRIMARY KEY,
            nama VARCHAR(120) NOT NULL,
            provider VARCHAR(60) NOT NULL DEFAULT 'QRIS',
            image_path VARCHAR(255) NULL,
            qris_payload TEXT NULL,
            is_default TINYINT(1) NOT NULL DEFAULT 0,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    const [qrisRealtimeCol] = await db.query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qris_accounts' AND COLUMN_NAME = 'is_realtime' LIMIT 1`
    );
    if (!qrisRealtimeCol?.length) {
        await db.query('ALTER TABLE qris_accounts ADD COLUMN `is_realtime` TINYINT(1) NOT NULL DEFAULT 0').catch(() => {});
        await db.query("UPDATE qris_accounts SET is_realtime = 1 WHERE UPPER(provider) = 'DANA'").catch(() => {});
    }
    const [qrisLimitCol] = await db.query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qris_accounts' AND COLUMN_NAME = 'limit_tarik' LIMIT 1`
    );
    if (!qrisLimitCol?.length) {
        await db.query('ALTER TABLE qris_accounts ADD COLUMN `limit_tarik` DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER `is_realtime`').catch(() => {});
        await db.query("UPDATE qris_accounts SET limit_tarik = 5000000 WHERE UPPER(provider) IN ('BRI', 'BRIS') AND limit_tarik = 0").catch(() => {});
    }

    await db.query(`
        CREATE TABLE IF NOT EXISTS qris_notif_settings (
            id INT PRIMARY KEY DEFAULT 1,
            sound_enabled TINYINT(1) NOT NULL DEFAULT 1,
            trigger_mode VARCHAR(30) NOT NULL DEFAULT 'both',
            webhook_token VARCHAR(120) NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    const [rows] = await db.query('SELECT id FROM qris_notif_settings WHERE id = 1 LIMIT 1');
    if (!rows?.length) {
        const defaultToken = `qris_${crypto.randomBytes(12).toString('hex')}`;
        await db.query(
            'INSERT INTO qris_notif_settings (id, sound_enabled, trigger_mode, webhook_token) VALUES (1, 1, ?, ?)',
            ['both', defaultToken]
        );
    }

    const extraCols = {
        dana_public_key: 'TEXT NULL',
        dana_partner_id: 'VARCHAR(120) NULL',
        dana_auto_complete: 'TINYINT(1) NOT NULL DEFAULT 1'
    };
    for (const [col, def] of Object.entries(extraCols)) {
        const [colRows] = await db.query(
            `SELECT 1 FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'qris_notif_settings' AND COLUMN_NAME = ? LIMIT 1`,
            [col]
        );
        if (!colRows?.length) {
            await db.query(`ALTER TABLE qris_notif_settings ADD COLUMN \`${col}\` ${def}`).catch(() => {});
        }
    }

    await db.query(`
        CREATE TABLE IF NOT EXISTS qris_dana_notifications (
            id INT AUTO_INCREMENT PRIMARY KEY,
            original_reference_no VARCHAR(100) NULL,
            original_partner_reference_no VARCHAR(100) NULL,
            latest_transaction_status VARCHAR(10) NOT NULL,
            transaction_status_desc VARCHAR(120) NULL,
            amount DECIMAL(15,2) NOT NULL DEFAULT 0,
            currency VARCHAR(10) NOT NULL DEFAULT 'IDR',
            raw_payload TEXT NULL,
            verified_signature TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_dana_ref (original_reference_no, latest_transaction_status)
        )
    `);
    await db.query(`
        CREATE TABLE IF NOT EXISTS qris_tarik_history (
            id INT AUTO_INCREMENT PRIMARY KEY,
            kode_transaksi VARCHAR(40) NOT NULL UNIQUE,
            qris_account_id INT NULL,
            qris_nama VARCHAR(120) NOT NULL DEFAULT 'QRIS',
            qris_provider VARCHAR(60) NOT NULL DEFAULT 'QRIS',
            nominal DECIMAL(15,2) NOT NULL DEFAULT 0,
            biaya_admin DECIMAL(15,2) NOT NULL DEFAULT 0,
            total_terima DECIMAL(15,2) NOT NULL DEFAULT 0,
            nama_pelanggan VARCHAR(120) NULL,
            no_wa VARCHAR(30) NULL,
            catatan TEXT NULL,
            kasir_nama VARCHAR(100) NULL,
            status VARCHAR(30) NOT NULL DEFAULT 'SELESAI',
            wa_sent TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

exports.ensureQrisTable = ensureQrisTable;

exports.getAllQris = async (req, res) => {
    try {
        await ensureQrisTable();
        const onlyActive = String(req.query?.active || '') === '1';
        const sql = onlyActive
            ? 'SELECT * FROM qris_accounts WHERE is_active = 1 ORDER BY is_default DESC, id ASC'
            : 'SELECT * FROM qris_accounts ORDER BY is_default DESC, id ASC';
        const [rows] = await db.query(sql);
        return res.json({ success: true, data: rows });
    } catch (error) {
        console.error('Error getAllQris:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat data QRIS.' });
    }
};

exports.createQris = async (req, res) => {
    try {
        await ensureQrisTable();
        const nama = String(req.body?.nama || '').trim();
        const provider = String(req.body?.provider || 'QRIS').trim();
        const qrisPayload = String(req.body?.qris_payload || '').trim() || null;
        const isDefault = req.body?.is_default === '1' || req.body?.is_default === true || req.body?.is_default === 1 ? 1 : 0;
        const isActive = req.body?.is_active === '0' || req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;
        const isRealtime = req.body?.is_realtime !== undefined
            ? (req.body.is_realtime === '1' || req.body.is_realtime === true || req.body.is_realtime === 1 ? 1 : 0)
            : (provider.toUpperCase() === 'DANA' ? 1 : 0);
        const limitTarik = req.body?.limit_tarik !== undefined && req.body?.limit_tarik !== ''
            ? Math.max(0, Number(String(req.body.limit_tarik).replace(/\D/g, '')) || 0)
            : (['BRI', 'BRIS'].includes(provider.toUpperCase()) ? 5000000 : 0);

        if (!nama) {
            return res.status(400).json({ success: false, message: 'Nama akun QRIS wajib diisi.' });
        }

        const imagePath = req.file ? `/uploads/qris/${req.file.filename}` : null;
        if (!imagePath && !qrisPayload) {
            return res.status(400).json({ success: false, message: 'Unggah gambar QRIS atau masukkan string payload QRIS.' });
        }

        if (isDefault) {
            await db.query('UPDATE qris_accounts SET is_default = 0');
        } else {
            const [cntRows] = await db.query('SELECT COUNT(*) AS cnt FROM qris_accounts');
            if ((cntRows?.[0]?.cnt || 0) === 0) {
                // QRIS pertama otomatis jadi default
            }
        }

        const [existingCnt] = await db.query('SELECT COUNT(*) AS cnt FROM qris_accounts');
        const effectiveDefault = isDefault || (existingCnt?.[0]?.cnt || 0) === 0 ? 1 : 0;

        const [result] = await db.query(
            `INSERT INTO qris_accounts (nama, provider, image_path, qris_payload, is_default, is_active, is_realtime, limit_tarik)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [nama, provider, imagePath, qrisPayload, effectiveDefault, isActive, isRealtime, limitTarik]
        );
        const [created] = await db.query('SELECT * FROM qris_accounts WHERE id = ? LIMIT 1', [result.insertId]);
        return res.status(201).json({ success: true, message: 'QRIS berhasil ditambahkan.', data: created[0] });
    } catch (error) {
        console.error('Error createQris:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal menyimpan QRIS.' });
    }
};

exports.updateQris = async (req, res) => {
    try {
        await ensureQrisTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ success: false, message: 'ID QRIS tidak valid.' });

        const [rows] = await db.query('SELECT * FROM qris_accounts WHERE id = ? LIMIT 1', [id]);
        const current = rows?.[0];
        if (!current) return res.status(404).json({ success: false, message: 'Data QRIS tidak ditemukan.' });

        const nama = req.body?.nama !== undefined ? String(req.body.nama).trim() : current.nama;
        const provider = req.body?.provider !== undefined ? String(req.body.provider).trim() : current.provider;
        const qrisPayload = req.body?.qris_payload !== undefined
            ? (String(req.body.qris_payload || '').trim() || null)
            : current.qris_payload;
        const isActive = req.body?.is_active !== undefined
            ? (req.body.is_active === '0' || req.body.is_active === false || req.body.is_active === 0 ? 0 : 1)
            : current.is_active;
        const isDefault = req.body?.is_default !== undefined
            ? (req.body.is_default === '1' || req.body.is_default === true || req.body.is_default === 1 ? 1 : 0)
            : current.is_default;
        const isRealtime = req.body?.is_realtime !== undefined
            ? (req.body.is_realtime === '1' || req.body.is_realtime === true || req.body.is_realtime === 1 ? 1 : 0)
            : (current.is_realtime ? 1 : 0);
        const limitTarik = req.body?.limit_tarik !== undefined
            ? Math.max(0, Number(String(req.body.limit_tarik).replace(/\D/g, '')) || 0)
            : Number(current.limit_tarik || 0);

        let imagePath = current.image_path;
        if (req.file) {
            imagePath = `/uploads/qris/${req.file.filename}`;
            if (current.image_path) {
                const oldFile = path.join(__dirname, '..', current.image_path.replace(/^\/+/, ''));
                if (fs.existsSync(oldFile)) fs.unlink(oldFile, () => {});
            }
        }

        if (isDefault) {
            await db.query('UPDATE qris_accounts SET is_default = 0');
        }

        await db.query(
            `UPDATE qris_accounts SET nama = ?, provider = ?, image_path = ?, qris_payload = ?, is_default = ?, is_active = ?, is_realtime = ?, limit_tarik = ? WHERE id = ?`,
            [nama || current.nama, provider || 'QRIS', imagePath, qrisPayload, isDefault, isActive, isRealtime, limitTarik, id]
        );
        const [updated] = await db.query('SELECT * FROM qris_accounts WHERE id = ? LIMIT 1', [id]);
        return res.json({ success: true, message: 'Data QRIS diperbarui.', data: updated[0] });
    } catch (error) {
        console.error('Error updateQris:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal memperbarui QRIS.' });
    }
};

exports.setDefaultQris = async (req, res) => {
    try {
        await ensureQrisTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ success: false, message: 'ID QRIS tidak valid.' });
        await db.query('UPDATE qris_accounts SET is_default = 0');
        await db.query('UPDATE qris_accounts SET is_default = 1, is_active = 1 WHERE id = ?', [id]);
        return res.json({ success: true, message: 'QRIS default berhasil diubah.' });
    } catch (error) {
        console.error('Error setDefaultQris:', error);
        return res.status(500).json({ success: false, message: 'Gagal mengubah QRIS default.' });
    }
};

exports.deleteQris = async (req, res) => {
    try {
        await ensureQrisTable();
        const id = parseInt(req.params.id, 10);
        if (!id) return res.status(400).json({ success: false, message: 'ID QRIS tidak valid.' });
        const [rows] = await db.query('SELECT image_path FROM qris_accounts WHERE id = ? LIMIT 1', [id]);
        const oldPath = rows?.[0]?.image_path;
        await db.query('DELETE FROM qris_accounts WHERE id = ?', [id]);
        if (oldPath) {
            const fullOld = path.join(__dirname, '..', oldPath.replace(/^\/+/, ''));
            if (fs.existsSync(fullOld)) fs.unlink(fullOld, () => {});
        }
        return res.json({ success: true, message: 'QRIS berhasil dihapus.' });
    } catch (error) {
        console.error('Error deleteQris:', error);
        return res.status(500).json({ success: false, message: 'Gagal menghapus QRIS.' });
    }
};

exports.getNotifSettings = async (req, res) => {
    try {
        await ensureQrisTable();
        const [rows] = await db.query('SELECT * FROM qris_notif_settings WHERE id = 1 LIMIT 1');
        return res.json({ success: true, data: rows[0] });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Gagal memuat pengaturan notifikasi QRIS.' });
    }
};

exports.saveNotifSettings = async (req, res) => {
    try {
        await ensureQrisTable();
        const soundEnabled = req.body?.sound_enabled === false || req.body?.sound_enabled === 0 || req.body?.sound_enabled === '0' ? 0 : 1;
        const triggerMode = ['pos', 'webhook', 'both'].includes(req.body?.trigger_mode) ? req.body.trigger_mode : 'both';
        const regenerate = Boolean(req.body?.regenerate_token);

        const updates = ['sound_enabled = ?', 'trigger_mode = ?'];
        const params = [soundEnabled, triggerMode];

        if (regenerate) {
            const newToken = `qris_${crypto.randomBytes(12).toString('hex')}`;
            updates.push('webhook_token = ?');
            params.push(newToken);
        }
        if (req.body?.dana_public_key !== undefined) {
            updates.push('dana_public_key = ?');
            params.push(String(req.body.dana_public_key || '').trim() || null);
        }
        if (req.body?.dana_partner_id !== undefined) {
            updates.push('dana_partner_id = ?');
            params.push(String(req.body.dana_partner_id || '').trim() || null);
        }
        if (req.body?.dana_auto_complete !== undefined) {
            const autoComplete = req.body.dana_auto_complete === false || req.body.dana_auto_complete === 0 || req.body.dana_auto_complete === '0' ? 0 : 1;
            updates.push('dana_auto_complete = ?');
            params.push(autoComplete);
        }

        await db.query(`UPDATE qris_notif_settings SET ${updates.join(', ')} WHERE id = 1`, params);

        const [rows] = await db.query('SELECT * FROM qris_notif_settings WHERE id = 1 LIMIT 1');
        return res.json({ success: true, message: 'Pengaturan notifikasi QRIS disimpan.', data: rows[0] });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Gagal menyimpan pengaturan notifikasi QRIS.' });
    }
};

exports.streamQrisNotif = (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
        try {
            res.write(': ping\n\n');
        } catch {
            clearInterval(heartbeat);
            sseClients.delete(res);
        }
    }, 25000);

    req.on('close', () => {
        clearInterval(heartbeat);
        sseClients.delete(res);
    });
};

function parseAmountFromText(rawText) {
    const str = String(rawText || '');
    const match = str.match(/(?:rp\.?\s*|idr\s*)([\d.,]+)/i) || str.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d{4,})\b/);
    if (!match) return 0;
    const digits = match[1].replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/[^\d]/g, '');
    return Number(digits) || 0;
}

function minifyJsonString(str) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < str.length; i += 1) {
        const ch = str[i];
        if (escaped) {
            out += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\' && inString) {
            out += ch;
            escaped = true;
            continue;
        }
        if (ch === '"') {
            inString = !inString;
            out += ch;
            continue;
        }
        if (!inString && /\s/.test(ch)) continue;
        out += ch;
    }
    return out;
}

function normalizePublicKeyPem(publicKeyPem) {
    let pem = String(publicKeyPem || '').replace(/\r\n/g, '\n').trim();
    if (!pem) return '';
    if (!pem.includes('BEGIN PUBLIC KEY')) {
        const cleanB64 = pem.replace(/\s+/g, '');
        const lines = cleanB64.match(/.{1,64}/g) || [cleanB64];
        pem = `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
    }
    return pem;
}

function verifyDanaSnapSignature({ method, relativeUrl, timestamp, signature, body, rawBody, publicKeyPem }) {
    if (!publicKeyPem) return { verified: false, skipped: true };
    if (!signature || !timestamp) return { verified: false, skipped: false };

    const pem = normalizePublicKeyPem(publicKeyPem);
    const bodyCandidates = [];
    if (typeof rawBody === 'string' && rawBody.length > 0) {
        bodyCandidates.push(minifyJsonString(rawBody));
        bodyCandidates.push(rawBody);
    }
    bodyCandidates.push(JSON.stringify(body || {}));

    const uniqueBodies = [...new Set(bodyCandidates)];
    const sigBuf = Buffer.from(String(signature).trim(), 'base64');

    for (const candidateBody of uniqueBodies) {
        const bodyHash = crypto
            .createHash('sha256')
            .update(candidateBody, 'utf8')
            .digest('hex')
            .toLowerCase();
        const stringToSign = `${String(method || 'POST').toUpperCase()}:${relativeUrl}:${bodyHash}:${timestamp}`;
        try {
            const ok = crypto.verify(
                'RSA-SHA256',
                Buffer.from(stringToSign, 'utf8'),
                pem,
                sigBuf
            );
            if (ok) return { verified: true, skipped: false };
        } catch {
            // Coba kandidat berikutnya
        }
    }
    return { verified: false, skipped: false };
}

function broadcastQrisEvent(eventPayload) {
    const sseLine = `data: ${JSON.stringify(eventPayload)}\n\n`;
    for (const client of sseClients) {
        try {
            client.write(sseLine);
        } catch {
            sseClients.delete(client);
        }
    }
}

/**
 * Webhook resmi DANA API v2 / SNAP BI Finish Notify (/v1.0/debit/notify & /api/qris/dana/notify)
 * Status DANA: '00' = Success (Lunas), '01'/'03' = Pending, '05'/'06'/'07' = Cancelled/Failed.
 */
exports.danaNotify = async (req, res) => {
    try {
        await ensureQrisTable();
        const [rows] = await db.query('SELECT * FROM qris_notif_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};

        const publicKey = String(cfg.dana_public_key || process.env.DANA_PUBLIC_KEY || '').trim();
        const signature = String(req.headers['x-signature'] || '').trim();
        const timestamp = String(req.headers['x-timestamp'] || '').trim();
        const relativeUrl = String(req.originalUrl || '/v1.0/debit/notify').split('?')[0];

        const sigCheck = verifyDanaSnapSignature({
            method: req.method,
            relativeUrl,
            timestamp,
            signature,
            body: req.body,
            rawBody: req.rawBody,
            publicKeyPem: publicKey
        });

        if (!sigCheck.skipped && !sigCheck.verified) {
            return res.status(401).json({
                responseCode: '4015600',
                responseMessage: 'Unauthorized Signature'
            });
        }

        const originalReferenceNo = String(req.body?.originalReferenceNo || '').trim() || null;
        const originalPartnerReferenceNo = String(req.body?.originalPartnerReferenceNo || '').trim() || null;
        const latestStatus = String(req.body?.latestTransactionStatus || '00').trim();
        const statusDesc = String(req.body?.transactionStatusDesc || '').trim();
        const amountVal = Math.round(Number(req.body?.amount?.value ?? req.body?.amount ?? 0));
        const currency = String(req.body?.amount?.currency || 'IDR').trim();
        const isPaid = latestStatus === '00';

        let alreadyProcessed = false;
        if (originalReferenceNo) {
            const [existing] = await db.query(
                'SELECT id FROM qris_dana_notifications WHERE original_reference_no = ? AND latest_transaction_status = ? LIMIT 1',
                [originalReferenceNo, latestStatus]
            );
            alreadyProcessed = Boolean(existing?.length);
        }

        if (!alreadyProcessed) {
            await db.query(
                `INSERT IGNORE INTO qris_dana_notifications
                 (original_reference_no, original_partner_reference_no, latest_transaction_status, transaction_status_desc, amount, currency, raw_payload, verified_signature)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    originalReferenceNo,
                    originalPartnerReferenceNo,
                    latestStatus,
                    statusDesc || null,
                    amountVal,
                    currency,
                    JSON.stringify(req.body || {}),
                    sigCheck.verified ? 1 : 0
                ]
            );

            // Jika ada transaksi penjualan dengan no_faktur yang cocok dan status masih Pending/Cashbon, tandai Lunas
            if (isPaid && originalPartnerReferenceNo) {
                await db.query(
                    `UPDATE sales
                     SET status_pembayaran = 'Lunas', jumlah_uang = total_bayar, kembalian = 0
                     WHERE no_faktur = ? AND status_pembayaran != 'Lunas'`,
                    [originalPartnerReferenceNo]
                ).catch(() => {});
            }

            const eventPayload = {
                type: 'qris_incoming',
                source: 'dana_api_v2',
                id: `dana_${Date.now()}`,
                provider: 'DANA',
                amount: amountVal,
                status: latestStatus,
                statusDesc: statusDesc || (isPaid ? 'Success' : 'Pending'),
                isPaid,
                autoComplete: cfg.dana_auto_complete !== 0,
                originalReferenceNo,
                originalPartnerReferenceNo,
                text: isPaid
                    ? `Pembayaran DANA Rp ${amountVal.toLocaleString('id-ID')} LUNAS (${statusDesc || 'Success'})`
                    : `Status DANA ${latestStatus}: ${statusDesc || 'Menunggu pembayaran'}`,
                received_at: new Date().toISOString()
            };

            broadcastQrisEvent(eventPayload);
        }

        return res.status(200).json({
            responseCode: '2005600',
            responseMessage: 'Successful'
        });
    } catch (error) {
        console.error('Error danaNotify:', error);
        return res.status(500).json({
            responseCode: '5005600',
            responseMessage: error.message || 'Internal Server Error'
        });
    }
};

exports.incomingQrisNotif = async (req, res) => {
    try {
        await ensureQrisTable();
        const [rows] = await db.query('SELECT webhook_token, dana_auto_complete FROM qris_notif_settings WHERE id = 1 LIMIT 1');
        const expectedToken = rows?.[0]?.webhook_token;
        const autoComplete = rows?.[0]?.dana_auto_complete !== 0;
        const providedToken = String(req.body?.token || req.query?.token || req.headers['x-webhook-token'] || '').trim();

        if (expectedToken && providedToken !== expectedToken) {
            return res.status(401).json({ success: false, message: 'Token webhook QRIS tidak valid.' });
        }

        const rawText = String(req.body?.text || req.body?.message || req.body?.title || '').trim();
        let amount = Number(req.body?.amount || req.body?.nominal || 0);
        if (!Number.isFinite(amount) || amount <= 0) {
            amount = parseAmountFromText(rawText);
        }

        let provider = String(req.body?.provider || '').trim();
        if (!provider) {
            if (/dana/i.test(rawText)) provider = 'DANA';
            else if (/bri|brimo/i.test(rawText)) provider = 'BRI';
            else if (/bca/i.test(rawText)) provider = 'BCA';
            else if (/mandiri/i.test(rawText)) provider = 'Mandiri';
            else if (/gopay/i.test(rawText)) provider = 'GoPay';
            else provider = 'QRIS';
        }

        const eventPayload = {
            type: 'qris_incoming',
            source: 'webhook',
            id: `qris_${Date.now()}`,
            provider,
            amount: Math.round(amount),
            isPaid: true,
            autoComplete,
            text: rawText || `Pembayaran ${provider} Rp ${Math.round(amount).toLocaleString('id-ID')}`,
            received_at: new Date().toISOString()
        };

        const sseLine = `data: ${JSON.stringify(eventPayload)}\n\n`;
        for (const client of sseClients) {
            try {
                client.write(sseLine);
            } catch {
                sseClients.delete(client);
            }
        }

        return res.json({
            success: true,
            message: 'Notifikasi QRIS diterima dan disiarkan ke kasir.',
            clientsNotified: sseClients.size,
            data: eventPayload
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message || 'Gagal memproses webhook QRIS.' });
    }
};

exports.getTarikHistory = async (req, res) => {
    try {
        await ensureQrisTable();
        const { startDate, endDate, qris_account_id, search, limit } = req.query || {};
        const conditions = [];
        const params = [];

        if (startDate) {
            conditions.push('DATE(created_at) >= ?');
            params.push(String(startDate).slice(0, 10));
        }
        if (endDate) {
            conditions.push('DATE(created_at) <= ?');
            params.push(String(endDate).slice(0, 10));
        }
        if (qris_account_id) {
            conditions.push('qris_account_id = ?');
            params.push(Number(qris_account_id));
        }
        if (search && String(search).trim()) {
            const kw = `%${String(search).trim()}%`;
            conditions.push('(kode_transaksi LIKE ? OR qris_nama LIKE ? OR qris_provider LIKE ? OR nama_pelanggan LIKE ? OR no_wa LIKE ? OR catatan LIKE ?)');
            params.push(kw, kw, kw, kw, kw, kw);
        }

        const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        const rowLimit = Math.min(500, Math.max(10, Number(limit) || 200));

        const [rows] = await db.query(
            `SELECT * FROM qris_tarik_history ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`,
            [...params, rowLimit]
        );

        const [summaryRows] = await db.query(
            `SELECT
                COUNT(*) AS total_transaksi,
                COALESCE(SUM(nominal), 0) AS total_nominal,
                COALESCE(SUM(biaya_admin), 0) AS total_biaya_admin,
                COALESCE(SUM(total_terima), 0) AS total_terima
             FROM qris_tarik_history ${whereSql}`,
            params
        );

        const [todayRows] = await db.query(
            `SELECT
                COUNT(*) AS today_count,
                COALESCE(SUM(nominal), 0) AS today_nominal,
                COALESCE(SUM(biaya_admin), 0) AS today_admin
             FROM qris_tarik_history
             WHERE DATE(created_at) = CURDATE()`
        );

        return res.json({
            success: true,
            data: rows,
            summary: {
                ...(summaryRows?.[0] || { total_transaksi: 0, total_nominal: 0, total_biaya_admin: 0, total_terima: 0 }),
                ...(todayRows?.[0] || { today_count: 0, today_nominal: 0, today_admin: 0 })
            }
        });
    } catch (error) {
        console.error('Error getTarikHistory:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat riwayat tarik QRIS.' });
    }
};

exports.createTarikHistory = async (req, res) => {
    try {
        await ensureQrisTable();
        const nominal = Number(req.body?.nominal || 0);
        const biayaAdmin = Math.max(0, Number(req.body?.biaya_admin || 0));
        if (!Number.isFinite(nominal) || nominal <= 0) {
            return res.status(400).json({ success: false, message: 'Nominal tarik QRIS harus lebih dari 0.' });
        }

        const qrisAccountId = req.body?.qris_account_id ? Number(req.body.qris_account_id) : null;
        let qrisNama = String(req.body?.qris_nama || '').trim();
        let qrisProvider = String(req.body?.qris_provider || '').trim();

        if (qrisAccountId && (!qrisNama || !qrisProvider)) {
            const [accRows] = await db.query('SELECT nama, provider FROM qris_accounts WHERE id = ? LIMIT 1', [qrisAccountId]);
            if (accRows?.[0]) {
                qrisNama = qrisNama || accRows[0].nama;
                qrisProvider = qrisProvider || accRows[0].provider;
            }
        }

        qrisNama = qrisNama || 'QRIS';
        qrisProvider = qrisProvider || 'QRIS';

        const totalTerima = nominal + biayaAdmin;
        const namaPelanggan = String(req.body?.nama_pelanggan || '').trim() || null;
        const noWa = String(req.body?.no_wa || '').trim() || null;
        const catatan = String(req.body?.catatan || '').trim() || null;
        const kasirNama = String(req.body?.kasir_nama || req.user?.name || req.user?.username || 'Kasir').trim();
        const waSent = req.body?.wa_sent ? 1 : 0;

        const now = new Date();
        const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
        const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
        const kodeTransaksi = `TRQ-${ymd}-${rand}`;

        const [result] = await db.query(
            `INSERT INTO qris_tarik_history
             (kode_transaksi, qris_account_id, qris_nama, qris_provider, nominal, biaya_admin, total_terima, nama_pelanggan, no_wa, catatan, kasir_nama, status, wa_sent)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SELESAI', ?)`,
            [kodeTransaksi, qrisAccountId, qrisNama, qrisProvider, nominal, biayaAdmin, totalTerima, namaPelanggan, noWa, catatan, kasirNama, waSent]
        );

        const [created] = await db.query('SELECT * FROM qris_tarik_history WHERE id = ? LIMIT 1', [result.insertId]);
        return res.status(201).json({
            success: true,
            message: 'Transaksi Tarik QRIS berhasil dicatat.',
            data: created?.[0] || { id: result.insertId, kode_transaksi: kodeTransaksi }
        });
    } catch (error) {
        console.error('Error createTarikHistory:', error);
        return res.status(500).json({ success: false, message: 'Gagal menyimpan transaksi tarik QRIS.' });
    }
};

exports.markTarikWaSent = async (req, res) => {
    try {
        await ensureQrisTable();
        const id = Number(req.params.id);
        const noWa = String(req.body?.no_wa || '').trim();
        if (noWa) {
            await db.query('UPDATE qris_tarik_history SET wa_sent = 1, no_wa = ? WHERE id = ?', [noWa, id]);
        } else {
            await db.query('UPDATE qris_tarik_history SET wa_sent = 1 WHERE id = ?', [id]);
        }
        return res.json({ success: true, message: 'Status pengiriman WhatsApp diperbarui.' });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Gagal memperbarui status WhatsApp.' });
    }
};

exports.deleteTarikHistory = async (req, res) => {
    try {
        await ensureQrisTable();
        const id = Number(req.params.id);
        const [result] = await db.query('DELETE FROM qris_tarik_history WHERE id = ?', [id]);
        if (!result.affectedRows) {
            return res.status(404).json({ success: false, message: 'Data riwayat tarik QRIS tidak ditemukan.' });
        }
        return res.json({ success: true, message: 'Riwayat tarik QRIS berhasil dihapus.' });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Gagal menghapus riwayat tarik QRIS.' });
    }
};

exports.getQrisTransactions = async (req, res) => {
    try {
        await ensureQrisTable();
        const { startDate, endDate, source = 'all', search = '', limit } = req.query || {};
        const normalizedSource = String(source || 'all').toLowerCase();
        const kw = String(search || '').trim();
        const rowLimit = Math.min(1000, Math.max(20, Number(limit) || 300));

        const tarikConditions = [];
        const tarikParams = [];
        const posConditions = ["LOWER(COALESCE(s.metode_pembayaran, '')) LIKE '%qris%'"];
        const posParams = [];

        if (startDate) {
            const sDate = String(startDate).slice(0, 10);
            tarikConditions.push('DATE(t.created_at) >= ?');
            tarikParams.push(sDate);
            posConditions.push('DATE(s.created_at) >= ?');
            posParams.push(sDate);
        }
        if (endDate) {
            const eDate = String(endDate).slice(0, 10);
            tarikConditions.push('DATE(t.created_at) <= ?');
            tarikParams.push(eDate);
            posConditions.push('DATE(s.created_at) <= ?');
            posParams.push(eDate);
        }
        if (kw) {
            const like = `%${kw}%`;
            tarikConditions.push('(t.kode_transaksi LIKE ? OR t.qris_nama LIKE ? OR t.qris_provider LIKE ? OR t.nama_pelanggan LIKE ? OR t.no_wa LIKE ? OR t.catatan LIKE ? OR t.kasir_nama LIKE ?)');
            tarikParams.push(like, like, like, like, like, like, like);
            posConditions.push('(s.no_faktur LIKE ? OR s.metode_pembayaran LIKE ? OR COALESCE(c.nama, \'\') LIKE ? OR COALESCE(c.telepon, \'\') LIKE ? OR COALESCE(s.keterangan, \'\') LIKE ? OR COALESCE(u.name, \'\') LIKE ?)');
            posParams.push(like, like, like, like, like, like);
        }

        let tarikRows = [];
        if (normalizedSource === 'all' || normalizedSource === 'tarik') {
            const whereTarik = tarikConditions.length ? `WHERE ${tarikConditions.join(' AND ')}` : '';
            const [rows] = await db.query(
                `SELECT
                    t.id,
                    'TARIK' AS source,
                    'Tarik QRIS' AS sumber_label,
                    t.kode_transaksi,
                    t.qris_account_id,
                    t.qris_nama,
                    t.qris_provider,
                    t.nominal,
                    t.biaya_admin,
                    t.total_terima,
                    COALESCE(t.nama_pelanggan, 'Pelanggan Umum') AS nama_pelanggan,
                    t.no_wa,
                    t.catatan,
                    COALESCE(t.kasir_nama, 'Kasir') AS kasir_nama,
                    t.status,
                    t.wa_sent,
                    t.created_at
                 FROM qris_tarik_history t
                 ${whereTarik}
                 ORDER BY t.created_at DESC, t.id DESC
                 LIMIT ?`,
                [...tarikParams, rowLimit]
            );
            tarikRows = rows || [];
        }

        let posRows = [];
        if (normalizedSource === 'all' || normalizedSource === 'pos') {
            const wherePos = `WHERE ${posConditions.join(' AND ')}`;
            const [rows] = await db.query(
                `SELECT
                    s.id,
                    'POS' AS source,
                    'Pembayaran POS' AS sumber_label,
                    s.no_faktur AS kode_transaksi,
                    NULL AS qris_account_id,
                    s.metode_pembayaran AS qris_nama,
                    'QRIS POS' AS qris_provider,
                    s.total_bayar AS nominal,
                    0 AS biaya_admin,
                    s.total_bayar AS total_terima,
                    COALESCE(c.nama, 'Pelanggan Umum') AS nama_pelanggan,
                    c.telepon AS no_wa,
                    s.keterangan AS catatan,
                    COALESCE(u.name, 'Kasir') AS kasir_nama,
                    COALESCE(s.status_pembayaran, 'Lunas') AS status,
                    0 AS wa_sent,
                    s.created_at
                 FROM sales s
                 LEFT JOIN users u ON s.user_id = u.id
                 LEFT JOIN customers c ON s.customer_id = c.id
                 ${wherePos}
                 ORDER BY s.created_at DESC, s.id DESC
                 LIMIT ?`,
                [...posParams, rowLimit]
            );
            posRows = rows || [];
        }

        const combined = [...tarikRows, ...posRows]
            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
            .slice(0, rowLimit);

        const rekap = {
            total_count: combined.length,
            total_nominal: 0,
            total_biaya_admin: 0,
            total_masuk: 0,
            tarik_count: 0,
            tarik_nominal: 0,
            tarik_admin: 0,
            tarik_total: 0,
            pos_count: 0,
            pos_total: 0,
            by_account: []
        };

        const accountMap = new Map();
        for (const row of combined) {
            const nom = Number(row.nominal || 0);
            const adm = Number(row.biaya_admin || 0);
            const tot = Number(row.total_terima || nom + adm);
            rekap.total_nominal += nom;
            rekap.total_biaya_admin += adm;
            rekap.total_masuk += tot;

            if (row.source === 'TARIK') {
                rekap.tarik_count += 1;
                rekap.tarik_nominal += nom;
                rekap.tarik_admin += adm;
                rekap.tarik_total += tot;
            } else {
                rekap.pos_count += 1;
                rekap.pos_total += tot;
            }

            const key = row.source === 'TARIK'
                ? `TARIK|${row.qris_provider} - ${row.qris_nama}`
                : `POS|${row.qris_nama || 'QRIS'}`;
            const label = row.source === 'TARIK'
                ? `${row.qris_provider} — ${row.qris_nama}`
                : `${row.qris_nama || 'QRIS'} (Kasir POS)`;
            const cur = accountMap.get(key) || {
                label,
                source: row.source,
                count: 0,
                total_nominal: 0,
                total_admin: 0,
                total_masuk: 0
            };
            cur.count += 1;
            cur.total_nominal += nom;
            cur.total_admin += adm;
            cur.total_masuk += tot;
            accountMap.set(key, cur);
        }
        rekap.by_account = Array.from(accountMap.values()).sort((a, b) => b.total_masuk - a.total_masuk);

        return res.json({
            success: true,
            data: combined,
            rekap
        });
    } catch (error) {
        console.error('Error getQrisTransactions:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat riwayat transaksi QRIS.' });
    }
};

function normalizePrivateKeyPem(privateKeyPem) {
    let pem = String(privateKeyPem || '').replace(/\r\n/g, '\n').trim();
    if (!pem) return '';
    if (!pem.includes('BEGIN ') && !pem.includes('PRIVATE KEY')) {
        const cleanB64 = pem.replace(/\s+/g, '');
        const lines = cleanB64.match(/.{1,64}/g) || [cleanB64];
        pem = `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
    }
    return pem;
}

function formatIsoWib(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const utcMs = date.getTime() + 7 * 60 * 60 * 1000;
    const d = new Date(utcMs);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+07:00`;
}

exports.sandboxCreateDanaOrder = async (req, res) => {
    try {
        await ensureQrisTable();
        const [rows] = await db.query('SELECT dana_partner_id FROM qris_notif_settings WHERE id = 1 LIMIT 1');
        const clientId = String(req.body?.clientId || rows?.[0]?.dana_partner_id || '').trim();
        const merchantId = String(req.body?.merchantId || '').trim();
        const privateKeyPem = normalizePrivateKeyPem(req.body?.privateKeyPem);
        const amountNum = Math.max(100, Math.round(Number(req.body?.amount || 1000)));
        const notifyUrl = String(req.body?.notifyUrl || '').trim() || 'https://api-kasir.arscomcopy.com/v1.0/debit/notify';
        const returnUrl = String(req.body?.returnUrl || '').trim() || 'https://kasir.arscomcopy.com';

        if (!clientId) {
            return res.status(400).json({ success: false, message: 'Client ID / X-PARTNER-ID wajib diisi.' });
        }
        if (!merchantId) {
            return res.status(400).json({ success: false, message: 'Merchant ID Sandbox wajib diisi.' });
        }
        if (!privateKeyPem) {
            return res.status(400).json({ success: false, message: 'Merchant Private Key (PEM) Sandbox wajib diisi.' });
        }

        const now = new Date();
        const timestamp = formatIsoWib(now);
        const validUpTo = formatIsoWib(new Date(now.getTime() + 15 * 60 * 1000));
        const partnerReferenceNo = `POSTEST${Date.now()}`;
        const externalId = `${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
        const relativeUrl = '/payment-gateway/v1.0/debit/payment-host-to-host.htm';

        const payload = {
            partnerReferenceNo,
            merchantId,
            amount: {
                value: amountNum.toFixed(2),
                currency: 'IDR'
            },
            validUpTo,
            urlParams: [
                { url: returnUrl, type: 'PAY_RETURN', isDeeplink: 'N' },
                { url: notifyUrl, type: 'NOTIFICATION', isDeeplink: 'N' }
            ],
            additionalInfo: {
                order: {
                    orderTitle: `Uji Sandbox POS Rp ${amountNum}`
                },
                mcc: '5411',
                envInfo: {
                    sourcePlatform: 'IPG',
                    terminalType: 'SYSTEM'
                }
            }
        };

        const bodyJson = JSON.stringify(payload);
        const bodyHash = crypto.createHash('sha256').update(bodyJson, 'utf8').digest('hex').toLowerCase();
        const stringToSign = `POST:${relativeUrl}:${bodyHash}:${timestamp}`;

        let signature;
        try {
            signature = crypto.sign('RSA-SHA256', Buffer.from(stringToSign, 'utf8'), privateKeyPem).toString('base64');
        } catch (signErr) {
            return res.status(400).json({
                success: false,
                message: `Format Merchant Private Key tidak valid: ${signErr.message}`
            });
        }

        const https = require('https');
        const danaResp = await new Promise((resolve, reject) => {
            const request = https.request(
                {
                    hostname: 'api.sandbox.dana.id',
                    port: 443,
                    path: relativeUrl,
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(bodyJson),
                        'X-TIMESTAMP': timestamp,
                        'X-SIGNATURE': signature,
                        'X-PARTNER-ID': clientId,
                        'X-EXTERNAL-ID': externalId,
                        'CHANNEL-ID': '95221'
                    }
                },
                (response) => {
                    let raw = '';
                    response.on('data', (chunk) => { raw += chunk; });
                    response.on('end', () => {
                        try {
                            resolve({ status: response.statusCode, data: JSON.parse(raw || '{}') });
                        } catch {
                            resolve({ status: response.statusCode, data: { raw } });
                        }
                    });
                }
            );
            request.on('error', reject);
            request.write(bodyJson);
            request.end();
        });

        const ok = danaResp.status >= 200 && danaResp.status < 300 && String(danaResp.data?.responseCode || '').startsWith('200');
        return res.status(ok ? 200 : 400).json({
            success: ok,
            message: danaResp.data?.responseMessage || (ok ? 'Order Sandbox DANA berhasil dibuat!' : 'Gagal membuat order Sandbox DANA.'),
            partnerReferenceNo,
            danaStatus: danaResp.status,
            data: danaResp.data
        });
    } catch (error) {
        console.error('Error sandboxCreateDanaOrder:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal menghubungi DANA Sandbox.' });
    }
};
