// File: pos-backend/utils/botAssistant.js
const https = require('https');
const db = require('../config/db');

const ALLOWED_ACTIONS = new Set([
    'sales_today',
    'sales_month',
    'qris_today',
    'low_stock',
    'cashbon_list',
    'search_product',
    'find_faktur',
    'custom_text',
    'help'
]);

const DEFAULT_BOT_MENUS = [
    {
        id: 'default_omzet',
        label: '📊 Omzet Hari Ini',
        command: 'omzet',
        description: 'Ringkasan penjualan hari ini',
        keywords: 'omzet, penjualan, pemasukan, rekap',
        action: 'sales_today',
        param: '',
        prompt_text: '',
        enabled: true
    },
    {
        id: 'default_menipis',
        label: '⚠️ Stok Menipis',
        command: 'menipis',
        description: 'Daftar barang stok menipis atau habis',
        keywords: 'menipis, habis, kosong, stok minimal',
        action: 'low_stock',
        param: '',
        prompt_text: '',
        enabled: true
    },
    {
        id: 'default_cashbon',
        label: '💳 Daftar Cashbon',
        command: 'cashbon',
        description: 'Rekap cashbon per pelanggan + total',
        keywords: 'cashbon, kasbon, piutang, hutang, bon',
        action: 'cashbon_list',
        param: '',
        prompt_text: 'Mode Cashbon aktif — ketik nama pelanggan untuk lihat rincian nota-nya.',
        enabled: true
    },
    {
        id: 'default_stok',
        label: '🔍 Cari Barang',
        command: 'stok',
        description: 'Cari stok & harga barang',
        keywords: 'cari barang, stok, harga',
        action: 'search_product',
        param: '',
        prompt_text: 'Silakan ketik langsung nama barang, merek, kode, atau barcode (contoh: kertas a4).',
        enabled: true
    },
    {
        id: 'default_faktur',
        label: '🧾 Cari Faktur',
        command: 'faktur',
        description: 'Cari detail transaksi berdasarkan nomor faktur',
        keywords: 'cari faktur, faktur, nota, invoice',
        action: 'find_faktur',
        param: '',
        prompt_text: 'Silakan ketik nomor faktur yang ingin dicari (contoh: KSR-2611).',
        enabled: true
    },
    {
        id: 'default_menu',
        label: '📋 Menu',
        command: 'menu',
        description: 'Tampilkan daftar menu bantuan',
        keywords: 'menu, help, bantuan',
        action: 'help',
        param: '',
        prompt_text: '',
        enabled: true
    }
];

const aiHistoryMap = new Map();

function httpsJsonRequest(urlString, method = 'GET', bodyObj = null, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(urlString);
        const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
        const headers = { ...extraHeaders };
        if (bodyStr) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(bodyStr);
        }

        const req = https.request(
            {
                hostname: url.hostname,
                port: url.port || 443,
                path: `${url.pathname}${url.search}`,
                method,
                headers
            },
            (res) => {
                let raw = '';
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    try {
                        resolve({ status: res.statusCode, data: JSON.parse(raw || '{}') });
                    } catch {
                        resolve({ status: res.statusCode, data: { raw } });
                    }
                });
            }
        );
        req.on('error', reject);
        req.setTimeout(20000, () => {
            req.destroy(new Error('Request timeout'));
        });
        if (bodyStr) req.write(bodyStr);
        req.end();
    });
}

function maskSecret(val) {
    const str = String(val || '').trim();
    if (!str) return '';
    if (str.length <= 10) return '********';
    return `${str.slice(0, 6)}...${str.slice(-4)}`;
}

function formatRp(num) {
    return `Rp ${Math.round(Number(num || 0)).toLocaleString('id-ID')}`;
}

function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function fmt(style, text, kind = 'b') {
    const raw = String(text ?? '');
    if (style === 'wa') {
        if (kind === 'b') return `*${raw}*`;
        if (kind === 'i') return `_${raw}_`;
        if (kind === 'code') return `\`${raw}\``;
        return raw;
    }
    const esc = escapeHtml(raw);
    if (kind === 'b') return `<b>${esc}</b>`;
    if (kind === 'i') return `<i>${esc}</i>`;
    if (kind === 'code') return `<code>${esc}</code>`;
    return esc;
}

function getLocalYmd(offsetDays = 0) {
    const now = new Date();
    const wibMs = now.getTime() + 7 * 60 * 60 * 1000 + offsetDays * 86400000;
    const d = new Date(wibMs);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function normalizeYmd(input, fallback) {
    const s = String(input || '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function normalizeMenus(rawMenus) {
    if (!Array.isArray(rawMenus) || rawMenus.length === 0) {
        return DEFAULT_BOT_MENUS.map((m) => ({ ...m }));
    }
    const cleaned = [];
    rawMenus.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const label = String(item.label || '').trim();
        if (!label) return;
        const rawCmd = String(item.command || '')
            .trim()
            .toLowerCase()
            .replace(/^\/+/, '')
            .replace(/[^a-z0-9_]/g, '')
            .slice(0, 32);
        const action = ALLOWED_ACTIONS.has(item.action) ? item.action : 'custom_text';
        cleaned.push({
            id: String(item.id || `menu_${idx + 1}`).slice(0, 64),
            label: label.slice(0, 60),
            command: rawCmd,
            description: String(item.description || label).trim().slice(0, 200),
            keywords: String(item.keywords || '').trim().slice(0, 300),
            action,
            param: String(item.param || '').trim().slice(0, 2000),
            prompt_text: String(item.prompt_text || '').trim().slice(0, 500),
            enabled: item.enabled !== false
        });
    });
    return cleaned.length > 0 ? cleaned : DEFAULT_BOT_MENUS.map((m) => ({ ...m }));
}

function parseMenus(menusJson) {
    if (!menusJson) return DEFAULT_BOT_MENUS.map((m) => ({ ...m }));
    try {
        return normalizeMenus(JSON.parse(menusJson));
    } catch {
        return DEFAULT_BOT_MENUS.map((m) => ({ ...m }));
    }
}

function cleanProductKeyword(raw) {
    const stopWords = new Set([
        'cek', 'cari', 'carikan', 'berapa', 'berapaan', 'lihat', 'info', 'tolong', 'dong',
        'stok', 'stock', 'harga', 'jual', 'beli', 'barang', 'produk', 'ada', 'gak', 'nggak', 'tidak', 'ya'
    ]);
    const tokens = String(raw || '')
        .replace(/[?!.,]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((t) => t && !stopWords.has(t.toLowerCase()));
    return tokens.length > 0 ? tokens : String(raw || '').trim().split(/\s+/).filter(Boolean);
}

// ==========================================
// DATA FETCHERS (STRICTLY READ-ONLY)
// ==========================================

async function fetchProductsData(keyword) {
    const tokens = cleanProductKeyword(keyword);
    const displayKw = tokens.join(' ') || String(keyword || '').trim();
    if (!tokens.length) return { displayKw, fallbackUsed: false, items: [] };

    const searchExpr = `CONCAT_WS(' ', COALESCE(p.nama_item,''), COALESCE(p.kode_item,''), COALESCE(p.jenis,''), COALESCE(p.merek,''), COALESCE(p.rak,''), COALESCE(p.keterangan,''), COALESCE(bu.barcodes,''))`;
    const baseSql = `
        SELECT p.id, p.kode_item, p.nama_item, p.tipe_item, p.jenis, p.merek, p.rak, p.stok_minimal,
               bu.barcodes,
               CASE
                   WHEN LOWER(COALESCE(p.tipe_item, '')) = 'jasa' THEN 0
                   ELSE COALESCE(sc.saldo_stok, 0)
               END AS stok
        FROM item_products p
        LEFT JOIN (
            SELECT product_id, GROUP_CONCAT(DISTINCT barcode SEPARATOR ' ') AS barcodes
            FROM item_units
            WHERE barcode IS NOT NULL AND barcode != ''
            GROUP BY product_id
        ) bu ON bu.product_id = p.id
        LEFT JOIN (
            SELECT sc1.product_id, sc1.saldo_stok
            FROM stock_cards sc1
            INNER JOIN (
                SELECT product_id, MAX(id) AS max_id
                FROM stock_cards
                GROUP BY product_id
            ) sc2 ON sc1.id = sc2.max_id
        ) sc ON sc.product_id = p.id
    `;

    const andClauses = tokens.map(() => `${searchExpr} LIKE ?`).join(' AND ');
    const andParams = tokens.map((t) => `%${t}%`);
    let [rows] = await db.query(
        `${baseSql} WHERE ${andClauses} ORDER BY p.nama_item ASC LIMIT 12`,
        andParams
    );

    let fallbackUsed = false;
    if ((!rows || !rows.length) && tokens.length > 1) {
        const longTokens = tokens.filter((t) => t.length >= 2);
        if (longTokens.length > 0) {
            const orClauses = longTokens.map(() => `${searchExpr} LIKE ?`).join(' OR ');
            const orParams = longTokens.map((t) => `%${t}%`);
            const [orRows] = await db.query(
                `${baseSql} WHERE ${orClauses} ORDER BY p.nama_item ASC LIMIT 12`,
                orParams
            );
            if (orRows?.length) {
                rows = orRows;
                fallbackUsed = true;
            }
        }
    }

    if (!rows?.length) return { displayKw, fallbackUsed, items: [] };

    const ids = rows.map((r) => r.id);
    const [priceRows] = await db.query(
        `SELECT product_id, unit_name, harga_jual, min_qty, tipe_harga
         FROM item_prices
         WHERE product_id IN (?)
         ORDER BY product_id, min_qty ASC, id ASC`,
        [ids]
    );
    const priceMap = new Map();
    for (const pr of priceRows || []) {
        const list = priceMap.get(pr.product_id) || [];
        list.push({
            unit: pr.unit_name || 'Pcs',
            harga_jual: Math.round(Number(pr.harga_jual || 0)),
            min_qty: Number(pr.min_qty || 1),
            tipe_harga: pr.tipe_harga
        });
        priceMap.set(pr.product_id, list);
    }

    const items = rows.map((r) => ({
        kode_item: r.kode_item,
        nama_item: r.nama_item,
        tipe_item: r.tipe_item || 'Barang',
        jenis: r.jenis || '',
        merek: r.merek || '',
        rak: r.rak || '',
        stok: Number(r.stok || 0),
        stok_minimal: Number(r.stok_minimal || 0),
        prices: priceMap.get(r.id) || []
    }));

    return { displayKw, fallbackUsed, items };
}

async function fetchLowStockData(limit = 15) {
    const safeLimit = Math.min(30, Math.max(1, Number(limit) || 15));
    const [rows] = await db.query(
        `SELECT p.kode_item, p.nama_item, p.stok_minimal, COALESCE(sc.saldo_stok, 0) AS stok
         FROM item_products p
         LEFT JOIN (
             SELECT sc1.product_id, sc1.saldo_stok
             FROM stock_cards sc1
             INNER JOIN (
                 SELECT product_id, MAX(id) AS max_id
                 FROM stock_cards
                 GROUP BY product_id
             ) sc2 ON sc1.id = sc2.max_id
         ) sc ON sc.product_id = p.id
         WHERE LOWER(COALESCE(p.tipe_item, 'barang')) != 'jasa'
           AND COALESCE(p.status_jual, 'Masih dijual') = 'Masih dijual'
           AND COALESCE(sc.saldo_stok, 0) <= COALESCE(p.stok_minimal, 5)
         ORDER BY COALESCE(sc.saldo_stok, 0) ASC, p.nama_item ASC
         LIMIT ?`,
        [safeLimit]
    );
    return rows || [];
}

async function fetchSalesAnalytics(startDate, endDate) {
    const today = getLocalYmd();
    const start = normalizeYmd(startDate, today);
    const end = normalizeYmd(endDate, start);
    const [rows] = await db.query(
        `SELECT
            COUNT(*) AS total_tx,
            COALESCE(SUM(total_bayar), 0) AS total_omzet,
            COALESCE(SUM(diskon), 0) AS total_diskon,
            COALESCE(SUM(CASE WHEN LOWER(status_pembayaran) = 'cashbon' THEN total_bayar ELSE 0 END), 0) AS total_cashbon,
            COALESCE(SUM(CASE WHEN LOWER(status_pembayaran) != 'cashbon' THEN total_bayar ELSE 0 END), 0) AS total_lunas,
            COALESCE(SUM(CASE WHEN LOWER(COALESCE(metode_pembayaran, '')) LIKE '%qris%' THEN total_bayar ELSE 0 END), 0) AS total_qris,
            COALESCE(SUM(CASE WHEN LOWER(COALESCE(metode_pembayaran, '')) LIKE '%tunai%' THEN total_bayar ELSE 0 END), 0) AS total_tunai
         FROM sales
         WHERE status_pembayaran <> 'Pending'
           AND DATE(created_at) BETWEEN ? AND ?`,
        [start, end]
    );
    const s = rows?.[0] || {};
    return {
        startDate: start,
        endDate: end,
        total_tx: Number(s.total_tx || 0),
        total_omzet: Math.round(Number(s.total_omzet || 0)),
        total_lunas: Math.round(Number(s.total_lunas || 0)),
        total_cashbon: Math.round(Number(s.total_cashbon || 0)),
        total_diskon: Math.round(Number(s.total_diskon || 0)),
        total_qris: Math.round(Number(s.total_qris || 0)),
        total_tunai: Math.round(Number(s.total_tunai || 0))
    };
}

async function fetchTopSellingProducts(startDate, endDate, limit = 10) {
    const today = getLocalYmd();
    const start = normalizeYmd(startDate, today);
    const end = normalizeYmd(endDate, start);
    const safeLimit = Math.min(20, Math.max(1, Number(limit) || 10));
    const [rows] = await db.query(
        `SELECT
            COALESCE(p.nama_item, CONCAT('Produk #', sd.product_id)) AS nama_item,
            p.kode_item,
            SUM(sd.qty) AS total_qty,
            SUM(sd.subtotal) AS total_omzet
         FROM sale_details sd
         INNER JOIN sales s ON s.id = sd.sale_id
         LEFT JOIN item_products p ON p.id = sd.product_id
         WHERE s.status_pembayaran <> 'Pending'
           AND DATE(s.created_at) BETWEEN ? AND ?
         GROUP BY sd.product_id, p.nama_item, p.kode_item
         ORDER BY total_qty DESC, total_omzet DESC
         LIMIT ?`,
        [start, end, safeLimit]
    );
    return {
        startDate: start,
        endDate: end,
        items: (rows || []).map((r) => ({
            nama_item: r.nama_item,
            kode_item: r.kode_item || '',
            total_qty: Number(r.total_qty || 0),
            total_omzet: Math.round(Number(r.total_omzet || 0))
        }))
    };
}

async function fetchTopCustomers(startDate, endDate, limit = 10) {
    const today = getLocalYmd();
    const start = normalizeYmd(startDate, today);
    const end = normalizeYmd(endDate, start);
    const safeLimit = Math.min(20, Math.max(1, Number(limit) || 10));
    const [rows] = await db.query(
        `SELECT
            COALESCE(NULLIF(TRIM(c.nama), ''), 'Cash / Umum') AS nama_pelanggan,
            COUNT(*) AS total_nota,
            COALESCE(SUM(s.total_bayar), 0) AS total_belanja
         FROM sales s
         LEFT JOIN customers c ON c.id = s.customer_id
         WHERE s.status_pembayaran <> 'Pending'
           AND DATE(s.created_at) BETWEEN ? AND ?
         GROUP BY COALESCE(s.customer_id, 0), COALESCE(NULLIF(TRIM(c.nama), ''), 'Cash / Umum')
         ORDER BY total_belanja DESC
         LIMIT ?`,
        [start, end, safeLimit]
    );
    return {
        startDate: start,
        endDate: end,
        customers: (rows || []).map((r) => ({
            nama_pelanggan: r.nama_pelanggan,
            total_nota: Number(r.total_nota || 0),
            total_belanja: Math.round(Number(r.total_belanja || 0))
        }))
    };
}

async function fetchInventoryOverview() {
    const [rows] = await db.query(`
        SELECT
            COUNT(*) AS total_sku,
            SUM(CASE WHEN LOWER(COALESCE(p.tipe_item, 'barang')) = 'jasa' THEN 1 ELSE 0 END) AS total_jasa,
            SUM(CASE WHEN LOWER(COALESCE(p.tipe_item, 'barang')) != 'jasa' THEN GREATEST(0, COALESCE(sc.saldo_stok, 0)) ELSE 0 END) AS total_stok_unit,
            SUM(CASE WHEN LOWER(COALESCE(p.tipe_item, 'barang')) != 'jasa' AND COALESCE(sc.saldo_stok, 0) <= COALESCE(p.stok_minimal, 5) THEN 1 ELSE 0 END) AS low_stock_count,
            SUM(CASE WHEN LOWER(COALESCE(p.tipe_item, 'barang')) != 'jasa' THEN GREATEST(0, COALESCE(sc.saldo_stok, 0)) * COALESCE(iu.harga_pokok, 0) ELSE 0 END) AS estimasi_nilai_modal
        FROM item_products p
        LEFT JOIN (
            SELECT sc1.product_id, sc1.saldo_stok
            FROM stock_cards sc1
            INNER JOIN (
                SELECT product_id, MAX(id) AS max_id
                FROM stock_cards
                GROUP BY product_id
            ) sc2 ON sc1.id = sc2.max_id
        ) sc ON sc.product_id = p.id
        LEFT JOIN (
            SELECT u1.product_id, u1.harga_pokok
            FROM item_units u1
            INNER JOIN (
                SELECT product_id, MAX(is_default_unit) AS max_def, MIN(id) AS min_id
                FROM item_units
                GROUP BY product_id
            ) u2 ON u1.product_id = u2.product_id AND (u1.is_default_unit = u2.max_def OR u1.id = u2.min_id)
            GROUP BY u1.product_id
        ) iu ON iu.product_id = p.id
    `);
    const r = rows?.[0] || {};
    return {
        total_sku: Number(r.total_sku || 0),
        total_jasa: Number(r.total_jasa || 0),
        total_stok_unit: Number(r.total_stok_unit || 0),
        low_stock_count: Number(r.low_stock_count || 0),
        estimasi_nilai_modal: Math.round(Number(r.estimasi_nilai_modal || 0))
    };
}

async function fetchCashbonData(customerKeyword = '') {
    const cleanKw = String(customerKeyword || '').trim();
    const baseSubquery = `
        SELECT
            COALESCE(c.id, 0) AS customer_id,
            COALESCE(NULLIF(TRIM(c.nama), ''), 'Pelanggan Umum') AS nama_pelanggan,
            s.id AS sale_id,
            s.no_faktur,
            s.total_bayar,
            (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0)) AS terbayar,
            (s.total_bayar - (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0))) AS sisa,
            s.keterangan,
            s.created_at
        FROM sales s
        LEFT JOIN customers c ON s.customer_id = c.id
        LEFT JOIN (
            SELECT sale_id, SUM(jumlah_bayar) AS total_bayar_cicilan
            FROM cashbon_payments
            GROUP BY sale_id
        ) p ON s.id = p.sale_id
        WHERE s.status_pembayaran <> 'Lunas'
          AND s.status_pembayaran <> 'Pending'
          AND (s.total_bayar > (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0)))
    `;

    if (cleanKw) {
        const kwParam = `%${cleanKw}%`;
        const [detailRows] = await db.query(
            `SELECT * FROM (${baseSubquery}) t
             WHERE LOWER(t.nama_pelanggan) LIKE LOWER(?)
                OR LOWER(COALESCE(t.keterangan, '')) LIKE LOWER(?)
                OR LOWER(COALESCE(t.no_faktur, '')) LIKE LOWER(?)
             ORDER BY t.nama_pelanggan ASC, t.created_at DESC
             LIMIT 30`,
            [kwParam, kwParam, kwParam]
        );
        const grouped = new Map();
        let grandTotal = 0;
        for (const r of detailRows || []) {
            const key = r.nama_pelanggan;
            const entry = grouped.get(key) || { nama: key, total_sisa: 0, notas: [] };
            const sisa = Math.round(Number(r.sisa || 0));
            entry.total_sisa += sisa;
            grandTotal += sisa;
            entry.notas.push({
                no_faktur: r.no_faktur,
                sisa,
                tanggal: r.created_at ? new Date(r.created_at).toLocaleDateString('id-ID') : '-'
            });
            grouped.set(key, entry);
        }
        return { mode: 'detail', keyword: cleanKw, customers: Array.from(grouped.values()), grand_total: grandTotal };
    }

    const [groupRows] = await db.query(
        `SELECT
            t.customer_id,
            t.nama_pelanggan,
            COUNT(*) AS total_nota,
            SUM(t.sisa) AS total_sisa
         FROM (${baseSubquery}) t
         GROUP BY t.customer_id, t.nama_pelanggan
         HAVING total_sisa > 0
         ORDER BY total_sisa DESC, t.nama_pelanggan ASC`
    );
    let grandTotal = 0;
    const customers = (groupRows || []).map((r) => {
        const sisa = Math.round(Number(r.total_sisa || 0));
        grandTotal += sisa;
        return {
            nama_pelanggan: r.nama_pelanggan,
            total_nota: Number(r.total_nota || 0),
            total_sisa: sisa
        };
    });
    return { mode: 'grouped', customers, grand_total: grandTotal };
}

async function fetchQrisAnalytics(startDate, endDate) {
    const today = getLocalYmd();
    const start = normalizeYmd(startDate, today);
    const end = normalizeYmd(endDate, start);
    const [posRows] = await db.query(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_bayar), 0) AS total
         FROM sales
         WHERE status_pembayaran <> 'Pending'
           AND DATE(created_at) BETWEEN ? AND ?
           AND LOWER(COALESCE(metode_pembayaran, '')) LIKE '%qris%'`,
        [start, end]
    );
    const [tarikRows] = await db.query(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(nominal), 0) AS nominal, COALESCE(SUM(biaya_admin), 0) AS admin, COALESCE(SUM(total_terima), 0) AS total
         FROM qris_tarik_history
         WHERE DATE(created_at) BETWEEN ? AND ?`,
        [start, end]
    ).catch(() => [[{}]]);
    const p = posRows?.[0] || {};
    const t = tarikRows?.[0] || {};
    return {
        startDate: start,
        endDate: end,
        pos_qris_count: Number(p.cnt || 0),
        pos_qris_total: Math.round(Number(p.total || 0)),
        tarik_qris_count: Number(t.cnt || 0),
        tarik_qris_nominal: Math.round(Number(t.nominal || 0)),
        tarik_qris_admin: Math.round(Number(t.admin || 0)),
        tarik_qris_total: Math.round(Number(t.total || 0))
    };
}

async function fetchFakturData(fakturQuery) {
    const kw = `%${String(fakturQuery || '').trim()}%`;
    const [rows] = await db.query(
        `SELECT s.id, s.no_faktur, COALESCE(c.nama, 'Cash / Umum') AS pelanggan, s.total_bayar, s.metode_pembayaran, s.status_pembayaran, s.keterangan, s.created_at
         FROM sales s
         LEFT JOIN customers c ON c.id = s.customer_id
         WHERE s.no_faktur LIKE ?
         ORDER BY s.id DESC
         LIMIT 5`,
        [kw]
    );
    if (!rows?.length) return [];
    const ids = rows.map((r) => r.id);
    const [detailRows] = await db.query(
        `SELECT sd.sale_id, COALESCE(p.nama_item, CONCAT('Produk #', sd.product_id)) AS nama_item, sd.qty, sd.harga_satuan, sd.subtotal
         FROM sale_details sd
         LEFT JOIN item_products p ON p.id = sd.product_id
         WHERE sd.sale_id IN (?)`,
        [ids]
    );
    const detailMap = new Map();
    for (const d of detailRows || []) {
        const list = detailMap.get(d.sale_id) || [];
        list.push({
            nama_item: d.nama_item,
            qty: Number(d.qty || 0),
            harga_satuan: Math.round(Number(d.harga_satuan || 0)),
            subtotal: Math.round(Number(d.subtotal || 0))
        });
        detailMap.set(d.sale_id, list);
    }
    return rows.map((r) => ({
        no_faktur: r.no_faktur,
        pelanggan: r.pelanggan,
        total_bayar: Math.round(Number(r.total_bayar || 0)),
        metode_pembayaran: r.metode_pembayaran || 'Tunai',
        status_pembayaran: r.status_pembayaran || 'Lunas',
        keterangan: r.keterangan || '',
        created_at: r.created_at,
        items: detailMap.get(r.id) || []
    }));
}

// ==========================================
// FORMATTED DETERMINISTIC REPLIES
// ==========================================

async function queryProducts(keyword, style = 'html') {
    const { displayKw, fallbackUsed, items } = await fetchProductsData(keyword);
    if (!displayKw) {
        return `Ketik nama, merek, rak, kode, atau barcode barang yang ingin dicari (contoh: ${fmt(style, 'kertas a4', 'code')}).`;
    }
    if (!items.length) {
        return [
            `Barang dengan kata kunci "${fmt(style, displayKw, 'b')}" tidak ditemukan.`,
            '',
            fmt(style, 'Tips Pencarian:', 'b'),
            `• Cukup ketik 1–2 kata kunci (misal: ${fmt(style, 'kertas', 'code')}, ${fmt(style, 'epson', 'code')})`,
            '• Bisa cari berdasarkan nama, merek, rak, kode item, atau barcode.'
        ].join('\n');
    }

    const lines = items.slice(0, 10).map((r, i) => {
        const isJasa = String(r.tipe_item || '').toLowerCase() === 'jasa';
        const stokStr = isJasa ? 'Jasa' : `${Number(r.stok || 0).toLocaleString('id-ID')}`;
        const priceStr = r.prices.length > 0
            ? r.prices.slice(0, 3).map((p) => {
                const u = style === 'wa' ? String(p.unit) : escapeHtml(p.unit);
                return `${u}${p.min_qty > 1 ? ` (>=${p.min_qty})` : ''}: ${fmt(style, formatRp(p.harga_jual), 'b')}`;
            }).join(' | ')
            : 'Harga belum diset';
        const metaRaw = [r.kode_item, r.merek, r.rak ? `Rak ${r.rak}` : ''].filter(Boolean).join(' · ');
        return `${i + 1}. ${fmt(style, r.nama_item, 'b')}${metaRaw ? ` ${fmt(style, `(${metaRaw})`, 'i')}` : ''}\n   Stok: ${fmt(style, stokStr, 'b')} | ${priceStr}`;
    });

    const header = fallbackUsed
        ? fmt(style, `Barang Mirip ("${displayKw}")`, 'b')
        : fmt(style, `Hasil Pencarian Barang ("${displayKw}")`, 'b');
    return `${header}\n\n${lines.join('\n')}`;
}

async function queryLowStock(style = 'html') {
    const rows = await fetchLowStockData(15);
    if (!rows.length) {
        return 'Semua stok barang dalam kondisi aman (tidak ada yang di bawah stok minimal).';
    }
    const lines = rows.map((r, i) =>
        `${i + 1}. ${fmt(style, r.nama_item, 'b')} — Sisa: ${fmt(style, Number(r.stok || 0), 'b')} (Min: ${Number(r.stok_minimal || 0)})`
    );
    return `${fmt(style, 'Daftar Barang Stok Menipis / Habis', 'b')}\n\n${lines.join('\n')}`;
}

async function queryTodaySales(style = 'html') {
    const today = getLocalYmd();
    const s = await fetchSalesAnalytics(today, today);
    return [
        fmt(style, 'Ringkasan Penjualan Hari Ini', 'b'),
        `• Jumlah Transaksi: ${fmt(style, s.total_tx.toLocaleString('id-ID'), 'b')} nota`,
        `• Total Omzet: ${fmt(style, formatRp(s.total_omzet), 'b')}`,
        `• Total Lunas: ${fmt(style, formatRp(s.total_lunas), 'b')}`,
        `• Total Cashbon: ${fmt(style, formatRp(s.total_cashbon), 'b')}`,
        `• Total Diskon: ${formatRp(s.total_diskon)}`
    ].join('\n');
}

async function queryMonthlySales(style = 'html') {
    const today = getLocalYmd();
    const startMonth = `${today.slice(0, 7)}-01`;
    const s = await fetchSalesAnalytics(startMonth, today);
    return [
        fmt(style, 'Ringkasan Penjualan Bulan Ini', 'b'),
        `• Jumlah Transaksi: ${fmt(style, s.total_tx.toLocaleString('id-ID'), 'b')} nota`,
        `• Total Omzet: ${fmt(style, formatRp(s.total_omzet), 'b')}`,
        `• Total Lunas: ${fmt(style, formatRp(s.total_lunas), 'b')}`,
        `• Total Cashbon: ${fmt(style, formatRp(s.total_cashbon), 'b')}`,
        `• Total Diskon: ${formatRp(s.total_diskon)}`
    ].join('\n');
}

async function queryQrisToday(style = 'html') {
    const today = getLocalYmd();
    const q = await fetchQrisAnalytics(today, today);
    return [
        fmt(style, 'Rekap QRIS Hari Ini', 'b'),
        `• Pembayaran Kasir QRIS: ${fmt(style, `${q.pos_qris_count}x`, 'b')} — ${fmt(style, formatRp(q.pos_qris_total), 'b')}`,
        `• Tarik QRIS: ${fmt(style, `${q.tarik_qris_count}x`, 'b')} — Nominal ${fmt(style, formatRp(q.tarik_qris_nominal), 'b')} (Admin: ${formatRp(q.tarik_qris_admin)}, Total Masuk: ${fmt(style, formatRp(q.tarik_qris_total), 'b')})`
    ].join('\n');
}

async function queryCashbonList(customerKeyword = '', style = 'html') {
    const res = await fetchCashbonData(customerKeyword);
    if (res.mode === 'detail') {
        if (!res.customers.length) {
            return `Cashbon untuk "${fmt(style, customerKeyword, 'b')}" tidak ditemukan.`;
        }
        const blocks = res.customers.map((g) => {
            const notaLines = g.notas.map((n) =>
                `   • ${fmt(style, n.no_faktur, 'code')} (${n.tanggal}): ${fmt(style, formatRp(n.sisa), 'b')}`
            ).join('\n');
            return `👤 ${fmt(style, g.nama, 'b')} (${g.notas.length} nota) — Total: ${fmt(style, formatRp(g.total_sisa), 'b')}\n${notaLines}`;
        });
        return [
            fmt(style, `Detail Cashbon ("${customerKeyword}")`, 'b'),
            '',
            blocks.join('\n\n'),
            '',
            fmt(style, `Total Sisa: ${formatRp(res.grand_total)}`, 'b'),
            fmt(style, 'Mode Cashbon aktif — ketik nama pelanggan lain untuk cek rinciannya.', 'i')
        ].join('\n');
    }

    if (!res.customers.length) {
        return 'Tidak ada transaksi Cashbon yang belum lunas saat ini.';
    }
    const shown = res.customers.slice(0, 25);
    const lines = shown.map((r, i) =>
        `${i + 1}. ${fmt(style, r.nama_pelanggan, 'b')} (${r.total_nota} nota)\n   Total Sisa: ${fmt(style, formatRp(r.total_sisa), 'b')}`
    );
    const extraNote = res.customers.length > 25 ? `\n${fmt(style, `...dan ${res.customers.length - 25} pelanggan lainnya`, 'i')}` : '';

    return [
        fmt(style, `Rekap Cashbon Per Pelanggan (${res.customers.length} pelanggan)`, 'b'),
        '',
        lines.join('\n') + extraNote,
        '',
        `💰 ${fmt(style, `Total Keseluruhan Cashbon: ${formatRp(res.grand_total)}`, 'b')}`,
        fmt(style, 'Mode Cashbon aktif — ketik nama pelanggan untuk lihat rincian nota-nya.', 'i')
    ].join('\n');
}

async function queryFaktur(fakturQuery, style = 'html') {
    const rows = await fetchFakturData(fakturQuery);
    if (!rows.length) {
        return `Faktur dengan kata kunci "${fmt(style, fakturQuery, 'b')}" tidak ditemukan.`;
    }
    const lines = rows.map((r) => [
        `• ${fmt(style, r.no_faktur, 'code')} (${r.status_pembayaran})`,
        `  Pelanggan: ${fmt(style, r.pelanggan, 'b')}`,
        `  Total: ${fmt(style, formatRp(r.total_bayar), 'b')} (${r.metode_pembayaran})`,
        r.keterangan ? `  Ket: ${style === 'wa' ? r.keterangan : escapeHtml(r.keterangan)}` : null
    ].filter(Boolean).join('\n'));
    return `${fmt(style, 'Hasil Pencarian Faktur', 'b')}\n\n${lines.join('\n\n')}`;
}

// ==========================================
// GEMINI FREEFORM AI ASSISTANT (READ-ONLY)
// ==========================================

let cachedWorkingGeminiModel = 'gemini-3.8-flash';
let lastGeminiError = '';

async function callGeminiSingleModel(geminiApiKey, modelName, prompt, maxOutputTokens, temperature, extraGenConfig = {}) {
    const cleanModel = String(modelName || '').replace(/^models\//, '');
    const genConfig = {
        temperature,
        maxOutputTokens: Math.max(1024, Number(maxOutputTokens) || 1024),
        ...extraGenConfig
    };
    let resp = await httpsJsonRequest(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
        'POST',
        {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: genConfig
        }
    );
    // Jika model tertentu tidak mendukung thinkingConfig / responseMimeType, ulangi tanpa field tambahan
    if ((resp.status >= 400 || resp.data?.error) && Object.keys(extraGenConfig).length > 0) {
        const errMsg = String(resp.data?.error?.message || '').toLowerCase();
        if (errMsg.includes('thinking') || errMsg.includes('responsemimetype') || errMsg.includes('unknown name')) {
            resp = await httpsJsonRequest(
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
                'POST',
                {
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: {
                        temperature,
                        maxOutputTokens: Math.max(2048, Number(maxOutputTokens) || 2048)
                    }
                }
            );
        }
    }
    if (resp.status >= 400 || resp.data?.error) {
        const err = new Error(resp.data?.error?.message || `Gemini HTTP ${resp.status}`);
        err.statusCode = resp.status;
        throw err;
    }
    const parts = resp.data?.candidates?.[0]?.content?.parts || [];
    const textPart = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
    return textPart || parts[0]?.text || '';
}

async function discoverGeminiFlashModel(geminiApiKey) {
    const resp = await httpsJsonRequest(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiApiKey)}`,
        'GET'
    );
    const models = Array.isArray(resp.data?.models) ? resp.data.models : [];
    const usable = models.filter((m) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent') &&
        /flash/i.test(m.name || '')
    );
    const preferred = usable.find((m) => /3\.8|3\.|latest/i.test(m.name || '')) || usable[0];
    return preferred ? String(preferred.name).replace(/^models\//, '') : '';
}

async function callGeminiText(geminiApiKey, prompt, maxOutputTokens = 1500, temperature = 0.2, extraGenConfig = {}) {
    const candidates = [...new Set([cachedWorkingGeminiModel, 'gemini-3.8-flash', 'gemini-2.5-flash'])];
    let lastErr = null;
    for (const model of candidates) {
        try {
            const text = await callGeminiSingleModel(geminiApiKey, model, prompt, maxOutputTokens, temperature, extraGenConfig);
            cachedWorkingGeminiModel = model;
            lastGeminiError = '';
            return text;
        } catch (err) {
            lastErr = err;
            const msg = String(err.message || '').toLowerCase();
            if (err.statusCode === 404 || msg.includes('no longer available') || msg.includes('not found')) {
                continue;
            }
            lastGeminiError = err.message;
            throw err;
        }
    }

    const discovered = await discoverGeminiFlashModel(geminiApiKey).catch(() => '');
    if (discovered && !candidates.includes(discovered)) {
        const text = await callGeminiSingleModel(geminiApiKey, discovered, prompt, maxOutputTokens, temperature, extraGenConfig);
        cachedWorkingGeminiModel = discovered;
        lastGeminiError = '';
        return text;
    }
    lastGeminiError = lastErr?.message || 'Model Gemini tidak tersedia.';
    throw lastErr || new Error('Model Gemini tidak tersedia.');
}

async function executeAiTool(name, args = {}, menus = DEFAULT_BOT_MENUS) {
    const today = getLocalYmd();
    const yesterday = getLocalYmd(-1);
    const weekAgo = getLocalYmd(-6);
    const monthStart = `${today.slice(0, 7)}-01`;

    switch (name) {
        case 'sales_analytics':
            return fetchSalesAnalytics(args.startDate || today, args.endDate || args.startDate || today);
        case 'top_products':
            return fetchTopSellingProducts(args.startDate || weekAgo, args.endDate || today, args.limit || 10);
        case 'top_customers':
            return fetchTopCustomers(args.startDate || monthStart, args.endDate || today, args.limit || 10);
        case 'inventory_overview':
            return fetchInventoryOverview();
        case 'search_products':
            return fetchProductsData(args.keyword || '');
        case 'low_stock':
            return fetchLowStockData(args.limit || 15);
        case 'cashbon_summary':
            return fetchCashbonData(args.customerKeyword || '');
        case 'qris_summary':
            return fetchQrisAnalytics(args.startDate || today, args.endDate || args.startDate || today);
        case 'find_faktur':
            return fetchFakturData(args.query || '');
        case 'custom_menus':
            return normalizeMenus(menus).filter((m) => m.enabled && m.action === 'custom_text').map((m) => ({
                label: m.label,
                command: m.command,
                content: m.param
            }));
        default:
            return { note: `Referensi tanggal: hari ini=${today}, kemarin=${yesterday}, awal_bulan=${monthStart}` };
    }
}

async function runGeminiAssistant({ geminiApiKey, userText, senderKey, menus, style = 'html' }) {
    if (!geminiApiKey) return null;

    const today = getLocalYmd();
    const yesterday = getLocalYmd(-1);
    const weekAgo = getLocalYmd(-6);
    const monthStart = `${today.slice(0, 7)}-01`;

    const history = aiHistoryMap.get(senderKey) || [];
    const historyText = history.slice(-6).map((h) => `${h.role}: ${h.text}`).join('\n');

    const plannerPrompt = `Kamu adalah perencana tool AI untuk sistem POS Kasir Indonesia (READ-ONLY).
Tanggal hari ini (WIB): ${today} | Kemarin: ${yesterday} | 7 hari terakhir: ${weekAgo} s/d ${today} | Awal bulan ini: ${monthStart}.

Riwayat chat terakhir:
${historyText || '(kosong)'}

Pesan pemilik toko saat ini: "${userText}"

Pilih 1 s/d 3 tool yang paling tepat untuk menjawab pertanyaan di atas, dan balas HANYA JSON valid tanpa markdown:
{"tools":[{"name":"...","args":{...}}]}

Daftar tool tersedia:
- "sales_analytics": {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"} -> omzet, jumlah nota, lunas, cashbon, diskon, tunai, qris pada rentang tanggal.
- "top_products": {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","limit":10} -> barang paling laku / terlaris.
- "top_customers": {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","limit":10} -> pelanggan dengan belanja terbanyak.
- "inventory_overview": {} -> ringkasan total SKU barang, total stok fisik, jumlah stok menipis, estimasi nilai modal stok.
- "search_products": {"keyword":"kata kunci singkat"} -> cek stok, harga jual per satuan, merek, rak, kode item.
- "low_stock": {"limit":15} -> daftar barang stok menipis / habis.
- "cashbon_summary": {"customerKeyword":""} -> rekap piutang cashbon per pelanggan (atau filter nama pelanggan jika ditanyakan).
- "qris_summary": {"startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD"} -> rekap pembayaran QRIS & Tarik QRIS.
- "find_faktur": {"query":"KSR-..."} -> detail nota/faktur & daftar itemnya.
- "custom_menus": {} -> info/SOP/promo kustom yang dibuat owner di pengaturan bot.
- "direct_chat": {} -> jika sapaan/pertanyaan umum tanpa butuh data DB.`;

    try {
        const planRaw = await callGeminiText(
            geminiApiKey,
            plannerPrompt,
            1024,
            0,
            { thinkingConfig: { thinkingBudget: 0 }, responseMimeType: 'application/json' }
        );
        const match = planRaw.replace(/```json|```/gi, '').trim().match(/\{[\s\S]*\}/);
        if (!match) {
            lastGeminiError = `Planner JSON tidak terbaca: ${planRaw.slice(0, 100)}`;
            return null;
        }
        const plan = JSON.parse(match[0]);
        const tools = Array.isArray(plan.tools) ? plan.tools.slice(0, 3) : [];

        const gatheredData = {};
        for (let i = 0; i < tools.length; i += 1) {
            const t = tools[i];
            if (!t?.name || t.name === 'direct_chat') continue;
            gatheredData[`${t.name}_${i + 1}`] = await executeAiTool(t.name, t.args || {}, menus);
        }

        const formatRule = style === 'wa'
            ? 'Gunakan format WhatsApp yang rapi (*tebal*, _miring_, `kode`, poin bullet •). JANGAN pakai tag HTML <b> atau <code>.'
            : 'Gunakan format Telegram HTML yang valid SAJA (<b>tebal</b>, <i>miring</i>, <code>kode</code>). Jangan gunakan markdown ** atau #.';

        const answerPrompt = `Kamu adalah Asisten AI Pribadi untuk pemilik toko POS Kasir.
Jawab pertanyaan user dengan ramah, jelas, ringkas, dan profesional dalam Bahasa Indonesia.
ATURAN KETAT:
1. Gunakan HANYA angka dan fakta dari DATA REAL DATABASE di bawah. Dilarang mengarang angka atau barang.
2. Jika data kosong atau tidak ditemukan, katakan apa adanya dengan sopan.
3. Format angka Rupiah rapi (contoh: Rp 125.000).
4. ${formatRule}

Riwayat chat:
${historyText || '(kosong)'}

Pertanyaan user: "${userText}"

DATA REAL DATABASE (JSON):
${JSON.stringify(gatheredData)}`;

        const finalReply = (await callGeminiText(
            geminiApiKey,
            answerPrompt,
            1500,
            0.25,
            { thinkingConfig: { thinkingBudget: 0 } }
        )).trim();
        if (!finalReply) return null;

        const nextHistory = [
            ...history,
            { role: 'User', text: userText.slice(0, 200) },
            { role: 'AI', text: finalReply.replace(/<[^>]+>/g, '').slice(0, 260) }
        ].slice(-6);
        aiHistoryMap.set(senderKey, nextHistory);

        return finalReply;
    } catch (err) {
        lastGeminiError = err.message;
        console.warn('Gemini Assistant fallback:', err.message);
        return null;
    }
}

function looksLikeAnalyticalQuestion(text) {
    const s = String(text || '').trim();
    if (s.includes('?')) return true;
    const words = s.split(/\s+/).filter(Boolean);
    if (words.length >= 4) return true;
    return /\b(berapa|siapa|apa saja|terlaris|paling laku|banding|kemarin|minggu|bulan|tahun|modal|aset|analisa|analisis|total semua|rekap|omzet|penjualan|qris)\b/i.test(s);
}

// ==========================================
// FALLBACK & DYNAMIC MENU ROUTER
// ==========================================

function classifyIntentFallback(text) {
    const clean = String(text || '').trim();
    const lower = clean.toLowerCase();

    if (lower.startsWith('/start') || lower.startsWith('/help') || lower.startsWith('/menu') || lower === 'help' || lower === 'menu' || clean === '📋 Menu') {
        return { intent: 'help', query: '' };
    }
    if (lower.startsWith('/stok ')) return { intent: 'search_product', query: clean.slice(6).trim() };
    if (lower.startsWith('/harga ')) return { intent: 'search_product', query: clean.slice(7).trim() };
    if (lower.startsWith('/cari ')) return { intent: 'search_product', query: clean.slice(6).trim() };
    if (lower.startsWith('/faktur ')) return { intent: 'find_faktur', query: clean.slice(8).trim() };
    if (lower.startsWith('/cashbon ')) return { intent: 'cashbon_list', query: clean.slice(9).trim() };
    if (/\bqris\b/i.test(lower)) return { intent: 'qris_today', query: '' };
    if (/\bbulan\b/i.test(lower) && /\b(omzet|penjualan|rekap)\b/i.test(lower)) return { intent: 'sales_month', query: '' };
    if (lower.startsWith('/omzet') || /\b(omzet|penjualan|pemasukan|rekap)\b/i.test(lower)) {
        return { intent: 'sales_today', query: '' };
    }
    if (lower.startsWith('/cashbon') || /\b(cashbon|kasbon|piutang|hutang|bon)\b/i.test(lower)) {
        return { intent: 'cashbon_list', query: '' };
    }
    if (lower.startsWith('/menipis') || /\b(menipis|habis|kosong|stok minimal)\b/i.test(lower)) {
        return { intent: 'low_stock', query: '' };
    }
    const stripped = clean.replace(/^(cek|cari|berapa|lihat|info|stok|harga)\s+/i, '').trim();
    if (stripped.length >= 2) {
        return { intent: 'search_product', query: stripped };
    }
    return { intent: 'help', query: '' };
}

function matchDynamicMenu(text, menus, allowNumericPick = false) {
    const clean = String(text || '').trim();
    const lower = clean.toLowerCase();
    const active = normalizeMenus(menus).filter((m) => m.enabled);

    if (allowNumericPick && /^\d{1,2}$/.test(clean)) {
        const idx = Number(clean) - 1;
        if (idx >= 0 && idx < active.length) {
            return { menu: active[idx], arg: '', fromButton: true };
        }
    }

    const byLabel = active.find((m) => m.label.toLowerCase() === lower);
    if (byLabel) {
        return { menu: byLabel, arg: '', fromButton: true };
    }

    if (clean.startsWith('/')) {
        const spaceIdx = clean.indexOf(' ');
        const cmd = (spaceIdx === -1 ? clean.slice(1) : clean.slice(1, spaceIdx)).split('@')[0].toLowerCase();
        const arg = spaceIdx === -1 ? '' : clean.slice(spaceIdx + 1).trim();
        const byCmd = active.find((m) => m.command && m.command === cmd);
        if (byCmd) {
            return { menu: byCmd, arg, fromButton: false };
        }
    }

    const withoutMenuPrefix = lower.replace(/^menu\s+/, '').trim();
    for (const m of active) {
        const kws = String(m.keywords || '')
            .split(',')
            .map((k) => k.trim().toLowerCase())
            .filter(Boolean);
        if (kws.some((k) => withoutMenuPrefix === k || lower === k)) {
            return { menu: m, arg: '', fromButton: true };
        }
    }

    return null;
}

function buildMenuHelpText({ idLabel, idValue, menus, style = 'html', numbered = false, hasGemini = false }) {
    const active = normalizeMenus(menus).filter((m) => m.enabled);
    const lines = active.map((m, idx) => {
        const cmdHint = m.command ? ` (${fmt(style, `/${m.command}`, 'code')})` : '';
        const prefix = numbered ? `${fmt(style, `${idx + 1}.`, 'b')} ` : '• ';
        const desc = m.description && m.description !== m.label ? ` — ${m.description}` : '';
        return `${prefix}${fmt(style, m.label, 'b')}${cmdHint}${desc}`;
    });

    const aiTip = hasGemini
        ? `\n✨ ${fmt(style, 'AI Gemini Aktif:', 'b')} Anda bebas tanya apa saja (misal: ${fmt(style, 'barang paling laku minggu ini', 'i')}, ${fmt(style, 'berapa total modal stok', 'i')}, atau ${fmt(style, 'bandingkan omzet hari ini dan kemarin', 'i')}).`
        : '';

    return [
        fmt(style, 'Asisten POS Kasir (Read-Only)', 'b'),
        idValue ? `${idLabel}: ${fmt(style, idValue, 'code')}` : null,
        '',
        fmt(style, 'Daftar Menu & Perintah:', 'b'),
        ...lines,
        aiTip,
        '',
        numbered
            ? 'Balas dengan angka menu (misal `1` atau `3`) atau ketik pertanyaan langsung.'
            : 'Pilih tombol menu di bawah atau ketik perintah/pertanyaan bebas langsung.'
    ].filter((line) => line !== null).join('\n');
}

async function resolveBotReply({
    text,
    senderKey,
    menus,
    geminiApiKey,
    chatModeMap,
    style = 'html',
    allowNumericPick = false,
    idLabel = 'Chat ID',
    idValue = ''
}) {
    const cleanText = String(text || '').trim();

    if (cleanText.toLowerCase() === '/cekai') {
        if (!geminiApiKey) {
            return `Gemini API Key belum diisi di pengaturan. Mode dasar tetap berjalan.`;
        }
        try {
            const ping = await callGeminiText(
                geminiApiKey,
                'Jawab singkat dalam 5 kata: Koneksi Gemini AI POS aktif.',
                256,
                0,
                { thinkingConfig: { thinkingBudget: 0 } }
            );
            return `${fmt(style, `Status Gemini AI (${cachedWorkingGeminiModel}): AKTIF ✅`, 'b')}\nRespon: ${ping.trim()}${lastGeminiError ? `\nCatatan sebelumnya: ${lastGeminiError}` : ''}`;
        } catch (err) {
            return `${fmt(style, 'Status Gemini AI: GAGAL ❌', 'b')}\nDetail: ${err.message}`;
        }
    }

    // 1. Cek tombol menu / slash command / kata kunci persis dari menu dinamis
    const matchedMenu = matchDynamicMenu(cleanText, menus, allowNumericPick);
    let parsed = null;

    if (matchedMenu) {
        const { menu, arg } = matchedMenu;
        const effectiveQuery = arg || menu.param || '';
        if (menu.action === 'search_product' && !effectiveQuery) {
            chatModeMap.set(senderKey, 'product');
            parsed = { intent: 'prompt_product', query: '', menu };
        } else if (menu.action === 'find_faktur' && !effectiveQuery) {
            chatModeMap.set(senderKey, 'faktur');
            parsed = { intent: 'prompt_faktur', query: '', menu };
        } else if (menu.action === 'cashbon_list') {
            chatModeMap.set(senderKey, 'cashbon');
            parsed = { intent: 'cashbon_list', query: effectiveQuery, menu };
        } else if (menu.action === 'search_product') {
            chatModeMap.set(senderKey, 'product');
            parsed = { intent: 'search_product', query: effectiveQuery, menu };
        } else if (menu.action === 'find_faktur') {
            chatModeMap.set(senderKey, 'faktur');
            parsed = { intent: 'find_faktur', query: effectiveQuery, menu };
        } else {
            chatModeMap.delete(senderKey);
            parsed = { intent: menu.action, query: effectiveQuery, menu };
        }
    } else if (cleanText.startsWith('/')) {
        parsed = classifyIntentFallback(cleanText);
        if (parsed.intent === 'search_product' || parsed.intent === 'prompt_product') {
            chatModeMap.set(senderKey, 'product');
        } else if (parsed.intent === 'cashbon_list') {
            chatModeMap.set(senderKey, 'cashbon');
        } else if (parsed.intent === 'find_faktur' || parsed.intent === 'prompt_faktur') {
            chatModeMap.set(senderKey, 'faktur');
        } else {
            chatModeMap.delete(senderKey);
        }
    } else {
        // 2. Jika Gemini AI aktif & pertanyaan bersifat natural/analitis (atau tidak sedang terkunci di mode singkat),
        //    berikan keleluasaan penuh kepada Gemini AI Assistant
        const hasMode = chatModeMap.has(senderKey);
        const shouldUseGemini = Boolean(geminiApiKey) && (!hasMode || looksLikeAnalyticalQuestion(cleanText));
        if (shouldUseGemini) {
            const aiReply = await runGeminiAssistant({
                geminiApiKey,
                userText: cleanText,
                senderKey,
                menus,
                style
            });
            if (aiReply) return aiReply;
        }

        if (hasMode) {
            const fallbackParsed = classifyIntentFallback(cleanText);
            const activeMode = chatModeMap.get(senderKey);
            if (looksLikeAnalyticalQuestion(cleanText) || fallbackParsed.intent !== 'search_product') {
                if (fallbackParsed.intent !== 'search_product') {
                    chatModeMap.delete(senderKey);
                }
                parsed = fallbackParsed;
            } else if (activeMode === 'cashbon') {
                parsed = { intent: 'cashbon_list', query: cleanText };
            } else if (activeMode === 'faktur') {
                parsed = { intent: 'find_faktur', query: cleanText };
            } else {
                parsed = { intent: 'search_product', query: cleanText };
            }
        } else {
            parsed = classifyIntentFallback(cleanText);
        }
    }

    switch (parsed.intent) {
        case 'prompt_product':
            chatModeMap.set(senderKey, 'product');
            return parsed.menu?.prompt_text
                ? `${fmt(style, parsed.menu.label, 'b')}\n${parsed.menu.prompt_text}`
                : [
                    fmt(style, 'Mode Cari Barang Aktif', 'b'),
                    `Silakan ketik langsung nama barang atau barcode (contoh: ${fmt(style, 'kertas a4', 'code')}).`
                ].join('\n');
        case 'prompt_faktur':
            chatModeMap.set(senderKey, 'faktur');
            return parsed.menu?.prompt_text
                ? `${fmt(style, parsed.menu.label, 'b')}\n${parsed.menu.prompt_text}`
                : [
                    fmt(style, 'Mode Cari Faktur Aktif', 'b'),
                    `Silakan ketik nomor faktur (contoh: ${fmt(style, 'KSR-2611', 'code')}).`
                ].join('\n');
        case 'search_product':
            return parsed.query
                ? `${await queryProducts(parsed.query, style)}\n\n${fmt(style, 'Mode Cari Barang aktif — ketik nama barang lain atau ketik "menu" untuk kembali.', 'i')}`
                : buildMenuHelpText({ idLabel, idValue, menus, style, numbered: allowNumericPick, hasGemini: Boolean(geminiApiKey) });
        case 'low_stock':
            return queryLowStock(style);
        case 'sales_today':
            return queryTodaySales(style);
        case 'sales_month':
            return queryMonthlySales(style);
        case 'qris_today':
            return queryQrisToday(style);
        case 'cashbon_list':
            return queryCashbonList(parsed.query || '', style);
        case 'find_faktur':
            return parsed.query
                ? queryFaktur(parsed.query, style)
                : buildMenuHelpText({ idLabel, idValue, menus, style, numbered: allowNumericPick, hasGemini: Boolean(geminiApiKey) });
        case 'custom_text':
            return parsed.menu?.param
                ? `${fmt(style, parsed.menu.label, 'b')}\n\n${parsed.menu.param}`
                : `${fmt(style, parsed.menu?.label || 'Info', 'b')}\nBelum ada isi pesan pada menu ini.`;
        default:
            return buildMenuHelpText({ idLabel, idValue, menus, style, numbered: allowNumericPick, hasGemini: Boolean(geminiApiKey) });
    }
}

module.exports = {
    ALLOWED_ACTIONS,
    DEFAULT_BOT_MENUS,
    httpsJsonRequest,
    maskSecret,
    escapeHtml,
    normalizeMenus,
    parseMenus,
    resolveBotReply
};
