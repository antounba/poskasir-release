// File: pos-backend/controllers/whatsappController.js
const db = require('../config/db');
const {
    httpsJsonRequest,
    maskSecret,
    normalizeMenus,
    parseMenus,
    resolveBotReply
} = require('../utils/botAssistant');

const waChatModeMap = new Map();
let lastWebhookDebug = null;

function isTruthyFlag(val) {
    return val === true || val === 1 || String(val || '').trim().toLowerCase() === 'true' || String(val || '').trim() === '1';
}

function parseWebhookBody(req) {
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
        return req.body;
    }
    if (typeof req.rawBody === 'string' && req.rawBody.trim()) {
        try {
            return JSON.parse(req.rawBody);
        } catch {
            // Abaikan
        }
    }
    return {};
}

function normalizePhone62(rawPhone) {
    let digits = String(rawPhone || '').split('@')[0].replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
    else if (digits.startsWith('8')) digits = `62${digits}`;
    return digits;
}

async function ensureWhatsappTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS whatsapp_bot_settings (
            id INT PRIMARY KEY DEFAULT 1,
            enabled TINYINT(1) NOT NULL DEFAULT 0,
            fonnte_token VARCHAR(255) NULL,
            allowed_phones TEXT NULL,
            gemini_api_key VARCHAR(255) NULL,
            menus_json LONGTEXT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    const [rows] = await db.query('SELECT id FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1');
    if (!rows?.length) {
        await db.query('INSERT INTO whatsapp_bot_settings (id, enabled) VALUES (1, 0)');
    }
}

async function resolveEffectiveFonnteToken(cfgToken) {
    const own = String(cfgToken || '').trim();
    if (own) return own;
    try {
        const [rows] = await db.query('SELECT fonnte_token FROM settings LIMIT 1');
        return String(rows?.[0]?.fonnte_token || '').trim();
    } catch {
        return '';
    }
}

async function sendFonnteWhatsApp(fonnteToken, targetPhone, message) {
    const cleanToken = String(fonnteToken || '').trim();
    const cleanTarget = normalizePhone62(targetPhone);
    if (!cleanToken || !cleanTarget) return { status: false, reason: 'Token atau nomor tujuan kosong' };

    const resp = await httpsJsonRequest(
        'https://api.fonnte.com/send',
        'POST',
        {
            target: cleanTarget,
            message: String(message || '').slice(0, 4000)
        },
        { Authorization: cleanToken }
    );
    return resp.data;
}

exports.getSettings = async (req, res) => {
    try {
        await ensureWhatsappTable();
        const [rows] = await db.query('SELECT * FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1');
        const row = rows?.[0] || {};
        const effectiveToken = await resolveEffectiveFonnteToken(row.fonnte_token);
        return res.json({
            success: true,
            data: {
                enabled: Boolean(row.enabled),
                has_fonnte_token: Boolean(row.fonnte_token),
                has_store_fonnte_token: Boolean(!row.fonnte_token && effectiveToken),
                fonnte_token_masked: maskSecret(effectiveToken),
                allowed_phones: row.allowed_phones || '',
                has_gemini_api_key: Boolean(row.gemini_api_key),
                gemini_api_key_masked: maskSecret(row.gemini_api_key),
                menus: parseMenus(row.menus_json),
                last_webhook: lastWebhookDebug
            }
        });
    } catch (error) {
        console.error('Error getWhatsappSettings:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat pengaturan WhatsApp AI.' });
    }
};

exports.saveSettings = async (req, res) => {
    try {
        await ensureWhatsappTable();
        const [rows] = await db.query('SELECT * FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1');
        const current = rows?.[0] || {};

        const enabled = req.body?.enabled ? 1 : 0;
        const allowedPhones = String(req.body?.allowed_phones ?? current.allowed_phones ?? '').trim();
        const newFonnteToken = req.body?.fonnte_token !== undefined && String(req.body.fonnte_token).trim()
            ? String(req.body.fonnte_token).trim()
            : current.fonnte_token;
        const newGeminiKey = req.body?.clear_gemini_key
            ? null
            : (req.body?.gemini_api_key !== undefined && String(req.body.gemini_api_key).trim()
                ? String(req.body.gemini_api_key).trim()
                : current.gemini_api_key);
        const menus = req.body?.menus !== undefined
            ? normalizeMenus(req.body.menus)
            : parseMenus(current.menus_json);

        await db.query(
            `INSERT INTO whatsapp_bot_settings (id, enabled, fonnte_token, allowed_phones, gemini_api_key, menus_json)
             VALUES (1, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                enabled = VALUES(enabled),
                fonnte_token = VALUES(fonnte_token),
                allowed_phones = VALUES(allowed_phones),
                gemini_api_key = VALUES(gemini_api_key),
                menus_json = VALUES(menus_json)`,
            [enabled, newFonnteToken || null, allowedPhones || null, newGeminiKey || null, JSON.stringify(menus)]
        );

        return res.json({
            success: true,
            message: 'Pengaturan & menu dinamis WhatsApp AI (Fonnte) berhasil disimpan!',
            data: { menus }
        });
    } catch (error) {
        console.error('Error saveWhatsappSettings:', error);
        return res.status(500).json({ success: false, message: `Gagal menyimpan pengaturan WhatsApp AI: ${error.message}` });
    }
};

exports.sendTestMessage = async (req, res) => {
    try {
        await ensureWhatsappTable();
        const [rows] = await db.query('SELECT * FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};
        const token = await resolveEffectiveFonnteToken(cfg.fonnte_token);
        if (!token) {
            return res.status(400).json({
                success: false,
                message: 'Token Fonnte belum diisi (isi di tab ini atau di Pengaturan Toko).'
            });
        }

        const firstPhone = String(cfg.allowed_phones || '')
            .split(',')
            .map((s) => normalizePhone62(s))
            .find(Boolean);
        if (!firstPhone) {
            return res.status(400).json({ success: false, message: 'Isi dulu minimal 1 Nomor WhatsApp di Allowed Nomor WA.' });
        }

        const fonnteResp = await sendFonnteWhatsApp(
            token,
            firstPhone,
            '*Tes Koneksi POS Kasir (WhatsApp AI)*\nBot WhatsApp Fonnte berhasil terhubung ke server POS Anda.\nBalas *menu* untuk melihat daftar perintah.'
        );
        if (!fonnteResp?.status) {
            return res.status(400).json({
                success: false,
                message: fonnteResp?.reason || fonnteResp?.message || 'Gagal mengirim pesan tes WhatsApp via Fonnte.'
            });
        }

        return res.json({ success: true, message: `Pesan tes WhatsApp terkirim ke ${firstPhone}!` });
    } catch (error) {
        console.error('Error sendWhatsappTest:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal mengirim pesan tes WhatsApp.' });
    }
};

exports.handleWebhook = async (req, res) => {
    try {
        const body = parseWebhookBody(req);
        const rawSender = String(body?.sender || body?.pengirim || body?.from || '').trim();
        const text = String(body?.message || body?.pesan || body?.text || '').trim();
        const isGroup = rawSender.includes('@g.us') || isTruthyFlag(body?.isGroup) || Boolean(String(body?.member || '').trim());
        const isFromMe = isTruthyFlag(body?.fromMe);
        const senderPhone = normalizePhone62(rawSender);

        lastWebhookDebug = {
            receivedAt: new Date().toISOString(),
            rawSender,
            senderPhone,
            text: text.slice(0, 120),
            isGroup,
            isFromMe,
            status: 'received',
            detail: ''
        };

        await ensureWhatsappTable();
        const [rows] = await db.query('SELECT * FROM whatsapp_bot_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};
        if (!cfg.enabled) {
            lastWebhookDebug.status = 'ignored';
            lastWebhookDebug.detail = 'Bot WhatsApp dalam status nonaktif (centang Aktifkan Bot WhatsApp).';
            return res.json({ status: true });
        }

        // Abaikan pesan grup, kosong, atau echo dari perangkat sendiri
        if (!rawSender || !text || isGroup || isFromMe) {
            lastWebhookDebug.status = 'ignored';
            lastWebhookDebug.detail = isGroup ? 'Pesan grup diabaikan' : isFromMe ? 'Pesan fromMe diabaikan' : 'Pengirim atau isi pesan kosong';
            return res.json({ status: true });
        }

        if (!senderPhone) {
            lastWebhookDebug.status = 'ignored';
            lastWebhookDebug.detail = 'Nomor pengirim tidak valid';
            return res.json({ status: true });
        }

        const allowedList = String(cfg.allowed_phones || '')
            .split(',')
            .map((s) => normalizePhone62(s))
            .filter(Boolean);

        // Keamanan: jika whitelist sudah diisi, abaikan diam-diam nomor asing agar pelanggan tidak terganggu balasan bot internal
        if (allowedList.length > 0 && !allowedList.includes(senderPhone)) {
            lastWebhookDebug.status = 'blocked_whitelist';
            lastWebhookDebug.detail = `Nomor ${senderPhone} tidak ada di Allowed Nomor WA (${allowedList.join(', ')})`;
            return res.json({ status: true });
        }

        const token = await resolveEffectiveFonnteToken(cfg.fonnte_token);
        if (!token) {
            lastWebhookDebug.status = 'error';
            lastWebhookDebug.detail = 'Token Fonnte kosong';
            return res.json({ status: true });
        }

        const menus = parseMenus(cfg.menus_json);
        const replyText = await resolveBotReply({
            text,
            senderKey: senderPhone,
            menus,
            geminiApiKey: cfg.gemini_api_key,
            chatModeMap: waChatModeMap,
            style: 'wa',
            allowNumericPick: true,
            idLabel: 'Nomor WA Anda',
            idValue: senderPhone
        });

        const sendRes = await sendFonnteWhatsApp(token, senderPhone, replyText);
        lastWebhookDebug.status = sendRes?.status ? 'replied' : 'send_failed';
        lastWebhookDebug.detail = sendRes?.status
            ? `Balasan terkirim ke ${senderPhone}`
            : (sendRes?.reason || sendRes?.message || JSON.stringify(sendRes));
        return res.json({ status: true });
    } catch (error) {
        console.error('Error handleWhatsappWebhook:', error);
        if (lastWebhookDebug) {
            lastWebhookDebug.status = 'error';
            lastWebhookDebug.detail = error.message;
        }
        return res.json({ status: true });
    }
};
