// File: controllers/stockOpnameController.js
const db = require('../config/db');
const { updateStock } = require('../utils/stockHelper');

exports.adjustStock = async (req, res) => {
    const connection = await db.getConnection();
    let transactionStarted = false;
    try {
        const { product_id, unit_name, qty, tipe_penyesuaian, keterangan } = req.body;
        const productId = Number.parseInt(product_id, 10);
        const quantity = Number(qty);
        const adjustmentType = String(tipe_penyesuaian || 'MASUK').toUpperCase();
        const unitName = String(unit_name || 'Pcs').trim() || 'Pcs';

        if (!Number.isSafeInteger(productId) || productId < 1 ||
            !Number.isSafeInteger(quantity) || quantity <= 0 ||
            !['MASUK', 'KELUAR', 'OPNAME'].includes(adjustmentType)) {
            return res.status(400).json({ success: false, message: 'Barang, mode, dan jumlah stok harus valid.' });
        }

        await connection.beginTransaction();
        transactionStarted = true;

        const [productRows] = await connection.query(
            'SELECT id FROM item_products WHERE id = ? FOR UPDATE',
            [productId]
        );
        if (productRows.length === 0) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Barang tidak ditemukan.' });
        }

        let tipeTx = adjustmentType === 'KELUAR' ? 'ADJUSTMENT_KELUAR' : 'ADJUSTMENT_MASUK';
        let adjustmentQty = quantity;
        const adjustmentUnit = unitName;
        let adjustmentNote = keterangan || 'Penyesuaian Stok Opname';
        const refNo = `ADJ-${Date.now()}`;

        if (adjustmentType === 'OPNAME') {
            const [unitRows] = await connection.query(
                'SELECT konversi FROM item_units WHERE product_id = ? AND nama_satuan = ? LIMIT 1',
                [productId, unitName]
            );
            const conversion = Number(unitRows[0]?.konversi) || 1;
            const [stockRows] = await connection.query(
                'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1 FOR UPDATE',
                [productId]
            );
            const currentBalance = Number(stockRows[0]?.saldo_stok) || 0;
            const difference = quantity * conversion - currentBalance;

            if (difference === 0) {
                await connection.commit();
                transactionStarted = false;
                return res.json({
                    success: true,
                    message: 'Jumlah fisik sama dengan stok sistem; tidak ada penyesuaian.',
                    saldo_stok: currentBalance
                });
            }

            tipeTx = difference > 0 ? 'ADJUSTMENT_MASUK' : 'ADJUSTMENT_KELUAR';
            adjustmentQty = Math.abs(difference) / conversion;
            adjustmentNote = `${adjustmentNote} (opname fisik: ${quantity} ${unitName})`;
        }

        const result = await updateStock({
            connection,
            productId,
            unitName: adjustmentUnit,
            qty: adjustmentQty,
            tipeTransaksi: tipeTx,
            refNo: refNo,
            keterangan: adjustmentNote
        });

        await connection.commit();
        transactionStarted = false;
        res.json({
            success: true,
            message: `Penyesuaian stok berhasil. Saldo stok baru: ${result.newBalance} Pcs`,
            saldo_stok: result.newBalance
        });
    } catch (error) {
        if (transactionStarted) await connection.rollback();
        console.error('Error adjustStock:', error);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
};

exports.adjustStockBatch = async (req, res) => {
    const connection = await db.getConnection();
    let transactionStarted = false;
    try {
        const adjustmentType = String(req.body.tipe_penyesuaian || '').toUpperCase();
        const items = req.body.items;
        if (!['MASUK', 'KELUAR'].includes(adjustmentType) || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'Mode tambah/keluar dan minimal satu barang wajib diisi.'
            });
        }

        const normalizedItems = items.map((item) => ({
            productId: Number(item?.product_id),
            unitName: String(item?.unit_name || 'Pcs').trim() || 'Pcs',
            qty: Number(item?.qty)
        }));
        if (normalizedItems.some((item) =>
            !Number.isSafeInteger(item.productId) || item.productId < 1 ||
            !Number.isSafeInteger(item.qty) || item.qty <= 0
        )) {
            return res.status(400).json({
                success: false,
                message: 'Data barang dan jumlah stok harus berupa angka bulat positif.'
            });
        }

        await connection.beginTransaction();
        transactionStarted = true;
        const productIds = [...new Set(normalizedItems.map((item) => item.productId))].sort((a, b) => a - b);
        const [productRows] = await connection.query(
            'SELECT id FROM item_products WHERE id IN (?) ORDER BY id FOR UPDATE',
            [productIds]
        );
        const foundIds = new Set(productRows.map((row) => Number(row.id)));
        const missingIds = productIds.filter((id) => !foundIds.has(id));
        if (missingIds.length) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({
                success: false,
                message: `Barang tidak ditemukan (ID: ${missingIds.join(', ')}).`
            });
        }

        const [unitRows] = await connection.query(
            'SELECT product_id, nama_satuan FROM item_units WHERE product_id IN (?)',
            [productIds]
        );
        const unitsByProduct = new Map();
        for (const unit of unitRows) {
            const productId = Number(unit.product_id);
            const productUnits = unitsByProduct.get(productId) || [];
            productUnits.push(String(unit.nama_satuan).toLocaleLowerCase('id-ID'));
            unitsByProduct.set(productId, productUnits);
        }
        const invalidUnit = normalizedItems.find((item) => {
            const productUnits = unitsByProduct.get(item.productId) || [];
            return productUnits.length > 0 &&
                !productUnits.includes(item.unitName.toLocaleLowerCase('id-ID'));
        });
        if (invalidUnit) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({
                success: false,
                message: `Satuan "${invalidUnit.unitName}" tidak terdaftar untuk barang ID ${invalidUnit.productId}.`
            });
        }

        const tipeTransaksi = adjustmentType === 'KELUAR' ? 'ADJUSTMENT_KELUAR' : 'ADJUSTMENT_MASUK';
        const refNo = `ADJ-${Date.now()}`;
        const results = [];
        for (const item of normalizedItems) {
            const result = await updateStock({
                connection,
                productId: item.productId,
                unitName: item.unitName,
                qty: item.qty,
                tipeTransaksi,
                refNo,
                keterangan: req.body.keterangan || (adjustmentType === 'KELUAR' ? 'Stok keluar' : 'Tambah stok')
            });
            results.push({
                product_id: item.productId,
                unit_name: item.unitName,
                qty: item.qty,
                saldo_stok: result.newBalance
            });
        }

        await connection.commit();
        transactionStarted = false;
        return res.json({
            success: true,
            message: `${normalizedItems.length} barang berhasil ${adjustmentType === 'KELUAR' ? 'dikeluarkan' : 'ditambahkan'} ke kartu stok.`,
            data: results
        });
    } catch (error) {
        if (transactionStarted) await connection.rollback();
        console.error('Error adjustStockBatch:', error);
        return res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
};

// Ambil riwayat kartu stok per produk
exports.getStockCardHistory = async (req, res) => {
    try {
        const productId = Number(req.params.productId);
        if (!productId || isNaN(productId)) {
            return res.status(400).json({ success: false, message: 'ID barang tidak valid.' });
        }
        const [rows] = await db.query(
            `SELECT * FROM stock_cards
             WHERE product_id = ?
             ORDER BY id DESC
             LIMIT 200`,
            [productId]
        );
        res.json({ success: true, data: rows });
    } catch (err) {
        console.error('Error getStockCardHistory:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// Update batas stok minimum per produk
exports.updateProductMinStock = async (req, res) => {
    try {
        const productId = Number(req.params.productId);
        const minStock = Math.max(0, parseInt(req.body.stok_minimal, 10) || 0);
        if (!productId || isNaN(productId)) {
            return res.status(400).json({ success: false, message: 'ID barang tidak valid.' });
        }
        await db.query(
            'UPDATE item_products SET stok_minimal = ? WHERE id = ?',
            [minStock, productId]
        );
        res.json({ success: true, message: 'Batas stok minimum berhasil diperbarui.', stok_minimal: minStock });
    } catch (err) {
        console.error('Error updateProductMinStock:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};