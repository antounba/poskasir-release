// File: controllers/barcodeTemplateController.js
const { execFile } = require('child_process');
const db = require('../config/db');

const ALLOWED_POSITIONS = new Set([
    'top-full',
    'top-left',
    'top',
    'top-right',
    'center-full',
    'left',
    'center',
    'right',
    'bottom-full',
    'bottom-left',
    'bottom',
    'bottom-right'
]);

const ALLOWED_STORE_DIRECTIONS = new Set([
    'bottom-to-top',
    'slant-up',
    'top-to-bottom'
]);

const DEFAULT_FONT_FAMILY = 'Arial, Helvetica, sans-serif';
const DEFAULT_MONO_FONT_FAMILY = '"Courier New", Courier, monospace';

const DEFAULT_TEMPLATES = [
    {
        name: 'Standar 3 Kolom (110x15mm - Barcode + QR)',
        label_type: 'produk',
        width_mm: 110,
        height_mm: 15,
        columns_count: 3,
        gap_mm: 2,
        padding_mm: 0.8,
        show_qr: 1,
        qr_position: 'left',
        qr_size_mm: 8,
        qr_offset_x_mm: 0,
        show_barcode: 1,
        barcode_position: 'center',
        barcode_width_mm: 20,
        barcode_height_mm: 6.5,
        show_barcode_value: 1,
        barcode_font_size_pt: 4.5,
        show_product_name: 1,
        name_position: 'top-full',
        name_font_size_pt: 5.5,
        name_width_mm: 0,
        show_name_unit: 0,
        show_price: 1,
        price_position: 'bottom-full',
        price_font_size_pt: 6.5,
        price_width_mm: 0,
        show_price_unit: 1,
        show_price_currency: 1,
        show_store_name: 0,
        store_name_text: '',
        store_name_direction: 'bottom-to-top',
        store_name_font_size_pt: 5.5,
        store_name_offset_x_mm: 0,
        store_name_offset_y_mm: 0,
        font_family: DEFAULT_FONT_FAMILY,
        store_name_font_family: DEFAULT_FONT_FAMILY,
        name_font_family: DEFAULT_FONT_FAMILY,
        price_font_family: DEFAULT_FONT_FAMILY,
        barcode_font_family: DEFAULT_MONO_FONT_FAMILY,
        printer_name: '',
        is_default: 1
    },
    {
        name: 'Label Produk 2 Kolom (70x20mm - Barcode 1D)',
        label_type: 'produk',
        width_mm: 70,
        height_mm: 20,
        columns_count: 2,
        gap_mm: 2,
        padding_mm: 1,
        show_qr: 0,
        qr_position: 'left',
        qr_size_mm: 8,
        qr_offset_x_mm: 0,
        show_barcode: 1,
        barcode_position: 'center-full',
        barcode_width_mm: 28,
        barcode_height_mm: 8,
        show_barcode_value: 1,
        barcode_font_size_pt: 5.5,
        show_product_name: 1,
        name_position: 'top-full',
        name_font_size_pt: 6.5,
        name_width_mm: 0,
        show_name_unit: 0,
        show_price: 1,
        price_position: 'bottom-full',
        price_font_size_pt: 7.5,
        price_width_mm: 0,
        show_price_unit: 1,
        show_price_currency: 1,
        show_store_name: 0,
        store_name_text: '',
        store_name_direction: 'bottom-to-top',
        store_name_font_size_pt: 5.5,
        store_name_offset_x_mm: 0,
        store_name_offset_y_mm: 0,
        font_family: DEFAULT_FONT_FAMILY,
        store_name_font_family: DEFAULT_FONT_FAMILY,
        name_font_family: DEFAULT_FONT_FAMILY,
        price_font_family: DEFAULT_FONT_FAMILY,
        barcode_font_family: DEFAULT_MONO_FONT_FAMILY,
        printer_name: '',
        is_default: 0
    },
    {
        name: 'Label Rak Toko 1 Kolom (50x30mm - Lengkap)',
        label_type: 'rak',
        width_mm: 50,
        height_mm: 30,
        columns_count: 1,
        gap_mm: 0,
        padding_mm: 1.5,
        show_qr: 1,
        qr_position: 'left',
        qr_size_mm: 12,
        qr_offset_x_mm: 0,
        show_barcode: 1,
        barcode_position: 'right',
        barcode_width_mm: 28,
        barcode_height_mm: 9,
        show_barcode_value: 1,
        barcode_font_size_pt: 6,
        show_product_name: 1,
        name_position: 'top-full',
        name_font_size_pt: 8,
        name_width_mm: 0,
        show_name_unit: 0,
        show_price: 1,
        price_position: 'bottom-full',
        price_font_size_pt: 10,
        price_width_mm: 0,
        show_price_unit: 1,
        show_price_currency: 1,
        show_store_name: 0,
        store_name_text: '',
        store_name_direction: 'bottom-to-top',
        store_name_font_size_pt: 6,
        store_name_offset_x_mm: 0,
        store_name_offset_y_mm: 0,
        font_family: DEFAULT_FONT_FAMILY,
        store_name_font_family: DEFAULT_FONT_FAMILY,
        name_font_family: DEFAULT_FONT_FAMILY,
        price_font_family: DEFAULT_FONT_FAMILY,
        barcode_font_family: DEFAULT_MONO_FONT_FAMILY,
        printer_name: '',
        is_default: 0
    }
];

let tableInitialized = false;

async function ensureBarcodeTemplatesTable(queryable = db) {
    if (tableInitialized) return;
    await queryable.query(`
        CREATE TABLE IF NOT EXISTS \`barcode_templates\` (
            \`id\` int NOT NULL AUTO_INCREMENT,
            \`name\` varchar(100) COLLATE utf8mb4_general_ci NOT NULL,
            \`label_type\` enum('produk','rak') COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'produk',
            \`width_mm\` decimal(6,2) NOT NULL DEFAULT '110.00',
            \`height_mm\` decimal(6,2) NOT NULL DEFAULT '15.00',
            \`columns_count\` int NOT NULL DEFAULT '3',
            \`gap_mm\` decimal(5,2) NOT NULL DEFAULT '2.00',
            \`padding_mm\` decimal(5,2) NOT NULL DEFAULT '1.00',
            \`show_qr\` tinyint(1) NOT NULL DEFAULT '1',
            \`qr_position\` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'left',
            \`qr_size_mm\` decimal(5,2) NOT NULL DEFAULT '8.00',
            \`qr_offset_x_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`qr_offset_y_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`show_barcode\` tinyint(1) NOT NULL DEFAULT '1',
            \`barcode_position\` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'center',
            \`barcode_width_mm\` decimal(6,2) NOT NULL DEFAULT '20.00',
            \`barcode_height_mm\` decimal(5,2) NOT NULL DEFAULT '7.00',
            \`show_barcode_value\` tinyint(1) NOT NULL DEFAULT '1',
            \`barcode_font_size_pt\` decimal(4,1) NOT NULL DEFAULT '5.0',
            \`barcode_offset_x_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`barcode_offset_y_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`show_product_name\` tinyint(1) NOT NULL DEFAULT '1',
            \`name_position\` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'top-full',
            \`name_font_size_pt\` decimal(4,1) NOT NULL DEFAULT '6.0',
            \`name_width_mm\` decimal(6,2) NOT NULL DEFAULT '0.00',
            \`name_wrap\` tinyint(1) NOT NULL DEFAULT '1',
            \`name_max_lines\` int NOT NULL DEFAULT '0',
            \`show_name_unit\` tinyint(1) NOT NULL DEFAULT '0',
            \`name_offset_x_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`name_offset_y_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`show_price\` tinyint(1) NOT NULL DEFAULT '1',
            \`price_position\` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'bottom-full',
            \`price_font_size_pt\` decimal(4,1) NOT NULL DEFAULT '7.0',
            \`price_width_mm\` decimal(6,2) NOT NULL DEFAULT '0.00',
            \`show_price_unit\` tinyint(1) NOT NULL DEFAULT '1',
            \`show_price_currency\` tinyint(1) NOT NULL DEFAULT '1',
            \`price_offset_x_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`price_offset_y_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`show_store_name\` tinyint(1) NOT NULL DEFAULT '0',
            \`store_name_text\` varchar(100) COLLATE utf8mb4_general_ci NOT NULL DEFAULT '',
            \`store_name_direction\` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'bottom-to-top',
            \`store_name_font_size_pt\` decimal(4,1) NOT NULL DEFAULT '5.5',
            \`store_name_offset_x_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`store_name_offset_y_mm\` decimal(5,2) NOT NULL DEFAULT '0.00',
            \`font_family\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
            \`store_name_font_family\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
            \`name_font_family\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
            \`price_font_family\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif',
            \`barcode_font_family\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT '"Courier New", Courier, monospace',
            \`printer_name\` varchar(255) COLLATE utf8mb4_general_ci DEFAULT NULL,
            \`is_default\` tinyint(1) NOT NULL DEFAULT '0',
            \`created_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
            \`updated_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (\`id\`),
            UNIQUE KEY \`uniq_barcode_template_name\` (\`name\`)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
    `);

    // Pastikan kolom baru ada pada tabel lama jika sudah pernah dibuat sebelumnya
    const [columnRows] = await queryable.query('SHOW COLUMNS FROM barcode_templates');
    const existingColumns = new Set((columnRows || []).map(col => col.Field));

    const alterColumnStatements = [
        [
            'qr_offset_x_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `qr_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `qr_size_mm`"
        ],
        [
            'qr_offset_y_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `qr_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `qr_offset_x_mm`"
        ],
        [
            'show_barcode_value',
            "ALTER TABLE barcode_templates ADD COLUMN `show_barcode_value` tinyint(1) NOT NULL DEFAULT '1' AFTER `barcode_height_mm`"
        ],
        [
            'barcode_offset_x_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `barcode_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `barcode_font_size_pt`"
        ],
        [
            'barcode_offset_y_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `barcode_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `barcode_offset_x_mm`"
        ],
        [
            'name_wrap',
            "ALTER TABLE barcode_templates ADD COLUMN `name_wrap` tinyint(1) NOT NULL DEFAULT '1' AFTER `name_width_mm`"
        ],
        [
            'name_max_lines',
            "ALTER TABLE barcode_templates ADD COLUMN `name_max_lines` int NOT NULL DEFAULT '0' AFTER `name_wrap`"
        ],
        [
            'show_name_unit',
            "ALTER TABLE barcode_templates ADD COLUMN `show_name_unit` tinyint(1) NOT NULL DEFAULT '0' AFTER `name_max_lines`"
        ],
        [
            'name_offset_x_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `name_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `show_name_unit`"
        ],
        [
            'name_offset_y_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `name_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `name_offset_x_mm`"
        ],
        [
            'show_price_unit',
            "ALTER TABLE barcode_templates ADD COLUMN `show_price_unit` tinyint(1) NOT NULL DEFAULT '1' AFTER `price_width_mm`"
        ],
        [
            'show_price_currency',
            "ALTER TABLE barcode_templates ADD COLUMN `show_price_currency` tinyint(1) NOT NULL DEFAULT '1' AFTER `show_price_unit`"
        ],
        [
            'price_offset_x_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `price_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `show_price_currency`"
        ],
        [
            'price_offset_y_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `price_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `price_offset_x_mm`"
        ],
        [
            'show_store_name',
            "ALTER TABLE barcode_templates ADD COLUMN `show_store_name` tinyint(1) NOT NULL DEFAULT '0' AFTER `price_offset_y_mm`"
        ],
        [
            'store_name_text',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_text` varchar(100) COLLATE utf8mb4_general_ci NOT NULL DEFAULT '' AFTER `show_store_name`"
        ],
        [
            'store_name_direction',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_direction` varchar(30) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'bottom-to-top' AFTER `store_name_text`"
        ],
        [
            'store_name_font_size_pt',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_font_size_pt` decimal(4,1) NOT NULL DEFAULT '5.5' AFTER `store_name_direction`"
        ],
        [
            'store_name_offset_x_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_offset_x_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `store_name_font_size_pt`"
        ],
        [
            'store_name_offset_y_mm',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_offset_y_mm` decimal(5,2) NOT NULL DEFAULT '0.00' AFTER `store_name_offset_x_mm`"
        ],
        [
            'font_family',
            "ALTER TABLE barcode_templates ADD COLUMN `font_family` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif' AFTER `store_name_offset_y_mm`"
        ],
        [
            'store_name_font_family',
            "ALTER TABLE barcode_templates ADD COLUMN `store_name_font_family` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif' AFTER `font_family`"
        ],
        [
            'name_font_family',
            "ALTER TABLE barcode_templates ADD COLUMN `name_font_family` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif' AFTER `store_name_font_family`"
        ],
        [
            'price_font_family',
            "ALTER TABLE barcode_templates ADD COLUMN `price_font_family` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'Arial, Helvetica, sans-serif' AFTER `name_font_family`"
        ],
        [
            'barcode_font_family',
            "ALTER TABLE barcode_templates ADD COLUMN `barcode_font_family` varchar(120) COLLATE utf8mb4_general_ci NOT NULL DEFAULT '\"Courier New\", Courier, monospace' AFTER `price_font_family`"
        ]
    ];

    for (const [colName, sql] of alterColumnStatements) {
        if (!existingColumns.has(colName)) {
            try {
                await queryable.query(sql);
            } catch (err) {
                if (err?.code !== 'ER_DUP_FIELDNAME') {
                    throw err;
                }
            }
        }
    }

    const [countRows] = await queryable.query('SELECT COUNT(*) AS total FROM barcode_templates');
    const total = Number(countRows?.[0]?.total || 0);
    if (total === 0) {
        for (const tpl of DEFAULT_TEMPLATES) {
            await queryable.query(
                `INSERT IGNORE INTO barcode_templates (
                    name, label_type, width_mm, height_mm, columns_count, gap_mm, padding_mm,
                    show_qr, qr_position, qr_size_mm, qr_offset_x_mm,
                    show_barcode, barcode_position, barcode_width_mm, barcode_height_mm, show_barcode_value, barcode_font_size_pt,
                    show_product_name, name_position, name_font_size_pt, name_width_mm, show_name_unit,
                    show_price, price_position, price_font_size_pt, price_width_mm, show_price_unit, show_price_currency,
                    show_store_name, store_name_text, store_name_direction, store_name_font_size_pt, store_name_offset_x_mm, store_name_offset_y_mm,
                    font_family, store_name_font_family, name_font_family, price_font_family, barcode_font_family,
                    printer_name, is_default
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    tpl.name, tpl.label_type, tpl.width_mm, tpl.height_mm, tpl.columns_count, tpl.gap_mm, tpl.padding_mm,
                    tpl.show_qr, tpl.qr_position, tpl.qr_size_mm, tpl.qr_offset_x_mm,
                    tpl.show_barcode, tpl.barcode_position, tpl.barcode_width_mm, tpl.barcode_height_mm, tpl.show_barcode_value, tpl.barcode_font_size_pt,
                    tpl.show_product_name, tpl.name_position, tpl.name_font_size_pt, tpl.name_width_mm, tpl.show_name_unit,
                    tpl.show_price, tpl.price_position, tpl.price_font_size_pt, tpl.price_width_mm, tpl.show_price_unit, tpl.show_price_currency,
                    tpl.show_store_name, tpl.store_name_text, tpl.store_name_direction, tpl.store_name_font_size_pt, tpl.store_name_offset_x_mm, tpl.store_name_offset_y_mm,
                    tpl.font_family, tpl.store_name_font_family, tpl.name_font_family, tpl.price_font_family, tpl.barcode_font_family,
                    tpl.printer_name, tpl.is_default
                ]
            );
        }
    }

    tableInitialized = true;
}

const parseBool = (val, defaultVal = true) => {
    if (val === undefined || val === null || val === '') return defaultVal;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    const str = String(val).trim().toLowerCase();
    if (['false', '0', 'no', 'off', 'sembunyi', 'sembunyikan'].includes(str)) return false;
    if (['true', '1', 'yes', 'on', 'tampil', 'tampilkan'].includes(str)) return true;
    return defaultVal;
};

const pickBool = (body, camelKey, snakeKey, defaultVal = true) => {
    if (body && body[camelKey] !== undefined && body[camelKey] !== null) {
        return parseBool(body[camelKey], defaultVal);
    }
    if (body && body[snakeKey] !== undefined && body[snakeKey] !== null) {
        return parseBool(body[snakeKey], defaultVal);
    }
    return defaultVal;
};

const mapRowToTemplate = row => ({
    id: Number(row.id),
    name: row.name,
    labelType: row.label_type === 'rak' ? 'rak' : 'produk',
    widthMm: Number(row.width_mm) || 110,
    heightMm: Number(row.height_mm) || 15,
    columns: Number(row.columns_count) || 3,
    gapMm: Number(row.gap_mm ?? 2),
    paddingMm: Number(row.padding_mm ?? 1),
    showQr: parseBool(row.show_qr, true),
    qrPosition: ALLOWED_POSITIONS.has(row.qr_position) ? row.qr_position : 'left',
    qrSizeMm: Number(row.qr_size_mm) || 8,
    qrOffsetXMm: Number(row.qr_offset_x_mm || 0),
    qrOffsetYMm: Number(row.qr_offset_y_mm || 0),
    showBarcode: parseBool(row.show_barcode, true),
    barcodePosition: ALLOWED_POSITIONS.has(row.barcode_position) ? row.barcode_position : 'center',
    barcodeWidthMm: Number(row.barcode_width_mm) || 20,
    barcodeHeightMm: Number(row.barcode_height_mm) || 7,
    showBarcodeValue: parseBool(row.show_barcode_value, true),
    barcodeFontSizePt: Number(row.barcode_font_size_pt) || 5,
    barcodeOffsetXMm: Number(row.barcode_offset_x_mm || 0),
    barcodeOffsetYMm: Number(row.barcode_offset_y_mm || 0),
    showProductName: parseBool(row.show_product_name, true),
    namePosition: ALLOWED_POSITIONS.has(row.name_position) ? row.name_position : 'top-full',
    nameFontSizePt: Number(row.name_font_size_pt) || 6,
    nameWidthMm: Number(row.name_width_mm || 0),
    nameWrap: parseBool(row.name_wrap, true),
    nameMaxLines: Math.max(0, Math.min(10, Number(row.name_max_lines || 0))),
    showNameUnit: parseBool(row.show_name_unit, false),
    nameOffsetXMm: Number(row.name_offset_x_mm || 0),
    nameOffsetYMm: Number(row.name_offset_y_mm || 0),
    showPrice: parseBool(row.show_price, true),
    pricePosition: ALLOWED_POSITIONS.has(row.price_position) ? row.price_position : 'bottom-full',
    priceFontSizePt: Number(row.price_font_size_pt) || 7,
    priceWidthMm: Number(row.price_width_mm || 0),
    showPriceUnit: parseBool(row.show_price_unit, true),
    showPriceCurrency: parseBool(row.show_price_currency, true),
    priceOffsetXMm: Number(row.price_offset_x_mm || 0),
    priceOffsetYMm: Number(row.price_offset_y_mm || 0),
    showStoreName: parseBool(row.show_store_name, false),
    storeNameText: row.store_name_text ?? '',
    storeNameDirection: ALLOWED_STORE_DIRECTIONS.has(row.store_name_direction) ? row.store_name_direction : 'bottom-to-top',
    storeNameFontSizePt: Number(row.store_name_font_size_pt) || 5.5,
    storeNameOffsetXMm: Number(row.store_name_offset_x_mm || 0),
    storeNameOffsetYMm: Number(row.store_name_offset_y_mm || 0),
    fontFamily: row.font_family || DEFAULT_FONT_FAMILY,
    storeNameFontFamily: row.store_name_font_family || row.font_family || DEFAULT_FONT_FAMILY,
    nameFontFamily: row.name_font_family || row.font_family || DEFAULT_FONT_FAMILY,
    priceFontFamily: row.price_font_family || row.font_family || DEFAULT_FONT_FAMILY,
    barcodeFontFamily: row.barcode_font_family || DEFAULT_MONO_FONT_FAMILY,
    printerName: row.printer_name || '',
    isDefault: parseBool(row.is_default, false),
    createdAt: row.created_at,
    updatedAt: row.updated_at
});

const validateAndNormalizePayload = body => {
    const name = String(body?.name || '').trim();
    if (!name || name.length > 100) {
        throw new Error('Nama template wajib diisi (maksimal 100 karakter).');
    }

    const labelType = body?.labelType === 'rak' || body?.label_type === 'rak' ? 'rak' : 'produk';
    const widthMm = Number(body?.widthMm ?? body?.width_mm ?? 110);
    const heightMm = Number(body?.heightMm ?? body?.height_mm ?? 15);
    const columns = Number(body?.columns ?? body?.columns_count ?? 3);
    const gapMm = Number(body?.gapMm ?? body?.gap_mm ?? 2);
    const paddingMm = Number(body?.paddingMm ?? body?.padding_mm ?? 1);

    if (!Number.isFinite(widthMm) || widthMm < 15 || widthMm > 200) {
        throw new Error('Lebar kertas/label harus antara 15 mm sampai 200 mm.');
    }
    if (!Number.isFinite(heightMm) || heightMm < 10 || heightMm > 150) {
        throw new Error('Tinggi label harus antara 10 mm sampai 150 mm.');
    }
    if (![1, 2, 3, 4].includes(columns)) {
        throw new Error('Jumlah kolom harus 1, 2, 3, atau 4.');
    }
    if (!Number.isFinite(gapMm) || gapMm < 0 || gapMm > 20) {
        throw new Error('Jarak antar kolom (gap) harus 0–20 mm.');
    }
    if (!Number.isFinite(paddingMm) || paddingMm < 0 || paddingMm > 10) {
        throw new Error('Margin dalam (padding) harus 0–10 mm.');
    }

    const showQr = pickBool(body, 'showQr', 'show_qr', true);
    const showBarcode = pickBool(body, 'showBarcode', 'show_barcode', true);
    const showBarcodeValue = pickBool(body, 'showBarcodeValue', 'show_barcode_value', true);

    const qrPosition = String(body?.qrPosition || body?.qr_position || 'left').trim();
    const barcodePosition = String(body?.barcodePosition || body?.barcode_position || 'center').trim();
    const namePosition = String(body?.namePosition || body?.name_position || 'top-full').trim();
    const pricePosition = String(body?.pricePosition || body?.price_position || 'bottom-full').trim();

    for (const [label, pos] of [
        ['QR Code', qrPosition],
        ['Barcode', barcodePosition],
        ['Nama Label', namePosition],
        ['Harga', pricePosition]
    ]) {
        if (!ALLOWED_POSITIONS.has(pos)) {
            throw new Error(`Posisi ${label} tidak valid.`);
        }
    }

    const qrSizeMm = Number(body?.qrSizeMm ?? body?.qr_size_mm ?? 8);
    const qrOffsetXMm = Number(body?.qrOffsetXMm ?? body?.qr_offset_x_mm ?? 0);
    const qrOffsetYMm = Number(body?.qrOffsetYMm ?? body?.qr_offset_y_mm ?? 0);
    const barcodeWidthMm = Number(body?.barcodeWidthMm ?? body?.barcode_width_mm ?? 20);
    const barcodeHeightMm = Number(body?.barcodeHeightMm ?? body?.barcode_height_mm ?? 7);
    const barcodeFontSizePt = Number(body?.barcodeFontSizePt ?? body?.barcode_font_size_pt ?? 5);
    const barcodeOffsetXMm = Number(body?.barcodeOffsetXMm ?? body?.barcode_offset_x_mm ?? 0);
    const barcodeOffsetYMm = Number(body?.barcodeOffsetYMm ?? body?.barcode_offset_y_mm ?? 0);

    const showProductName = pickBool(body, 'showProductName', 'show_product_name', true);
    const nameFontSizePt = Number(body?.nameFontSizePt ?? body?.name_font_size_pt ?? 6);
    const nameWidthMm = Number(body?.nameWidthMm ?? body?.name_width_mm ?? 0);
    const nameWrap = pickBool(body, 'nameWrap', 'name_wrap', true);
    const nameMaxLines = Math.max(0, Math.min(10, Math.round(Number(body?.nameMaxLines ?? body?.name_max_lines ?? 0) || 0)));
    const showNameUnit = pickBool(body, 'showNameUnit', 'show_name_unit', false);
    const nameOffsetXMm = Number(body?.nameOffsetXMm ?? body?.name_offset_x_mm ?? 0);
    const nameOffsetYMm = Number(body?.nameOffsetYMm ?? body?.name_offset_y_mm ?? 0);

    const showPrice = pickBool(body, 'showPrice', 'show_price', true);
    const priceFontSizePt = Number(body?.priceFontSizePt ?? body?.price_font_size_pt ?? 7);
    const priceWidthMm = Number(body?.priceWidthMm ?? body?.price_width_mm ?? 0);
    const showPriceUnit = pickBool(body, 'showPriceUnit', 'show_price_unit', true);
    const showPriceCurrency = pickBool(body, 'showPriceCurrency', 'show_price_currency', true);
    const priceOffsetXMm = Number(body?.priceOffsetXMm ?? body?.price_offset_x_mm ?? 0);
    const priceOffsetYMm = Number(body?.priceOffsetYMm ?? body?.price_offset_y_mm ?? 0);

    const showStoreName = pickBool(body, 'showStoreName', 'show_store_name', false);
    const storeNameText = String(body?.storeNameText ?? body?.store_name_text ?? '').trim().slice(0, 100);
    const rawStoreDirection = String(body?.storeNameDirection ?? body?.store_name_direction ?? 'bottom-to-top').trim();
    const storeNameDirection = ALLOWED_STORE_DIRECTIONS.has(rawStoreDirection) ? rawStoreDirection : 'bottom-to-top';
    const storeNameFontSizePt = Number(body?.storeNameFontSizePt ?? body?.store_name_font_size_pt ?? 5.5);
    const storeNameOffsetXMm = Number(body?.storeNameOffsetXMm ?? body?.store_name_offset_x_mm ?? 0);
    const storeNameOffsetYMm = Number(body?.storeNameOffsetYMm ?? body?.store_name_offset_y_mm ?? 0);

    const fontFamily = String(body?.fontFamily ?? body?.font_family ?? DEFAULT_FONT_FAMILY).trim().slice(0, 120) || DEFAULT_FONT_FAMILY;
    const storeNameFontFamily = String(body?.storeNameFontFamily ?? body?.store_name_font_family ?? fontFamily).trim().slice(0, 120) || fontFamily;
    const nameFontFamily = String(body?.nameFontFamily ?? body?.name_font_family ?? fontFamily).trim().slice(0, 120) || fontFamily;
    const priceFontFamily = String(body?.priceFontFamily ?? body?.price_font_family ?? fontFamily).trim().slice(0, 120) || fontFamily;
    const barcodeFontFamily = String(body?.barcodeFontFamily ?? body?.barcode_font_family ?? DEFAULT_MONO_FONT_FAMILY).trim().slice(0, 120) || DEFAULT_MONO_FONT_FAMILY;

    if (!Number.isFinite(qrSizeMm) || qrSizeMm < 4 || qrSizeMm > 60) {
        throw new Error('Ukuran QR Code harus antara 4–60 mm.');
    }
    if (!Number.isFinite(qrOffsetXMm) || qrOffsetXMm < -50 || qrOffsetXMm > 50 ||
        !Number.isFinite(qrOffsetYMm) || qrOffsetYMm < -50 || qrOffsetYMm > 50) {
        throw new Error('Geser QR Code harus antara -50 mm sampai +50 mm.');
    }
    if (!Number.isFinite(barcodeWidthMm) || barcodeWidthMm < 6 || barcodeWidthMm > 150) {
        throw new Error('Lebar Barcode harus antara 6–150 mm.');
    }
    if (!Number.isFinite(barcodeHeightMm) || barcodeHeightMm < 3 || barcodeHeightMm > 60) {
        throw new Error('Tinggi Barcode harus antara 3–60 mm.');
    }
    if (!Number.isFinite(barcodeFontSizePt) || barcodeFontSizePt < 3 || barcodeFontSizePt > 20) {
        throw new Error('Ukuran font kode barcode harus antara 3–20 pt.');
    }
    if (!Number.isFinite(barcodeOffsetXMm) || barcodeOffsetXMm < -50 || barcodeOffsetXMm > 50 ||
        !Number.isFinite(barcodeOffsetYMm) || barcodeOffsetYMm < -50 || barcodeOffsetYMm > 50) {
        throw new Error('Geser Barcode harus antara -50 mm sampai +50 mm.');
    }
    if (!Number.isFinite(nameFontSizePt) || nameFontSizePt < 3 || nameFontSizePt > 28) {
        throw new Error('Ukuran font nama label harus antara 3–28 pt.');
    }
    if (!Number.isFinite(nameOffsetXMm) || nameOffsetXMm < -50 || nameOffsetXMm > 50 ||
        !Number.isFinite(nameOffsetYMm) || nameOffsetYMm < -50 || nameOffsetYMm > 50) {
        throw new Error('Geser nama barang harus antara -50 mm sampai +50 mm.');
    }
    if (!Number.isFinite(priceFontSizePt) || priceFontSizePt < 3 || priceFontSizePt > 32) {
        throw new Error('Ukuran font harga harus antara 3–32 pt.');
    }
    if (!Number.isFinite(priceOffsetXMm) || priceOffsetXMm < -50 || priceOffsetXMm > 50 ||
        !Number.isFinite(priceOffsetYMm) || priceOffsetYMm < -50 || priceOffsetYMm > 50) {
        throw new Error('Geser harga barang harus antara -50 mm sampai +50 mm.');
    }
    if (!Number.isFinite(storeNameFontSizePt) || storeNameFontSizePt < 3 || storeNameFontSizePt > 28) {
        throw new Error('Ukuran font tulisan nama toko harus antara 3–28 pt.');
    }
    if (!Number.isFinite(storeNameOffsetXMm) || storeNameOffsetXMm < -50 || storeNameOffsetXMm > 50 ||
        !Number.isFinite(storeNameOffsetYMm) || storeNameOffsetYMm < -50 || storeNameOffsetYMm > 50) {
        throw new Error('Geser tulisan nama toko harus antara -50 mm sampai +50 mm.');
    }
    if (!Number.isFinite(nameWidthMm) || nameWidthMm < 0 || nameWidthMm > 150) {
        throw new Error('Lebar area nama label harus antara 0–150 mm.');
    }
    if (!Number.isFinite(priceWidthMm) || priceWidthMm < 0 || priceWidthMm > 150) {
        throw new Error('Lebar area harga harus antara 0–150 mm.');
    }

    const printerName = String(body?.printerName ?? body?.printer_name ?? '').trim().slice(0, 255);
    const isDefault = pickBool(body, 'isDefault', 'is_default', false);

    return {
        name,
        label_type: labelType,
        width_mm: widthMm,
        height_mm: heightMm,
        columns_count: columns,
        gap_mm: gapMm,
        padding_mm: paddingMm,
        show_qr: showQr ? 1 : 0,
        qr_position: qrPosition,
        qr_size_mm: qrSizeMm,
        qr_offset_x_mm: qrOffsetXMm,
        qr_offset_y_mm: qrOffsetYMm,
        show_barcode: showBarcode ? 1 : 0,
        barcode_position: barcodePosition,
        barcode_width_mm: barcodeWidthMm,
        barcode_height_mm: barcodeHeightMm,
        show_barcode_value: showBarcodeValue ? 1 : 0,
        barcode_font_size_pt: barcodeFontSizePt,
        barcode_offset_x_mm: barcodeOffsetXMm,
        barcode_offset_y_mm: barcodeOffsetYMm,
        show_product_name: showProductName ? 1 : 0,
        name_position: namePosition,
        name_font_size_pt: nameFontSizePt,
        name_width_mm: nameWidthMm,
        name_wrap: nameWrap ? 1 : 0,
        name_max_lines: nameMaxLines,
        show_name_unit: showNameUnit ? 1 : 0,
        name_offset_x_mm: nameOffsetXMm,
        name_offset_y_mm: nameOffsetYMm,
        show_price: showPrice ? 1 : 0,
        price_position: pricePosition,
        price_font_size_pt: priceFontSizePt,
        price_width_mm: priceWidthMm,
        show_price_unit: showPriceUnit ? 1 : 0,
        show_price_currency: showPriceCurrency ? 1 : 0,
        price_offset_x_mm: priceOffsetXMm,
        price_offset_y_mm: priceOffsetYMm,
        show_store_name: showStoreName ? 1 : 0,
        store_name_text: storeNameText,
        store_name_direction: storeNameDirection,
        store_name_font_size_pt: storeNameFontSizePt,
        store_name_offset_x_mm: storeNameOffsetXMm,
        store_name_offset_y_mm: storeNameOffsetYMm,
        font_family: fontFamily,
        store_name_font_family: storeNameFontFamily,
        name_font_family: nameFontFamily,
        price_font_family: priceFontFamily,
        barcode_font_family: barcodeFontFamily,
        printer_name: printerName || null,
        is_default: isDefault ? 1 : 0
    };
};

// Deteksi daftar printer yang terinstal di Windows / OS
const runExecFile = (cmd, args, timeout = 12000) => new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 1024 * 1024, timeout }, (error, stdout, stderr) => {
        if (error) {
            reject(new Error(String(stderr || error.message).trim()));
            return;
        }
        resolve(String(stdout || '').trim());
    });
});

async function detectOsPrinters() {
    const platform = process.platform;

    if (platform === 'win32') {
        const printerMap = new Map();
        let defaultPrinter = '';

        // 1. Ambil Default Printer dari Windows Registry (Instan & tanpa kendala izin WMI/CIM)
        try {
            const defOut = await runExecFile('reg.exe', [
                'query',
                'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows',
                '/v',
                'Device'
            ]);
            const defLine = defOut
                .split(/\r?\n/)
                .map(line => line.trim())
                .find(line => /^Device\s+REG_SZ\s+/i.test(line));
            if (defLine) {
                const rawVal = defLine.replace(/^Device\s+REG_SZ\s+/i, '').trim();
                defaultPrinter = rawVal.split(',')[0].trim();
            }
        } catch {
            // Abaikan jika kunci belum diatur
        }

        // 2. Ambil daftar printer dari HKCU Devices (mencakup printer lokal, USB, LAN, & jaringan user)
        try {
            const devOut = await runExecFile('reg.exe', [
                'query',
                'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Devices'
            ]);
            const lines = devOut.split(/\r?\n/);
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || line.startsWith('HKEY_')) continue;
                const match = line.match(/^(.+?)\s+REG_SZ\s+(.+)$/i);
                if (match) {
                    const name = match[1].trim();
                    const portInfo = match[2].trim();
                    const isRedirected = /\(redirected\s*\d*\)/i.test(name);
                    printerMap.set(name, {
                        name,
                        isDefault: name.toLowerCase() === defaultPrinter.toLowerCase(),
                        offline: false,
                        port: portInfo,
                        isRedirected
                    });
                }
            }
        } catch {
            // Lanjut ke HKLM jika HKCU gagal
        }

        // 3. Ambil daftar printer lokal dari HKLM Print\Printers
        try {
            const hklmOut = await runExecFile('reg.exe', [
                'query',
                'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers'
            ]);
            const lines = hklmOut.split(/\r?\n/);
            const prefix = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers\\';
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (line.toUpperCase().startsWith(prefix.toUpperCase())) {
                    const name = line.slice(prefix.length).trim();
                    if (name && !name.includes('\\') && !printerMap.has(name)) {
                        printerMap.set(name, {
                            name,
                            isDefault: name.toLowerCase() === defaultPrinter.toLowerCase(),
                            offline: false,
                            port: 'Local',
                            isRedirected: false
                        });
                    }
                }
            }
        } catch {
            // Abaikan jika tidak ada
        }

        // Urutkan: Default printer paling atas, lalu printer lokal/LAN utama (bukan redirected RDP lama), lalu sisanya alfabetis
        const sortedDetails = Array.from(printerMap.values()).sort((a, b) => {
            if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
            if (a.isRedirected !== b.isRedirected) return a.isRedirected ? 1 : -1;
            return a.name.localeCompare(b.name, 'id-ID');
        });

        return {
            platform: 'windows',
            printers: sortedDetails.map(p => p.name),
            printerDetails: sortedDetails,
            defaultPrinter
        };
    }

    // Linux / macOS menggunakan CUPS lpstat
    try {
        const out = await runExecFile('lpstat', ['-p', '-d']);
        const lines = out.split(/\r?\n/);
        const printers = [];
        let defaultPrinter = '';
        for (const line of lines) {
            const printerMatch = line.match(/^printer\s+(\S+)/i);
            if (printerMatch) {
                printers.push(printerMatch[1]);
            }
            const defaultMatch = line.match(/system default destination:\s*(\S+)/i);
            if (defaultMatch) {
                defaultPrinter = defaultMatch[1];
            }
        }
        return {
            platform,
            printers,
            printerDetails: printers.map(name => ({ name, isDefault: name === defaultPrinter, offline: false })),
            defaultPrinter
        };
    } catch {
        return {
            platform,
            printers: [],
            printerDetails: [],
            defaultPrinter: ''
        };
    }
}

async function setOsDefaultPrinter(printerName) {
    if (process.platform !== 'win32') return false;
    try {
        // Gunakan rundll32 printui.dll bawaan Windows (instan & tidak membutuhkan akses WMI/CIM)
        await runExecFile('rundll32.exe', ['printui.dll,PrintUIEntry', '/y', '/n', printerName]);
        return true;
    } catch {
        const encodedName = Buffer.from(JSON.stringify(printerName), 'utf8').toString('base64');
        const psScript = [
            '$ErrorActionPreference = "Stop"',
            `$name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedName}')) | ConvertFrom-Json`,
            '(New-Object -ComObject WScript.Network).SetDefaultPrinter([string]$name)'
        ].join('\n');
        const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
        await runExecFile('powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-EncodedCommand',
            encoded
        ]);
        return true;
    }
}

exports.getAllTemplates = async (req, res) => {
    try {
        await ensureBarcodeTemplatesTable();
        const [rows] = await db.query(
            'SELECT * FROM barcode_templates ORDER BY is_default DESC, updated_at DESC, id ASC'
        );
        return res.json({
            success: true,
            data: rows.map(mapRowToTemplate)
        });
    } catch (error) {
        console.error('Gagal mengambil daftar template barcode:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Gagal memuat daftar template barcode dari database.'
        });
    }
};

exports.getTemplateById = async (req, res) => {
    try {
        await ensureBarcodeTemplatesTable();
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
        }
        const [rows] = await db.query('SELECT * FROM barcode_templates WHERE id = ?', [id]);
        if (!rows.length) {
            return res.status(404).json({ success: false, message: 'Template barcode tidak ditemukan.' });
        }
        return res.json({ success: true, data: mapRowToTemplate(rows[0]) });
    } catch (error) {
        console.error('Gagal memuat detail template barcode:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.createTemplate = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await ensureBarcodeTemplatesTable(connection);
        const payload = validateAndNormalizePayload(req.body);

        await connection.beginTransaction();

        const [existingName] = await connection.query(
            'SELECT id FROM barcode_templates WHERE LOWER(name) = LOWER(?) LIMIT 1',
            [payload.name]
        );
        if (existingName.length > 0) {
            const existingId = Number(existingName[0].id);
            if (payload.is_default) {
                await connection.query('UPDATE barcode_templates SET is_default = 0 WHERE id != ?', [existingId]);
            }
            await connection.query(
                `UPDATE barcode_templates SET
                    name = ?, label_type = ?, width_mm = ?, height_mm = ?, columns_count = ?, gap_mm = ?, padding_mm = ?,
                    show_qr = ?, qr_position = ?, qr_size_mm = ?, qr_offset_x_mm = ?, qr_offset_y_mm = ?,
                    show_barcode = ?, barcode_position = ?, barcode_width_mm = ?, barcode_height_mm = ?, show_barcode_value = ?, barcode_font_size_pt = ?, barcode_offset_x_mm = ?, barcode_offset_y_mm = ?,
                    show_product_name = ?, name_position = ?, name_font_size_pt = ?, name_width_mm = ?, name_wrap = ?, name_max_lines = ?, show_name_unit = ?, name_offset_x_mm = ?, name_offset_y_mm = ?,
                    show_price = ?, price_position = ?, price_font_size_pt = ?, price_width_mm = ?, show_price_unit = ?, show_price_currency = ?, price_offset_x_mm = ?, price_offset_y_mm = ?,
                    show_store_name = ?, store_name_text = ?, store_name_direction = ?, store_name_font_size_pt = ?, store_name_offset_x_mm = ?, store_name_offset_y_mm = ?,
                    font_family = ?, store_name_font_family = ?, name_font_family = ?, price_font_family = ?, barcode_font_family = ?,
                    printer_name = ?, is_default = ?
                 WHERE id = ?`,
                [
                    payload.name, payload.label_type, payload.width_mm, payload.height_mm, payload.columns_count, payload.gap_mm, payload.padding_mm,
                    payload.show_qr, payload.qr_position, payload.qr_size_mm, payload.qr_offset_x_mm, payload.qr_offset_y_mm,
                    payload.show_barcode, payload.barcode_position, payload.barcode_width_mm, payload.barcode_height_mm, payload.show_barcode_value, payload.barcode_font_size_pt, payload.barcode_offset_x_mm, payload.barcode_offset_y_mm,
                    payload.show_product_name, payload.name_position, payload.name_font_size_pt, payload.name_width_mm, payload.name_wrap, payload.name_max_lines, payload.show_name_unit, payload.name_offset_x_mm, payload.name_offset_y_mm,
                    payload.show_price, payload.price_position, payload.price_font_size_pt, payload.price_width_mm, payload.show_price_unit, payload.show_price_currency, payload.price_offset_x_mm, payload.price_offset_y_mm,
                    payload.show_store_name, payload.store_name_text, payload.store_name_direction, payload.store_name_font_size_pt, payload.store_name_offset_x_mm, payload.store_name_offset_y_mm,
                    payload.font_family, payload.store_name_font_family, payload.name_font_family, payload.price_font_family, payload.barcode_font_family,
                    payload.printer_name, payload.is_default,
                    existingId
                ]
            );
            const [updatedRows] = await connection.query('SELECT * FROM barcode_templates WHERE id = ?', [existingId]);
            await connection.commit();
            return res.status(200).json({
                success: true,
                message: `Template "${payload.name}" berhasil diperbarui.`,
                data: mapRowToTemplate(updatedRows[0])
            });
        }

        if (payload.is_default) {
            await connection.query('UPDATE barcode_templates SET is_default = 0');
        }

        const [result] = await connection.query(
            `INSERT INTO barcode_templates (
                name, label_type, width_mm, height_mm, columns_count, gap_mm, padding_mm,
                show_qr, qr_position, qr_size_mm, qr_offset_x_mm, qr_offset_y_mm,
                show_barcode, barcode_position, barcode_width_mm, barcode_height_mm, show_barcode_value, barcode_font_size_pt, barcode_offset_x_mm, barcode_offset_y_mm,
                show_product_name, name_position, name_font_size_pt, name_width_mm, name_wrap, name_max_lines, show_name_unit, name_offset_x_mm, name_offset_y_mm,
                show_price, price_position, price_font_size_pt, price_width_mm, show_price_unit, show_price_currency, price_offset_x_mm, price_offset_y_mm,
                show_store_name, store_name_text, store_name_direction, store_name_font_size_pt, store_name_offset_x_mm, store_name_offset_y_mm,
                font_family, store_name_font_family, name_font_family, price_font_family, barcode_font_family,
                printer_name, is_default
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                payload.name, payload.label_type, payload.width_mm, payload.height_mm, payload.columns_count, payload.gap_mm, payload.padding_mm,
                payload.show_qr, payload.qr_position, payload.qr_size_mm, payload.qr_offset_x_mm, payload.qr_offset_y_mm,
                payload.show_barcode, payload.barcode_position, payload.barcode_width_mm, payload.barcode_height_mm, payload.show_barcode_value, payload.barcode_font_size_pt, payload.barcode_offset_x_mm, payload.barcode_offset_y_mm,
                payload.show_product_name, payload.name_position, payload.name_font_size_pt, payload.name_width_mm, payload.name_wrap, payload.name_max_lines, payload.show_name_unit, payload.name_offset_x_mm, payload.name_offset_y_mm,
                payload.show_price, payload.price_position, payload.price_font_size_pt, payload.price_width_mm, payload.show_price_unit, payload.show_price_currency, payload.price_offset_x_mm, payload.price_offset_y_mm,
                payload.show_store_name, payload.store_name_text, payload.store_name_direction, payload.store_name_font_size_pt, payload.store_name_offset_x_mm, payload.store_name_offset_y_mm,
                payload.font_family, payload.store_name_font_family, payload.name_font_family, payload.price_font_family, payload.barcode_font_family,
                payload.printer_name, payload.is_default
            ]
        );

        const [createdRows] = await connection.query(
            'SELECT * FROM barcode_templates WHERE id = ?',
            [result.insertId]
        );

        await connection.commit();

        return res.status(201).json({
            success: true,
            message: `Template "${payload.name}" berhasil ditambahkan ke database.`,
            data: mapRowToTemplate(createdRows[0])
        });
    } catch (error) {
        await connection.rollback();
        console.error('Gagal membuat template barcode:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Gagal menyimpan template barcode baru.'
        });
    } finally {
        connection.release();
    }
};

exports.updateTemplate = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await ensureBarcodeTemplatesTable(connection);
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
        }

        const payload = validateAndNormalizePayload(req.body);

        await connection.beginTransaction();

        const [existing] = await connection.query('SELECT id FROM barcode_templates WHERE id = ?', [id]);
        if (!existing.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Template yang akan diubah tidak ditemukan.' });
        }

        const [duplicateName] = await connection.query(
            'SELECT id FROM barcode_templates WHERE LOWER(name) = LOWER(?) AND id != ? LIMIT 1',
            [payload.name, id]
        );
        if (duplicateName.length > 0) {
            await connection.rollback();
            return res.status(409).json({
                success: false,
                message: `Nama template "${payload.name}" sudah digunakan oleh template lain.`
            });
        }

        if (payload.is_default) {
            await connection.query('UPDATE barcode_templates SET is_default = 0 WHERE id != ?', [id]);
        }

        await connection.query(
            `UPDATE barcode_templates SET
                name = ?, label_type = ?, width_mm = ?, height_mm = ?, columns_count = ?, gap_mm = ?, padding_mm = ?,
                show_qr = ?, qr_position = ?, qr_size_mm = ?, qr_offset_x_mm = ?, qr_offset_y_mm = ?,
                show_barcode = ?, barcode_position = ?, barcode_width_mm = ?, barcode_height_mm = ?, show_barcode_value = ?, barcode_font_size_pt = ?, barcode_offset_x_mm = ?, barcode_offset_y_mm = ?,
                show_product_name = ?, name_position = ?, name_font_size_pt = ?, name_width_mm = ?, name_wrap = ?, name_max_lines = ?, show_name_unit = ?, name_offset_x_mm = ?, name_offset_y_mm = ?,
                show_price = ?, price_position = ?, price_font_size_pt = ?, price_width_mm = ?, show_price_unit = ?, show_price_currency = ?, price_offset_x_mm = ?, price_offset_y_mm = ?,
                show_store_name = ?, store_name_text = ?, store_name_direction = ?, store_name_font_size_pt = ?, store_name_offset_x_mm = ?, store_name_offset_y_mm = ?,
                font_family = ?, store_name_font_family = ?, name_font_family = ?, price_font_family = ?, barcode_font_family = ?,
                printer_name = ?, is_default = ?
             WHERE id = ?`,
            [
                payload.name, payload.label_type, payload.width_mm, payload.height_mm, payload.columns_count, payload.gap_mm, payload.padding_mm,
                payload.show_qr, payload.qr_position, payload.qr_size_mm, payload.qr_offset_x_mm, payload.qr_offset_y_mm,
                payload.show_barcode, payload.barcode_position, payload.barcode_width_mm, payload.barcode_height_mm, payload.show_barcode_value, payload.barcode_font_size_pt, payload.barcode_offset_x_mm, payload.barcode_offset_y_mm,
                payload.show_product_name, payload.name_position, payload.name_font_size_pt, payload.name_width_mm, payload.name_wrap, payload.name_max_lines, payload.show_name_unit, payload.name_offset_x_mm, payload.name_offset_y_mm,
                payload.show_price, payload.price_position, payload.price_font_size_pt, payload.price_width_mm, payload.show_price_unit, payload.show_price_currency, payload.price_offset_x_mm, payload.price_offset_y_mm,
                payload.show_store_name, payload.store_name_text, payload.store_name_direction, payload.store_name_font_size_pt, payload.store_name_offset_x_mm, payload.store_name_offset_y_mm,
                payload.font_family, payload.store_name_font_family, payload.name_font_family, payload.price_font_family, payload.barcode_font_family,
                payload.printer_name, payload.is_default,
                id
            ]
        );

        const [updatedRows] = await connection.query('SELECT * FROM barcode_templates WHERE id = ?', [id]);
        await connection.commit();

        return res.json({
            success: true,
            message: `Template "${payload.name}" berhasil diperbarui.`,
            data: mapRowToTemplate(updatedRows[0])
        });
    } catch (error) {
        await connection.rollback();
        console.error('Gagal memperbarui template barcode:', error);
        return res.status(400).json({
            success: false,
            message: error.message || 'Gagal memperbarui template barcode.'
        });
    } finally {
        connection.release();
    }
};

exports.setDefaultTemplate = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await ensureBarcodeTemplatesTable(connection);
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
        }

        await connection.beginTransaction();
        const [rows] = await connection.query('SELECT * FROM barcode_templates WHERE id = ?', [id]);
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Template tidak ditemukan.' });
        }

        await connection.query('UPDATE barcode_templates SET is_default = 0');
        await connection.query('UPDATE barcode_templates SET is_default = 1 WHERE id = ?', [id]);
        const [updatedRows] = await connection.query('SELECT * FROM barcode_templates WHERE id = ?', [id]);
        await connection.commit();

        return res.json({
            success: true,
            message: `Template "${updatedRows[0].name}" dijadikan default.`,
            data: mapRowToTemplate(updatedRows[0])
        });
    } catch (error) {
        await connection.rollback();
        return res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
};

exports.deleteTemplate = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await ensureBarcodeTemplatesTable(connection);
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'ID template tidak valid.' });
        }

        await connection.beginTransaction();
        const [existing] = await connection.query('SELECT * FROM barcode_templates WHERE id = ?', [id]);
        if (!existing.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Template tidak ditemukan.' });
        }

        const wasDefault = Boolean(existing[0].is_default);
        const deletedName = existing[0].name;

        await connection.query('DELETE FROM barcode_templates WHERE id = ?', [id]);

        if (wasDefault) {
            const [remaining] = await connection.query(
                'SELECT id FROM barcode_templates ORDER BY updated_at DESC, id ASC LIMIT 1'
            );
            if (remaining.length > 0) {
                await connection.query('UPDATE barcode_templates SET is_default = 1 WHERE id = ?', [remaining[0].id]);
            }
        }

        await connection.commit();
        return res.json({
            success: true,
            message: `Template "${deletedName}" berhasil dihapus.`
        });
    } catch (error) {
        await connection.rollback();
        console.error('Gagal menghapus template barcode:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Gagal menghapus template barcode.'
        });
    } finally {
        connection.release();
    }
};

exports.getSystemPrinters = async (req, res) => {
    try {
        const result = await detectOsPrinters();
        return res.json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error('Gagal mendeteksi printer sistem/OS:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Tidak dapat mendeteksi printer pada sistem operasi.',
            printers: [],
            printerDetails: [],
            defaultPrinter: ''
        });
    }
};

exports.activateSystemPrinter = async (req, res) => {
    try {
        const printerName = String(req.body?.printerName || '').trim();
        if (!printerName) {
            return res.status(400).json({ success: false, message: 'Nama printer wajib diisi.' });
        }
        await setOsDefaultPrinter(printerName);
        return res.json({
            success: true,
            printer: printerName,
            message: `Printer "${printerName}" diatur sebagai printer aktif.`
        });
    } catch (error) {
        console.error('Gagal mengatur default printer OS:', error);
        return res.status(500).json({
            success: false,
            message: error.message || 'Gagal mengatur printer default pada sistem operasi.'
        });
    }
};
