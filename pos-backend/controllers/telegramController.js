// File: pos-backend/controllers/telegramController.js
const crypto = require('crypto');
const db = require('../config/db');
const {
    DEFAULT_BOT_MENUS,
    httpsJsonRequest,
    maskSecret,
    escapeHtml,
    normalizeMenus,
    parseMenus,
    resolveBotReply
} = require('../utils/botAssistant');

const chatModeMap = new Map();

async function ensureTelegramTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS telegram_bot_settings (
            id INT PRIMARY KEY DEFAULT 1,
            enabled TINYINT(1) NOT NULL DEFAULT 0,
            bot_token VARCHAR(255) NULL,
            allowed_chat_ids TEXT NULL,
            gemini_api_key VARCHAR(255) NULL,
            webhook_secret VARCHAR(120) NULL,
            menus_json LONGTEXT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    const [colRows] = await db.query(
        `SELECT 1 FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'telegram_bot_settings' AND COLUMN_NAME = 'menus_json' LIMIT 1`
    );
    if (!colRows?.length) {
        await db.query('ALTER TABLE telegram_bot_settings ADD COLUMN `menus_json` LONGTEXT NULL').catch(() => {});
    }

    const [rows] = await db.query('SELECT id, webhook_secret FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
    if (!rows?.length) {
        const secret = `tg_${crypto.randomBytes(16).toString('hex')}`;
        await db.query(
            'INSERT INTO telegram_bot_settings (id, enabled, webhook_secret) VALUES (1, 0, ?)',
            [secret]
        );
    } else if (!rows[0].webhook_secret) {
        const secret = `tg_${crypto.randomBytes(16).toString('hex')}`;
        await db.query('UPDATE telegram_bot_settings SET webhook_secret = ? WHERE id = 1', [secret]);
    }
}

function buildReplyKeyboard(menus) {
    const active = normalizeMenus(menus).filter((m) => m.enabled);
    const rows = [];
    for (let i = 0; i < active.length; i += 2) {
        const pair = [{ text: active[i].label }];
        if (active[i + 1]) pair.push({ text: active[i + 1].label });
        rows.push(pair);
    }
    return {
        keyboard: rows.length ? rows : [[{ text: '📋 Menu' }]],
        resize_keyboard: true,
        is_persistent: true
    };
}

async function syncTelegramCommands(botToken, menus) {
    const cleanToken = String(botToken || '').replace(/\s+/g, '');
    if (!cleanToken) return { ok: false };
    const active = normalizeMenus(menus).filter((m) => m.enabled && m.command);
    const seen = new Set();
    const commands = [];
    for (const m of active) {
        if (seen.has(m.command)) continue;
        seen.add(m.command);
        commands.push({
            command: m.command,
            description: (m.description || m.label).slice(0, 250)
        });
    }
    if (!seen.has('menu')) {
        commands.unshift({ command: 'menu', description: 'Tampilkan tombol menu cepat' });
    }
    const resp = await httpsJsonRequest(
        `https://api.telegram.org/bot${cleanToken}/setMyCommands`,
        'POST',
        { commands: commands.slice(0, 100) }
    );
    return resp.data;
}

async function sendTelegramMessage(botToken, chatId, text, menus = DEFAULT_BOT_MENUS) {
    const cleanToken = String(botToken || '').replace(/\s+/g, '');
    if (!cleanToken || !chatId) return { ok: false };
    const resp = await httpsJsonRequest(
        `https://api.telegram.org/bot${cleanToken}/sendMessage`,
        'POST',
        {
            chat_id: chatId,
            text: String(text || '').slice(0, 4000),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
            reply_markup: buildReplyKeyboard(menus)
        }
    );
    return resp.data;
}

exports.getSettings = async (req, res) => {
    try {
        await ensureTelegramTable();
        const [rows] = await db.query('SELECT * FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
        const row = rows?.[0] || {};
        return res.json({
            success: true,
            data: {
                enabled: Boolean(row.enabled),
                has_bot_token: Boolean(row.bot_token),
                bot_token_masked: maskSecret(row.bot_token),
                allowed_chat_ids: row.allowed_chat_ids || '',
                has_gemini_api_key: Boolean(row.gemini_api_key),
                gemini_api_key_masked: maskSecret(row.gemini_api_key),
                webhook_secret: row.webhook_secret || '',
                menus: parseMenus(row.menus_json)
            }
        });
    } catch (error) {
        console.error('Error getTelegramSettings:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat pengaturan Telegram.' });
    }
};

exports.saveSettings = async (req, res) => {
    try {
        await ensureTelegramTable();
        const [rows] = await db.query('SELECT * FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
        const current = rows?.[0] || {};

        const enabled = req.body?.enabled ? 1 : 0;
        const allowedChatIds = String(req.body?.allowed_chat_ids ?? current.allowed_chat_ids ?? '').trim();
        const newBotToken = req.body?.bot_token !== undefined && String(req.body.bot_token).trim()
            ? String(req.body.bot_token).replace(/\s+/g, '')
            : current.bot_token;
        const newGeminiKey = req.body?.clear_gemini_key
            ? null
            : (req.body?.gemini_api_key !== undefined && String(req.body.gemini_api_key).trim()
                ? String(req.body.gemini_api_key).trim()
                : current.gemini_api_key);
        const menus = req.body?.menus !== undefined
            ? normalizeMenus(req.body.menus)
            : parseMenus(current.menus_json);

        await db.query(
            `UPDATE telegram_bot_settings
             SET enabled = ?, bot_token = ?, allowed_chat_ids = ?, gemini_api_key = ?, menus_json = ?
             WHERE id = 1`,
            [enabled, newBotToken || null, allowedChatIds || null, newGeminiKey || null, JSON.stringify(menus)]
        );

        let commandsSynced = false;
        if (newBotToken) {
            const syncRes = await syncTelegramCommands(newBotToken, menus).catch(() => ({ ok: false }));
            commandsSynced = Boolean(syncRes?.ok);
        }

        return res.json({
            success: true,
            message: commandsSynced
                ? 'Pengaturan & menu dinamis Telegram disimpan dan disinkronkan ke Telegram!'
                : 'Pengaturan Telegram Bot & menu dinamis berhasil disimpan!',
            data: { menus, commandsSynced }
        });
    } catch (error) {
        console.error('Error saveTelegramSettings:', error);
        return res.status(500).json({ success: false, message: 'Gagal menyimpan pengaturan Telegram.' });
    }
};

exports.registerWebhook = async (req, res) => {
    try {
        await ensureTelegramTable();
        const [rows] = await db.query('SELECT * FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};
        const rawToken = String(req.body?.bot_token || cfg.bot_token || '').replace(/\s+/g, '');
        if (!rawToken) {
            return res.status(400).json({ success: false, message: 'Simpan dulu Telegram Bot Token.' });
        }
        if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(rawToken)) {
            return res.status(400).json({
                success: false,
                message: 'Format Bot Token Telegram tidak valid. Pastikan menyalin token lengkap dari @BotFather (contoh: 7123456789:AAH...).'
            });
        }
        if (req.body?.bot_token && rawToken !== cfg.bot_token) {
            await db.query('UPDATE telegram_bot_settings SET bot_token = ? WHERE id = 1', [rawToken]);
        }

        const webhookUrl = String(req.body?.webhookUrl || '').trim();
        if (!webhookUrl.startsWith('https://')) {
            return res.status(400).json({ success: false, message: 'URL Webhook Telegram wajib HTTPS.' });
        }

        const tgResp = await httpsJsonRequest(
            `https://api.telegram.org/bot${rawToken}/setWebhook`,
            'POST',
            {
                url: webhookUrl,
                secret_token: cfg.webhook_secret || undefined
            }
        );

        if (!tgResp.data?.ok) {
            const desc = String(tgResp.data?.description || '');
            const friendly = /unauthorized/i.test(desc)
                ? 'Bot Token ditolak Telegram (Unauthorized). Pastikan token dari @BotFather benar & belum di-revoke, lalu Simpan Pengaturan.'
                : (desc || 'Gagal mendaftarkan webhook ke Telegram.');
            return res.status(400).json({ success: false, message: friendly });
        }

        const menus = parseMenus(cfg.menus_json);
        await syncTelegramCommands(rawToken, menus).catch(() => {});

        return res.json({
            success: true,
            message: 'Webhook Telegram berhasil didaftarkan!',
            data: tgResp.data
        });
    } catch (error) {
        console.error('Error registerTelegramWebhook:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal mendaftarkan webhook Telegram.' });
    }
};

exports.sendTestMessage = async (req, res) => {
    try {
        await ensureTelegramTable();
        const [rows] = await db.query('SELECT * FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};
        if (!cfg.bot_token) {
            return res.status(400).json({ success: false, message: 'Bot Token belum diisi.' });
        }
        const firstChatId = String(cfg.allowed_chat_ids || '')
            .split(',')
            .map((s) => s.trim())
            .find(Boolean);
        if (!firstChatId) {
            return res.status(400).json({ success: false, message: 'Isi dulu minimal 1 Allowed Chat ID.' });
        }

        const menus = parseMenus(cfg.menus_json);
        const tgResp = await sendTelegramMessage(
            cfg.bot_token,
            firstChatId,
            '<b>Tes Koneksi POS Kasir</b>\nBot Telegram berhasil terhubung ke server POS Anda.',
            menus
        );
        if (!tgResp?.ok) {
            return res.status(400).json({
                success: false,
                message: tgResp?.description || 'Gagal mengirim pesan tes ke Telegram.'
            });
        }

        return res.json({ success: true, message: `Pesan tes terkirim ke Chat ID ${firstChatId}!` });
    } catch (error) {
        console.error('Error sendTelegramTest:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal mengirim pesan tes.' });
    }
};

exports.handleWebhook = async (req, res) => {
    try {
        await ensureTelegramTable();
        const [rows] = await db.query('SELECT * FROM telegram_bot_settings WHERE id = 1 LIMIT 1');
        const cfg = rows?.[0] || {};

        if (cfg.webhook_secret) {
            const headerSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
            if (headerSecret !== cfg.webhook_secret) {
                return res.status(401).json({ ok: false, message: 'Unauthorized Telegram webhook' });
            }
        }

        const msg = req.body?.message || req.body?.edited_message;
        const chatId = msg?.chat?.id ? String(msg.chat.id) : '';
        const text = String(msg?.text || '').trim();

        if (!chatId || !text || !cfg.bot_token || !cfg.enabled) {
            return res.json({ ok: true });
        }

        const allowedList = String(cfg.allowed_chat_ids || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const menus = parseMenus(cfg.menus_json);

        if (allowedList.length > 0 && !allowedList.includes(chatId)) {
            await sendTelegramMessage(
                cfg.bot_token,
                chatId,
                `Akses ditolak. Chat ID Anda (<code>${escapeHtml(chatId)}</code>) belum terdaftar di pengaturan POS.`,
                menus
            );
            return res.json({ ok: true });
        }

        const replyText = await resolveBotReply({
            text,
            senderKey: chatId,
            menus,
            geminiApiKey: cfg.gemini_api_key,
            chatModeMap,
            style: 'html',
            allowNumericPick: false,
            idLabel: 'Chat ID Anda',
            idValue: chatId
        });

        await sendTelegramMessage(cfg.bot_token, chatId, replyText, menus);
        return res.json({ ok: true });
    } catch (error) {
        console.error('Error handleTelegramWebhook:', error);
        return res.json({ ok: true });
    }
};
