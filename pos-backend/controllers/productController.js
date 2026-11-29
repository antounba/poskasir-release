// File: controllers/productController.js
const db = require('../config/db');

let isGambarColumnAvailable = null;
const checkHasGambarColumn = async (conn) => {
    if (isGambarColumnAvailable === true) return true;
    try {
        const client = conn || db;
        const [cols] = await client.query("SHOW COLUMNS FROM item_products LIKE 'gambar'");
        if (cols.length > 0) {
            isGambarColumnAvailable = true;
            return true;
        }
        await client.query("ALTER TABLE item_products ADD COLUMN gambar VARCHAR(255) NULL AFTER keterangan");
        isGambarColumnAvailable = true;
        console.log("✅ Kolom 'gambar' berhasil ditambahkan ke item_products");
        return true;
    } catch (err) {
        return false;
    }
};
checkHasGambarColumn(db);

exports.uploadImage = (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, message: 'Tidak ada file gambar yang diunggah.' });
        }
        const filename = `products/${req.file.filename}`;
        return res.json({
            success: true,
            message: 'Gambar berhasil diunggah!',
            filename: filename,
            url: `/uploads/${filename}`
        });
    } catch (err) {
        console.error('Error uploadImage:', err);
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.getAll = async (req, res) => {
    try {
        const [productRows] = await db.query(`
            SELECT p.*,
                   CASE
                       WHEN LOWER(COALESCE(p.tipe_item, '')) = 'jasa' THEN 0
                       ELSE COALESCE(sc.saldo_stok, 0)
                   END AS stok
            FROM item_products p
            LEFT JOIN (
                SELECT product_id, saldo_stok
                FROM stock_cards
                WHERE id IN (SELECT MAX(id) FROM stock_cards GROUP BY product_id)
            ) sc ON p.id = sc.product_id
            ORDER BY p.id DESC
        `);
        const [unitRows] = await db.query(
            'SELECT * FROM item_units ORDER BY product_id, is_default_unit DESC, id'
        );
        const [priceRows] = await db.query(
            'SELECT * FROM item_prices ORDER BY product_id, unit_name, min_qty, id'
        );

        const productsMap = new Map(productRows.map(row => [Number(row.id), {
            id: row.id,
            kode_item: row.kode_item,
            code: row.kode_item,
            nama_item: row.nama_item,
            nama_barang: row.nama_item,
            name: row.nama_item,
            jenis: row.jenis,
            merek: row.merek,
            rak: row.rak,
            tipe_item: row.tipe_item,
            hpp_system: row.hpp_system,
            status_jual: row.status_jual,
            keterangan: row.keterangan,
            gambar: row.gambar || null,
            image: row.gambar || null,
            stok: row.stok,
            stock: row.stok,
            item_prices: [],
            item_units: []
        }]));

        unitRows.forEach(row => {
            const product = productsMap.get(Number(row.product_id));
            if (!product) return;
            product.item_units.push({
                id: row.id,
                nama_satuan: row.nama_satuan,
                unit_name: row.nama_satuan,
                konversi: row.konversi || 1,
                barcode: row.barcode,
                harga_pokok: row.harga_pokok,
                is_default_unit: row.is_default_unit || 0
            });
        });

        priceRows.forEach(row => {
            const product = productsMap.get(Number(row.product_id));
            if (!product) return;
            const storedPriceType = String(row.tipe_harga || '');
            const storedLevel = storedPriceType.match(/^Level Harga \((.+)\)$/);
            const isLevelPrice = storedPriceType === 'Level Harga' || storedLevel;
            product.item_prices.push({
                id: row.id,
                unit_name: row.unit_name,
                harga_jual: row.harga_jual,
                min_qty: Number(row.min_qty) || 1,
                tipe_harga: isLevelPrice
                    ? `Level Harga (${storedLevel?.[1] || `level_${Number(row.min_qty) || 1}`})`
                    : row.tipe_harga,
                barcode: product.item_units.find(unit => unit.nama_satuan === row.unit_name)?.barcode || null
            });
        });

        productsMap.forEach(product => {
            const priceTypes = product.item_prices.map(price => String(price.tipe_harga || ''));
            if (priceTypes.includes('Berdasarkan Jumlah')) {
                product.tipe_harga = 'Berdasarkan Jumlah';
            } else if (priceTypes.some(type => type.startsWith('Level Harga ('))) {
                product.tipe_harga = 'Level Harga';
            } else {
                product.tipe_harga = 'Berdasarkan Satuan';
            }
            const defaultUnit = product.item_units.find(unit => Number(unit.is_default_unit) === 1) || product.item_units[0];
            product.barcode = defaultUnit?.barcode || product.kode_item;
            product.harga_jual = product.item_prices.find(price =>
                price.unit_name === defaultUnit?.nama_satuan &&
                price.tipe_harga === 'Berdasarkan Satuan'
            )?.harga_jual || product.item_prices[0]?.harga_jual || 0;
        });

        res.json({ success: true, data: Array.from(productsMap.values()) });
    } catch (err) {
        console.error('Error getAll Products:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

const getNextItemCode = async (queryable, itemType) => {
    const prefix = itemType === 'Jasa' ? 'JS' : 'BRG';
    const [rows] = await queryable.query(
        'SELECT kode_item FROM item_products WHERE kode_item LIKE ?',
        [`${prefix}%`]
    );
    const largestNumber = rows.reduce((largest, row) => {
        const suffix = String(row.kode_item || '').slice(prefix.length);
        if (!/^\d+$/.test(suffix)) return largest;
        return Math.max(largest, Number(suffix));
    }, 0);
    return `${prefix}${String(largestNumber + 1).padStart(6, '0')}`;
};

exports.getNextCode = async (req, res) => {
    try {
        const itemType = String(req.query.tipe_item || 'Barang') === 'Jasa' ? 'Jasa' : 'Barang';
        const kode_item = await getNextItemCode(db, itemType);
        res.json({ success: true, data: { kode_item } });
    } catch (error) {
        console.error('Gagal membuat kode item berikutnya:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const validateItemIdentifiers = async (connection, kodeItem, barcodes, excludeProductId = null) => {
    const cleanKode = String(kodeItem || '').trim();
    const cleanBarcodes = (Array.isArray(barcodes) ? barcodes : []).map(v => String(v || '').trim()).filter(Boolean);
    const normalizedBarcodes = cleanBarcodes.map(v => v.toLocaleLowerCase('id-ID'));
    const duplicateBarcodeInForm = normalizedBarcodes.find((value, index) => normalizedBarcodes.indexOf(value) !== index);
    if (duplicateBarcodeInForm) {
        return `Barcode "${cleanBarcodes[normalizedBarcodes.indexOf(duplicateBarcodeInForm)]}" terduplikasi antar satuan.`;
    }

    const identifiers = [...new Set([cleanKode, ...cleanBarcodes].filter(Boolean))];
    if (identifiers.length === 0) return 'Kode item tidak boleh kosong.';

    const lowerIdentifiers = identifiers.map(v => v.toLocaleLowerCase('id-ID'));
    const exclusion = excludeProductId ? ' AND id != ?' : '';
    const productParams = excludeProductId ? [lowerIdentifiers, excludeProductId] : [lowerIdentifiers];
    const [existingCodes] = await connection.query(
        `SELECT kode_item FROM item_products WHERE LOWER(kode_item) IN (?)${exclusion}`,
        productParams
    );
    if (existingCodes.length) return `Kode/barcode "${existingCodes[0].kode_item}" sudah digunakan sebagai kode barang lain.`;

    const unitExclusion = excludeProductId ? ' AND product_id != ?' : '';
    const unitParams = excludeProductId ? [lowerIdentifiers, excludeProductId] : [lowerIdentifiers];
    const [existingUnitBarcodes] = await connection.query(
        `SELECT barcode FROM item_units WHERE barcode IS NOT NULL AND barcode != '' AND LOWER(barcode) IN (?)${unitExclusion}`,
        unitParams
    );
    if (existingUnitBarcodes.length) return `Kode/barcode "${existingUnitBarcodes[0].barcode}" sudah digunakan pada satuan barang lain.`;

    const legacyExclusion = excludeProductId ? ' AND id != ?' : '';
    const legacyParams = excludeProductId ? [lowerIdentifiers, excludeProductId] : [lowerIdentifiers];
    const [legacyBarcodes] = await connection.query(
        `SELECT barcode FROM products WHERE barcode IS NOT NULL AND barcode != "" AND LOWER(barcode) IN (?)${legacyExclusion}`,
        legacyParams
    );
    if (legacyBarcodes.length) return `Kode/barcode "${legacyBarcodes[0].barcode}" sudah digunakan pada data produk lain.`;
    return null;
};

const validateLegacyBarcode = async (connection, barcode, excludeLegacyId = null) => {
    const cleanBarcode = String(barcode || '').trim();
    if (!cleanBarcode) return 'Barcode wajib diisi.';
    const legacyExclusion = excludeLegacyId ? ' AND id != ?' : '';
    const legacyParams = excludeLegacyId ? [cleanBarcode, excludeLegacyId] : [cleanBarcode];
    const [existingLegacy] = await connection.query(
        `SELECT barcode FROM products WHERE LOWER(barcode) = LOWER(?)${legacyExclusion}`,
        legacyParams
    );
    if (existingLegacy.length) return `Barcode "${cleanBarcode}" sudah digunakan produk lain.`;

    const [existingCodes] = await connection.query(
        'SELECT kode_item FROM item_products WHERE LOWER(kode_item) = LOWER(?)',
        [cleanBarcode]
    );
    if (existingCodes.length) return `Barcode "${cleanBarcode}" sudah digunakan sebagai kode barang.`;

    const [existingUnitBarcodes] = await connection.query(
        `SELECT barcode FROM item_units WHERE barcode IS NOT NULL AND barcode != "" AND LOWER(barcode) = LOWER(?)`,
        [cleanBarcode]
    );
    if (existingUnitBarcodes.length) return `Barcode "${cleanBarcode}" sudah digunakan pada satuan barang lain.`;
    return null;
};

exports.create = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const { barcode, nama_barang, jenis, unit_id, harga_beli, harga_jual, stok, stok_minimal } = req.body;
        const cleanBarcode = String(barcode || '').trim().toUpperCase();
        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Data kode barang sedang disimpan. Coba kembali.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;
        const barcodeError = await validateLegacyBarcode(connection, cleanBarcode);
        if (barcodeError) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: barcodeError });
        }
        await connection.query(
            `INSERT INTO products (barcode, nama_barang, jenis, unit_id, harga_beli, harga_jual, stok, stok_minimal) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [cleanBarcode, nama_barang, jenis || 'barang', unit_id || null, harga_beli || 0, harga_jual, jenis === 'jasa' ? 0 : (stok || 0), stok_minimal || 5]
        );
        await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: 'Produk berhasil ditambahkan!' });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        console.error('Gagal membuat produk:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        try {
            if (identifierLockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
        } catch (releaseError) {
            console.error('Gagal melepas lock kode item:', releaseError);
        } finally {
            connection.release();
        }
    }
};

exports.update = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const { barcode, nama_barang, jenis, unit_id, harga_beli, harga_jual, stok, stok_minimal } = req.body;
        const cleanBarcode = String(barcode || '').trim().toUpperCase();
        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Data kode barang sedang disimpan. Coba kembali.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;
        const barcodeError = await validateLegacyBarcode(connection, cleanBarcode, req.params.id);
        if (barcodeError) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: barcodeError });
        }
        await connection.query(
            `UPDATE products SET barcode=?, nama_barang=?, jenis=?, unit_id=?, harga_beli=?, harga_jual=?, stok=?, stok_minimal=? WHERE id=?`,
            [cleanBarcode, nama_barang, jenis, unit_id || null, harga_beli, harga_jual, jenis === 'jasa' ? 0 : stok, stok_minimal, req.params.id]
        );
        await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: 'Produk berhasil diperbarui!' });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        console.error('Gagal memperbarui produk:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        try {
            if (identifierLockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
        } catch (releaseError) {
            console.error('Gagal melepas lock kode item:', releaseError);
        } finally {
            connection.release();
        }
    }
};

exports.delete = async (req, res) => {
    try {
        await db.query('DELETE FROM item_prices WHERE product_id = ?', [req.params.id]);
        await db.query('DELETE FROM item_units WHERE product_id = ?', [req.params.id]);
        await db.query('DELETE FROM item_products WHERE id = ?', [req.params.id]);
        await db.query('DELETE FROM products WHERE id = ?', [req.params.id]);
        res.json({ success: true, message: 'Produk berhasil dihapus!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

const saveItemPrices = async (connection, productId, skemaHarga) => {
    const tipeHarga = skemaHarga?.tipeHarga || 'Berdasarkan Satuan';
    if (tipeHarga === 'Berdasarkan Jumlah') {
        for (const tier of skemaHarga.qtyTierList || []) {
            const price = Number(tier.harga_jual);
            if (!Number.isFinite(price) || price <= 0) continue;
            await connection.query(
                `INSERT INTO item_prices (product_id, tipe_harga, unit_name, harga_jual, margin_persen, min_qty)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    productId,
                    'Berdasarkan Jumlah',
                    tier.unit_name || 'Pcs',
                    price,
                    0,
                    Math.max(1, Number(tier.min_qty) || 1)
                ]
            );
        }
        return;
    }

    if (tipeHarga === 'Level Harga') {
        for (const [unitName, levels] of Object.entries(skemaHarga.levelHargaList || {})) {
            if (!levels || typeof levels !== 'object' || Array.isArray(levels)) continue;
            for (const [levelKey, price] of Object.entries(levels)) {
                if (price === '' || price === null || price === undefined) continue;
                const numericPrice = Number(price);
                if (!Number.isFinite(numericPrice) || numericPrice <= 0) continue;
                const levelNumber = Number(String(levelKey).match(/(\d+)$/)?.[1]);
                if (!Number.isInteger(levelNumber) || levelNumber < 1) {
                    throw new Error(`Level harga "${levelKey}" harus berakhiran nomor, misalnya level_1.`);
                }
                await connection.query(
                    `INSERT INTO item_prices (product_id, tipe_harga, unit_name, harga_jual, margin_persen, min_qty)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [productId, 'Level Harga', unitName, numericPrice, 0, levelNumber]
                );
            }
        }
        return;
    }

    for (const price of skemaHarga.hargaJualList || []) {
        const unitName = String(price.unit_name || '').trim();
        const numericPrice = Number(price.harga_jual);
        if (!unitName || !Number.isFinite(numericPrice) || numericPrice <= 0) continue;
        await connection.query(
            `INSERT INTO item_prices (product_id, tipe_harga, unit_name, harga_jual, margin_persen, min_qty)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [productId, 'Berdasarkan Satuan', unitName, numericPrice, 0, 1]
        );
    }
};

const insertItemUnits = async (connection, productId, satuanList) => {
    for (const unit of satuanList || []) {
        const barcode = String(unit.barcode || '').trim();
        await connection.query(
            `INSERT INTO item_units (product_id, nama_satuan, konversi, barcode, harga_pokok, is_default_unit)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
                productId,
                unit.nama_satuan || 'Pcs',
                Math.max(1, Number(unit.konversi) || 1),
                barcode || null,
                Number(unit.harga_pokok) || 0,
                unit.is_default_unit ? 1 : 0
            ]
        );
    }
};

const acquireItemIdentifierLock = async (connection) => {
    const [rows] = await connection.query('SELECT GET_LOCK(?, 5) AS acquired', ['pos_item_identifiers']);
    return Number(rows?.[0]?.acquired) === 1;
};

exports.createItemMahir = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const { dataUmum = {}, satuanList = [], skemaHarga = {} } = req.body || {};
        if (!String(dataUmum.nama_item || '').trim()) {
            return res.status(400).json({ success: false, message: 'Nama item wajib diisi.' });
        }

        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Nomor item sedang digunakan. Coba simpan kembali.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;

        const tipeItem = dataUmum.tipe_item === 'Jasa' ? 'Jasa' : 'Barang';
        const kodeItem = String(dataUmum.kode_item || '').trim().toUpperCase() || await getNextItemCode(connection, tipeItem);
        const barcodes = (Array.isArray(satuanList) ? satuanList : []).map(unit => String(unit.barcode || '').trim().toUpperCase()).filter(Boolean);
        const identifierError = await validateItemIdentifiers(connection, kodeItem, barcodes);
        if (identifierError) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: identifierError });
        }

        const hasGambarCol = await checkHasGambarColumn(connection);
        let result;
        if (hasGambarCol) {
            [result] = await connection.query(
                `INSERT INTO item_products
                 (tipe_item, kode_item, nama_item, jenis, merek, rak, hpp_system, pajak_include, keterangan, gambar, status_jual, is_serial)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    tipeItem,
                    kodeItem,
                    String(dataUmum.nama_item).trim(),
                    dataUmum.jenis || '',
                    dataUmum.merek || '',
                    dataUmum.rak || '',
                    dataUmum.hpp_system || 'FIFO',
                    0,
                    dataUmum.keterangan || '',
                    dataUmum.gambar || null,
                    'Masih dijual',
                    0
                ]
            );
        } else {
            [result] = await connection.query(
                `INSERT INTO item_products
                 (tipe_item, kode_item, nama_item, jenis, merek, rak, hpp_system, pajak_include, keterangan, status_jual, is_serial)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    tipeItem,
                    kodeItem,
                    String(dataUmum.nama_item).trim(),
                    dataUmum.jenis || '',
                    dataUmum.merek || '',
                    dataUmum.rak || '',
                    dataUmum.hpp_system || 'FIFO',
                    0,
                    dataUmum.keterangan || '',
                    'Masih dijual',
                    0
                ]
            );
        }

        await insertItemUnits(connection, result.insertId, satuanList);
        await saveItemPrices(connection, result.insertId, skemaHarga);
        await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: 'Item Mahir berhasil disimpan!', kode_item: kodeItem });
    } catch (error) {
        if (transactionStarted) await connection.rollback();
        console.error('Error createItemMahir:', error);
        res.status(500).json({ success: false, message: error.sqlMessage || error.message });
    } finally {
        try {
            if (identifierLockAcquired) {
                await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
            }
        } catch (releaseError) {
            console.error('Gagal melepas lock kode item:', releaseError);
        } finally {
            connection.release();
        }
    }
};

// Inline Update Harga Jual (untuk DataTable di Frontend)
exports.inlineUpdate = async (req, res) => {
    try {
        const { field, value, priceId } = req.body;
        const productId = req.params.id;

        if (field === 'harga_jual') {
            if (priceId) {
                await db.query('UPDATE item_prices SET harga_jual = ? WHERE id = ?', [value, priceId]);
            } else {
                await db.query('UPDATE item_prices SET harga_jual = ? WHERE product_id = ?', [value, productId]);
            }
        }

        res.json({ success: true, message: 'Data berhasil diperbarui!' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// Update Cepat Harga Jual dan/atau Harga Pokok (HPP) langsung tersimpan ke Database Master
exports.quickPriceUpdate = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const productId = Number.parseInt(req.params.id, 10);
        const { harga_jual, harga_pokok, unit_name } = req.body;

        if (!productId || isNaN(productId)) {
            return res.status(400).json({ success: false, message: 'ID produk tidak valid.' });
        }

        const safeHargaJual = parseFloat(harga_jual);
        const safeHargaPokok = parseFloat(harga_pokok);

        // Update Harga Jual di master item_prices & products
        if (!isNaN(safeHargaJual) && safeHargaJual >= 0) {
            if (unit_name) {
                await connection.query(
                    'UPDATE item_prices SET harga_jual = ? WHERE product_id = ? AND unit_name = ?',
                    [safeHargaJual, productId, unit_name]
                );
            } else {
                await connection.query(
                    'UPDATE item_prices SET harga_jual = ? WHERE product_id = ?',
                    [safeHargaJual, productId]
                );
            }
            await connection.query(
                'UPDATE products SET harga_jual = ? WHERE id = ?',
                [safeHargaJual, productId]
            ).catch(() => {});
        }

        // Update Harga Pokok (HPP / Beli) di master item_units & products
        if (!isNaN(safeHargaPokok) && safeHargaPokok >= 0) {
            if (unit_name) {
                await connection.query(
                    'UPDATE item_units SET harga_pokok = ? WHERE product_id = ? AND nama_satuan = ?',
                    [safeHargaPokok, productId, unit_name]
                );
            } else {
                await connection.query(
                    'UPDATE item_units SET harga_pokok = ? WHERE product_id = ?',
                    [safeHargaPokok, productId]
                );
            }
            await connection.query(
                'UPDATE products SET harga_beli = ? WHERE id = ?',
                [safeHargaPokok, productId]
            ).catch(() => {});
        }

        await connection.commit();
        res.json({
            success: true,
            message: 'Harga jual dan harga pokok berhasil disimpan ke database master!'
        });
    } catch (err) {
        await connection.rollback();
        console.error('Error quickPriceUpdate:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
};

// Update Item Mahir (Transaction)
exports.updateItemMahir = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const productId = req.params.id;
        const { dataUmum = {}, satuanList = [], skemaHarga = {} } = req.body || {};
        if (!String(dataUmum.nama_item || '').trim()) {
            return res.status(400).json({ success: false, message: 'Nama item wajib diisi.' });
        }

        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Kode item sedang digunakan. Coba simpan kembali.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;

        const tipeItem = dataUmum.tipe_item === 'Jasa' ? 'Jasa' : 'Barang';
        const [currentRows] = await connection.query(
            'SELECT kode_item FROM item_products WHERE id = ?',
            [productId]
        );
        if (!currentRows.length) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Item tidak ditemukan.' });
        }
        const kodeItem = String(dataUmum.kode_item || '').trim().toUpperCase() ||
            currentRows[0].kode_item ||
            await getNextItemCode(connection, tipeItem);
        const barcodes = (Array.isArray(satuanList) ? satuanList : []).map(unit => String(unit.barcode || '').trim().toUpperCase()).filter(Boolean);
        const identifierError = await validateItemIdentifiers(connection, kodeItem, barcodes, productId);
        if (identifierError) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: identifierError });
        }

        const hasGambarCol = await checkHasGambarColumn(connection);
        if (hasGambarCol) {
            await connection.query(
                `UPDATE item_products 
                 SET tipe_item=?, kode_item=?, nama_item=?, jenis=?, merek=?, rak=?, hpp_system=?, keterangan=?, gambar=? 
                 WHERE id=?`,
                [
                    tipeItem, kodeItem, String(dataUmum.nama_item).trim(),
                    dataUmum.jenis || '', dataUmum.merek || '', dataUmum.rak || '',
                    dataUmum.hpp_system || 'FIFO', dataUmum.keterangan || '',
                    dataUmum.gambar !== undefined ? dataUmum.gambar : null,
                    productId
                ]
            );
        } else {
            await connection.query(
                `UPDATE item_products 
                 SET tipe_item=?, kode_item=?, nama_item=?, jenis=?, merek=?, rak=?, hpp_system=?, keterangan=? 
                 WHERE id=?`,
                [
                    tipeItem, kodeItem, String(dataUmum.nama_item).trim(),
                    dataUmum.jenis || '', dataUmum.merek || '', dataUmum.rak || '',
                    dataUmum.hpp_system || 'FIFO', dataUmum.keterangan || '',
                    productId
                ]
            );
        }

        await connection.query('DELETE FROM item_units WHERE product_id = ?', [productId]);
        await connection.query('DELETE FROM item_prices WHERE product_id = ?', [productId]);
        await insertItemUnits(connection, productId, satuanList);
        await saveItemPrices(connection, productId, skemaHarga);

        await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: 'Item Mahir berhasil diperbarui!', kode_item: kodeItem });
    } catch (error) {
        if (transactionStarted) await connection.rollback();
        console.error('Error updateItemMahir:', error);
        res.status(500).json({ success: false, message: error.sqlMessage || error.message });
    } finally {
        try {
            if (identifierLockAcquired) {
                await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
            }
        } catch (releaseError) {
            console.error('Gagal melepas lock kode item:', releaseError);
        } finally {
            connection.release();
        }
    }
};

exports.importItems = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const sourceItems = req.body?.items;
        if (!Array.isArray(sourceItems) || sourceItems.length === 0 || sourceItems.length > 500) {
            return res.status(400).json({
                success: false,
                message: 'File harus berisi 1 sampai 500 baris barang.'
            });
        }

        const items = sourceItems.map((source, index) => {
            const rowNumber = index + 2;
            const name = String(source?.nama_item || '').trim();
            const itemType = (source?.tipe_item === 'Jasa' || String(source?.jenis || '').toLowerCase() === 'jasa') ? 'Jasa' : 'Barang';
            const unit = String(source?.satuan_dasar || source?.satuan || 'Pcs').trim();
            const rawBuy = Number(source?.hpp_dasar !== undefined && source?.hpp_dasar !== '' && source?.hpp_dasar !== null ? source.hpp_dasar : source?.harga_beli);
            const buyPrice = Number.isFinite(rawBuy) && rawBuy >= 0 ? rawBuy : 0;
            const rawSell = Number(source?.harga_jual_dasar !== undefined && source?.harga_jual_dasar !== '' && source?.harga_jual_dasar !== null ? source.harga_jual_dasar : source?.harga_jual);
            const sellPrice = Number.isFinite(rawSell) && rawSell > 0 ? rawSell : 0;
            const baseBarcode = String(source?.barcode_dasar !== undefined && source?.barcode_dasar !== '' ? source.barcode_dasar : (source?.barcode || '')).trim();

            const extraUnits = [
                {
                    name: String(source?.satuan_2 || source?.satuan_pak || '').trim(),
                    barcode: String(source?.barcode_2 !== undefined && source?.barcode_2 !== '' ? source.barcode_2 : (source?.barcode_pak || '')).trim(),
                    configured: [source?.satuan_2, source?.satuan_pak, source?.barcode_2, source?.barcode_pak, source?.konversi_2, source?.konversi_pak, source?.harga_jual_2, source?.harga_jual_pak]
                        .some(value => value !== '' && value !== null && value !== undefined),
                    conversion: (source?.konversi_2 ?? source?.konversi_pak) === '' || (source?.konversi_2 ?? source?.konversi_pak) === null || (source?.konversi_2 ?? source?.konversi_pak) === undefined
                        ? null
                        : Number(source?.konversi_2 ?? source?.konversi_pak),
                    sellPrice: (source?.harga_jual_2 ?? source?.harga_jual_pak) === '' || (source?.harga_jual_2 ?? source?.harga_jual_pak) === null || (source?.harga_jual_2 ?? source?.harga_jual_pak) === undefined
                        ? null
                        : Number(source?.harga_jual_2 ?? source?.harga_jual_pak),
                    costPrice: (source?.hpp_2 ?? source?.hpp_pak) === '' || (source?.hpp_2 ?? source?.hpp_pak) === null || (source?.hpp_2 ?? source?.hpp_pak) === undefined
                        ? null
                        : Number(source?.hpp_2 ?? source?.hpp_pak)
                },
                {
                    name: String(source?.satuan_3 || source?.satuan_gross || '').trim(),
                    barcode: String(source?.barcode_3 !== undefined && source?.barcode_3 !== '' ? source.barcode_3 : (source?.barcode_gross || '')).trim(),
                    configured: [source?.satuan_3, source?.satuan_gross, source?.barcode_3, source?.barcode_gross, source?.konversi_3, source?.konversi_gross, source?.harga_jual_3, source?.harga_jual_gross]
                        .some(value => value !== '' && value !== null && value !== undefined),
                    conversion: (source?.konversi_3 ?? source?.konversi_gross) === '' || (source?.konversi_3 ?? source?.konversi_gross) === null || (source?.konversi_3 ?? source?.konversi_gross) === undefined
                        ? null
                        : Number(source?.konversi_3 ?? source?.konversi_gross),
                    sellPrice: (source?.harga_jual_3 ?? source?.harga_jual_gross) === '' || (source?.harga_jual_3 ?? source?.harga_jual_gross) === null || (source?.harga_jual_3 ?? source?.harga_jual_gross) === undefined
                        ? null
                        : Number(source?.harga_jual_3 ?? source?.harga_jual_gross),
                    costPrice: (source?.hpp_3 ?? source?.hpp_gross) === '' || (source?.hpp_3 ?? source?.hpp_gross) === null || (source?.hpp_3 ?? source?.hpp_gross) === undefined
                        ? null
                        : Number(source?.hpp_3 ?? source?.hpp_gross)
                }
            ];
            const configuredExtraUnits = extraUnits.filter(unit => unit.configured);
            const unitList = [
                { nama_satuan: unit, konversi: 1, barcode: baseBarcode, is_default_unit: true }
            ];
            configuredExtraUnits.forEach(extraUnit => {
                unitList.push({
                    nama_satuan: extraUnit.name,
                    konversi: extraUnit.conversion,
                    barcode: extraUnit.barcode,
                    is_default_unit: false,
                    harga_jual: extraUnit.sellPrice,
                    costPrice: extraUnit.costPrice
                });
            });
            const unitNames = unitList.map(unit => String(unit.nama_satuan || '').toLocaleLowerCase('id-ID'));
            const validUnits = unitList.every((unit, index) =>
                unit.nama_satuan.length > 0 && unit.nama_satuan.length <= 20 &&
                (index === 0 || (Number.isSafeInteger(unit.konversi) && unit.konversi > 1)) &&
                unitNames.indexOf(unitNames[index]) === index &&
                String(unit.barcode || '').length <= 50 &&
                (unit.harga_jual === undefined || unit.harga_jual === null ||
                    (Number.isFinite(unit.harga_jual) && unit.harga_jual > 0))
            );
            const pricingMode = String(source?.tipe_harga || 'Berdasarkan Satuan').trim();
            const quantityPrice = source?.harga_jumlah === '' || source?.harga_jumlah === null || source?.harga_jumlah === undefined
                ? null
                : Number(source.harga_jumlah);
            const minimumQuantity = source?.min_qty === '' || source?.min_qty === null || source?.min_qty === undefined
                ? 2
                : Number(source.min_qty);
            const levelPrices = Object.fromEntries([1, 2].map(level => {
                const rawPrice = source?.[`harga_level_${level}`];
                return [`level_${level}`, rawPrice === '' || rawPrice === null || rawPrice === undefined ? null : Number(rawPrice)];
            }));
            const openingStock = Number(source?.stok_awal ?? 0);
            const openingStockUnit = String(source?.satuan_stok_awal || source?.stok_awal_satuan || unit).trim();
            const code = String(source?.kode_item || '').trim();
            const validPricingMode = ['Berdasarkan Satuan', 'Berdasarkan Jumlah', 'Level Harga'].includes(pricingMode);
            const validQuantityPrice = pricingMode !== 'Berdasarkan Jumlah' ||
                (Number.isFinite(quantityPrice) && quantityPrice > 0 &&
                    Number.isInteger(minimumQuantity) && minimumQuantity >= 2);
            const selectedLevelPrices = Object.values(levelPrices).filter(price => price !== null);
            const validLevelPrices = pricingMode !== 'Level Harga' ||
                (selectedLevelPrices.length > 0 && selectedLevelPrices.every(price => Number.isFinite(price) && price > 0));
            const isJasa = itemType === 'Jasa';
            const validBuyPrice = isJasa || (Number.isFinite(buyPrice) && buyPrice >= 0);
            const invalid = !name || name.length > 150 ||
                code.length > 50 || !unit || unit.length > 20 || !validUnits ||
                !validBuyPrice ||
                !Number.isFinite(sellPrice) || sellPrice <= 0 ||
                !validPricingMode || !validQuantityPrice || !validLevelPrices ||
                !Number.isInteger(openingStock) || openingStock < 0;
            if (invalid) {
                const reasons = [];
                if (!name || name.length > 150) reasons.push('nama barang kosong / > 150 karakter');
                if (code.length > 50) reasons.push('kode item > 50 karakter');
                if (!unit || unit.length > 20) reasons.push('satuan dasar kosong / > 20 karakter');
                if (!validUnits) reasons.push('satuan/konversi/barcode (> 50 karakter) tidak valid');
                if (!validBuyPrice) reasons.push('harga beli tidak valid');
                if (!Number.isFinite(sellPrice) || sellPrice <= 0) reasons.push('harga jual dasar harus > 0');
                if (!validPricingMode || !validQuantityPrice || !validLevelPrices) reasons.push('skema harga tidak valid');
                if (!Number.isInteger(openingStock) || openingStock < 0) reasons.push('stok awal harus bilangan bulat >= 0');
                throw new Error(`Baris ${rowNumber}: ${reasons.join(', ') || 'data barang atau skema harga tidak valid'}.`);
            }

            // Hitung harga pokok (HPP):
            // Jika dipanggil via API langsung tanpa kalkulasi hpp_dasar terpisah dan ada konversi kemasan,
            // maka harga_beli dihitung dari harga kemasan terbesar dibagi rasio konversi terbesarnya.
            let baseCost = isJasa ? 0 : buyPrice;
            if (!isJasa && buyPrice > 0) {
                const validConversions = configuredExtraUnits
                    .map(u => Number(u.conversion))
                    .filter(c => Number.isSafeInteger(c) && c > 1);
                const hasExplicitCostPrices = configuredExtraUnits.some(u => u.costPrice !== null && u.costPrice > 0);

                if (!hasExplicitCostPrices && validConversions.length > 0 && (source?.hpp_dasar === undefined || source?.hpp_dasar === null || source?.hpp_dasar === '')) {
                    const maxConv = Math.max(...validConversions);
                    baseCost = Math.round((buyPrice / maxConv) * 100) / 100;
                }
            }

            const normalizedUnits = unitList.map(u => ({
                ...u,
                barcode: u.barcode ? String(u.barcode).trim().toUpperCase() : null,
                harga_pokok: isJasa
                    ? 0
                    : (u.costPrice !== undefined && u.costPrice !== null && Number.isFinite(u.costPrice) && u.costPrice > 0
                        ? Number(u.costPrice)
                        : Math.round(baseCost * (Number(u.konversi) || 1) * 100) / 100)
            }));
            const openingUnit = normalizedUnits.find(u =>
                u.nama_satuan.toLocaleLowerCase('id-ID') === openingStockUnit.toLocaleLowerCase('id-ID')
            );
            const openingStockBase = openingStock * (Number(openingUnit?.konversi) || 0);
            if (!openingUnit || !Number.isSafeInteger(openingStockBase)) {
                throw new Error(`Baris ${rowNumber}: satuan stok awal "${openingStockUnit}" atau hasil konversinya tidak valid.`);
            }
            const normalizedSellPrices = normalizedUnits.map(u => ({
                unit_name: u.nama_satuan,
                harga_jual: u.harga_jual || Math.round(sellPrice * (Number(u.konversi) || 1))
            }));

            const hppSystem = String(source?.hpp_system || 'FIFO').toUpperCase() === 'AVERAGE' || String(source?.hpp_system || '').toUpperCase() === 'AVG' ? 'AVG' : 'FIFO';

            return {
                rowNumber,
                name,
                itemType,
                unit,
                unitList: normalizedUnits,
                sellPrices: normalizedSellPrices,
                sellPrice,
                pricingMode,
                quantityPrice,
                minimumQuantity,
                levelPrices,
                openingStock: itemType === 'Jasa' ? 0 : openingStockBase,
                openingStockUnit,
                code: code ? code.toUpperCase() : '',
                category: String(source?.jenis || '').trim().slice(0, 50),
                brand: String(source?.merek || '').trim().slice(0, 50),
                shelf: String(source?.rak || '').trim().slice(0, 50),
                hppSystem,
                notes: String(source?.keterangan || '').trim(),
                image: String(source?.gambar || source?.image || '').trim() || null
            };
        });

        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Data kode barang sedang disimpan. Coba kembali.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;

        const hasGambarCol = await checkHasGambarColumn(connection);
        const reference = `IMP-${require('crypto').randomUUID()}`;
        for (const item of items) {
            const code = item.code || await getNextItemCode(connection, item.itemType);
            const identifierError = await validateItemIdentifiers(
                connection,
                code,
                item.unitList.map(unit => unit.barcode)
            );
            if (identifierError) throw new Error(`Baris ${item.rowNumber}: ${identifierError}`);

            let result;
            if (hasGambarCol) {
                [result] = await connection.query(
                    `INSERT INTO item_products
                     (tipe_item, kode_item, nama_item, jenis, merek, rak, hpp_system, pajak_include, keterangan, gambar, status_jual, is_serial)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'Masih dijual', 0)`,
                    [item.itemType, code, item.name, item.category, item.brand, item.shelf, item.hppSystem, item.notes, item.image]
                );
            } else {
                [result] = await connection.query(
                    `INSERT INTO item_products
                     (tipe_item, kode_item, nama_item, jenis, merek, rak, hpp_system, pajak_include, keterangan, status_jual, is_serial)
                     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'Masih dijual', 0)`,
                    [item.itemType, code, item.name, item.category, item.brand, item.shelf, item.hppSystem, item.notes]
                );
            }
            const productId = Number(result.insertId);

            await insertItemUnits(connection, productId, item.unitList);

            if (item.pricingMode === 'Berdasarkan Jumlah') {
                // Tier 1 (reguler): Qty 1 sampai (min_qty - 1) memakai harga_jual dasar
                // Tier 2 (grosir): Qty min_qty ke atas memakai harga_jumlah
                await saveItemPrices(connection, productId, {
                    tipeHarga: 'Berdasarkan Jumlah',
                    qtyTierList: [
                        {
                            unit_name: item.unit,
                            min_qty: 1,
                            max_qty: item.minimumQuantity > 1 ? item.minimumQuantity - 1 : 0,
                            harga_jual: item.sellPrice
                        },
                        {
                            unit_name: item.unit,
                            min_qty: item.minimumQuantity,
                            max_qty: 0,
                            harga_jual: item.quantityPrice
                        }
                    ]
                });
            } else if (item.pricingMode === 'Level Harga') {
                await saveItemPrices(connection, productId, {
                    tipeHarga: 'Level Harga',
                    levelHargaList: {
                        ...Object.fromEntries(item.unitList.map(u => [
                            u.nama_satuan,
                            Object.fromEntries(
                                Object.entries(item.levelPrices)
                                    .filter(([, price]) => price !== null)
                                    .map(([level, price]) => [level, Math.round(price * (Number(u.konversi) || 1))])
                            )
                        ]))
                    }
                });
            } else {
                await saveItemPrices(connection, productId, {
                    tipeHarga: 'Berdasarkan Satuan',
                    hargaJualList: item.sellPrices
                });
            }

            if (item.openingStock > 0) {
                await connection.query(
                    `INSERT INTO stock_cards
                     (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at)
                     VALUES (?, ?, 'IMPORT', ?, 'ADJUSTMENT_MASUK', ?, ?, 0, ?, ?, NOW())`,
                    [
                        productId,
                        reference,
                        item.openingStockUnit,
                        reference,
                        item.openingStock,
                        item.openingStock,
                        `Stok awal impor ${reference}`
                    ]
                );
            }
        }

        await connection.commit();
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: `${items.length} barang berhasil diimpor.`,
            data: { importedCount: items.length }
        });
    } catch (error) {
        if (transactionStarted) await connection.rollback();
        console.error('Gagal mengimpor barang:', error);
        return res.status(error.code ? 500 : 400).json({
            success: false,
            message: error.sqlMessage || error.message
        });
    } finally {
        try {
            if (identifierLockAcquired) {
                await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
            }
        } catch (releaseError) {
            console.error('Gagal melepas lock kode item:', releaseError);
        } finally {
            connection.release();
        }
    }
};


// Update Baris Datasheet (Inline Edit Semua Kolom Master Data)
exports.datasheetRowUpdate = async (req, res) => {
    const connection = await db.getConnection();
    let identifierLockAcquired = false;
    let transactionStarted = false;
    try {
        const productId = Number.parseInt(req.params.id, 10);
        const {
            kode_item,
            barcode,
            nama_item,
            jenis,
            merek,
            satuan,
            harga_pokok,
            harga_jual,
            harga_jual_level_2,
            stok,
            stok_minimal,
            tipe_item
        } = req.body;

        if (!productId || isNaN(productId)) {
            return res.status(400).json({ success: false, message: 'ID produk tidak valid.' });
        }
        if (!String(nama_item || '').trim()) {
            return res.status(400).json({ success: false, message: 'Nama item tidak boleh kosong.' });
        }

        identifierLockAcquired = await acquireItemIdentifierLock(connection);
        if (!identifierLockAcquired) {
            return res.status(503).json({ success: false, message: 'Sistem sibuk, silakan coba beberapa saat lagi.' });
        }
        await connection.beginTransaction();
        transactionStarted = true;

        const cleanBarcode = String(barcode || '').trim().toUpperCase();
        const cleanKode = String(kode_item || '').trim().toUpperCase() || cleanBarcode || `BRG-${String(productId).padStart(5, '0')}`;
        const cleanTipe = String(tipe_item || '').toLowerCase() === 'jasa' ? 'Jasa' : 'Barang';
        const cleanUnit = String(satuan || 'Pcs').trim();
        const numHpp = Math.max(0, parseFloat(harga_pokok) || 0);
        const numJual1 = Math.max(0, parseFloat(harga_jual) || 0);
        const numJual2 = (harga_jual_level_2 !== undefined && harga_jual_level_2 !== null && harga_jual_level_2 !== '')
            ? Math.max(0, parseFloat(harga_jual_level_2) || 0)
            : null;
        const numStok = cleanTipe === 'Jasa' ? 0 : (parseInt(stok, 10) || 0);
        const numMinStok = parseInt(stok_minimal, 10) || 5;

        // Validasi duplikasi kode/barcode jika diubah
        const barcodesToValidate = cleanBarcode ? [cleanBarcode] : [];
        const identifierError = await validateItemIdentifiers(connection, cleanKode, barcodesToValidate, productId);
        if (identifierError) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: identifierError });
        }

        // 1. Update item_products
        await connection.query(
            `UPDATE item_products 
             SET kode_item = ?, nama_item = ?, jenis = ?, merek = ?, tipe_item = ?, stok_minimal = ?
             WHERE id = ?`,
            [cleanKode, String(nama_item).trim(), jenis || '', merek || '', cleanTipe, numMinStok, productId]
        );

        // 2. Update atau sync item_units (Mendukung Multi Satuan Pcs/Pak/Dus secara spesifik)
        const unitId = req.body.unit_id ? Number(req.body.unit_id) : null;
        const priceId = req.body.price_id ? Number(req.body.price_id) : null;

        if (unitId) {
            await connection.query(
                `UPDATE item_units 
                 SET nama_satuan = ?, barcode = ?, harga_pokok = ?
                 WHERE id = ? AND product_id = ?`,
                [cleanUnit, cleanBarcode || null, numHpp, unitId, productId]
            );
        } else {
            const [unitMatch] = await connection.query(
                `SELECT id FROM item_units WHERE product_id = ? AND nama_satuan = ? LIMIT 1`,
                [productId, cleanUnit]
            );
            if (unitMatch.length > 0) {
                await connection.query(
                    `UPDATE item_units 
                     SET barcode = ?, harga_pokok = ?
                     WHERE id = ?`,
                    [cleanBarcode || null, numHpp, unitMatch[0].id]
                );
            } else {
                const [existingUnits] = await connection.query(
                    `SELECT id FROM item_units WHERE product_id = ?`,
                    [productId]
                );
                await connection.query(
                    `INSERT INTO item_units (product_id, nama_satuan, konversi, barcode, harga_pokok, is_default_unit)
                     VALUES (?, ?, 1, ?, ?, ?)`,
                    [productId, cleanUnit, cleanBarcode || null, numHpp, existingUnits.length === 0 ? 1 : 0]
                );
            }
        }

        // 3. Update atau sync item_prices (Mendukung Multi Satuan & Skema Harga)
        if (priceId) {
            await connection.query(
                `UPDATE item_prices SET unit_name = ?, harga_jual = ? WHERE id = ? AND product_id = ?`,
                [cleanUnit, numJual1, priceId, productId]
            );
        } else {
            const [priceMatch] = await connection.query(
                `SELECT id FROM item_prices WHERE product_id = ? AND unit_name = ? AND (tipe_harga = 'Berdasarkan Satuan' OR tipe_harga = 'Satu Harga' OR tipe_harga NOT LIKE 'Level%') LIMIT 1`,
                [productId, cleanUnit]
            );
            if (priceMatch.length > 0) {
                await connection.query(
                    `UPDATE item_prices SET harga_jual = ? WHERE id = ?`,
                    [numJual1, priceMatch[0].id]
                );
            } else {
                await connection.query(
                    `INSERT INTO item_prices (product_id, tipe_harga, unit_name, harga_jual, margin_persen, min_qty)
                     VALUES (?, 'Berdasarkan Satuan', ?, ?, 0, 1)`,
                    [productId, cleanUnit, numJual1]
                );
            }
        }

        if (numJual2 !== null) {
            const [lvlMatch] = await connection.query(
                `SELECT id FROM item_prices WHERE product_id = ? AND unit_name = ? AND tipe_harga LIKE '%level_2%' LIMIT 1`,
                [productId, cleanUnit]
            );
            if (lvlMatch.length > 0) {
                await connection.query(
                    `UPDATE item_prices SET harga_jual = ? WHERE id = ?`,
                    [numJual2, lvlMatch[0].id]
                );
            } else {
                await connection.query(
                    `INSERT INTO item_prices (product_id, tipe_harga, unit_name, harga_jual, margin_persen, min_qty)
                     VALUES (?, 'Level Harga (level_2)', ?, ?, 0, 2)`,
                    [productId, cleanUnit, numJual2]
                );
            }
        }

        // 4. Update sync ke tabel legacy products (jangan paksa isi barcode dengan kode_item jika barcode sengaja dikosongkan)
        await connection.query(
            `UPDATE products 
             SET barcode = ?, nama_barang = ?, jenis = ?, harga_beli = ?, harga_jual = ?, stok = ?, stok_minimal = ?
             WHERE id = ?`,
            [cleanBarcode || null, String(nama_item).trim(), cleanTipe === 'Jasa' ? 'jasa' : 'barang', numHpp, numJual1, numStok, numMinStok, productId]
        ).catch(() => {});

        await connection.commit();
        transactionStarted = false;
        res.json({ success: true, message: `Barang "${nama_item}" berhasil diperbarui!` });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        console.error('Error datasheetRowUpdate:', err);
        res.status(500).json({ success: false, message: err.sqlMessage || err.message });
    } finally {
        try {
            if (identifierLockAcquired) await connection.query('SELECT RELEASE_LOCK(?)', ['pos_item_identifiers']);
        } catch (releaseError) {
            console.error('Gagal melepas lock:', releaseError);
        } finally {
            connection.release();
        }
    }
};
