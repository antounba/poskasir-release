// File: controllers/purchaseController.js
const db = require('../config/db');

// 1. Ambil List Pembelian (Header & Supplier)
exports.getPurchases = async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        let query = `
            SELECT 
                p.*, 
                COALESCE(s.nama, 'Non Supplier / Umum') AS supplier_name 
            FROM purchases p 
            LEFT JOIN suppliers s ON p.supplier_id = s.id 
            WHERE 1=1
        `;
        const params = [];

        if (startDate && endDate && startDate !== '' && endDate !== '') {
            query += ` AND DATE(p.created_at) BETWEEN ? AND ?`;
            params.push(startDate, endDate);
        }

        query += ` ORDER BY p.created_at DESC`;
        const [rows] = await db.query(query, params);
        res.json({ success: true, data: rows });
    } catch (err) {
        console.error('Error getPurchases:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// 2. Ambil Detail Pembelian Berdasarkan ID (Untuk Form Edit)
exports.getPurchaseById = async (req, res) => {
    try {
        const purchaseId = req.params.id;

        const [purchaseRows] = await db.query(`SELECT * FROM purchases WHERE id = ?`, [purchaseId]);
        if (purchaseRows.length === 0) {
            return res.status(404).json({ success: false, message: 'Data pembelian tidak ditemukan' });
        }

        const [itemRows] = await db.query(`
            SELECT 
                pd.*, 
                p.kode_item AS code, 
                p.nama_item AS name,
                pd.unit,
                pd.qty,
                pd.cost_price,
                pd.subtotal
            FROM purchase_details pd
            LEFT JOIN item_products p ON pd.product_id = p.id
            WHERE pd.purchase_id = ?
        `, [purchaseId]);

        res.json({
            success: true,
            data: {
                ...purchaseRows[0],
                items: itemRows
            }
        });
    } catch (err) {
        console.error('Error getPurchaseById:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// 3. Ambil List Supplier untuk Dropdown Form
exports.getSuppliers = async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT id, nama, telepon, alamat FROM suppliers ORDER BY nama ASC`);
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 4. Simpan Transaksi Pembelian Baru & Update Stok
exports.createPurchase = async (req, res) => {
    const connection = await db.getConnection();
    try {
        const { supplier_id, total_amount, items, notes, updateMasterPrices, invoice_no: requestedInvoice, transaction_date } = req.body;
        const invoice_no = String(requestedInvoice || `PB-${Date.now()}`).trim().slice(0, 50);
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const cleanDate = String(transaction_date || today).trim();
        const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate)
            ? Date.parse(`${cleanDate}T00:00:00Z`)
            : Number.NaN;
        if (!invoice_no || !Number.isFinite(parsedDate) || new Date(parsedDate).toISOString().slice(0, 10) !== cleanDate) {
            return res.status(400).json({ success: false, message: 'Nomor transaksi dan tanggal pembelian wajib valid.' });
        }
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Minimal satu barang wajib ditambahkan.' });
        }

        await connection.beginTransaction();

        const [purchaseResult] = await connection.query(
            `INSERT INTO purchases (invoice_no, supplier_id, total_amount, notes, created_at) VALUES (?, ?, ?, ?, ?)`,
            [invoice_no, supplier_id || null, total_amount, notes || '', cleanDate]
        );
        const purchaseId = purchaseResult.insertId;

        for (const item of items) {
            await connection.query(
                `INSERT INTO purchase_details (purchase_id, product_id, unit, qty, cost_price, subtotal) VALUES (?, ?, ?, ?, ?, ?)`,
                [purchaseId, item.product_id, item.unit || 'Pcs', item.qty, item.cost_price, item.subtotal]
            );

            const [unitRows] = await connection.query(
                `SELECT konversi FROM item_units WHERE product_id = ? AND nama_satuan = ? LIMIT 1`,
                [item.product_id, item.unit]
            );
            const konversi = unitRows.length > 0 ? (Number(unitRows[0].konversi) || 1) : 1;
            const totalQtyFisik = Number(item.qty) * konversi;

            const [lastStockRows] = await connection.query(
                `SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1`,
                [item.product_id]
            );
            const stokLama = lastStockRows.length > 0 ? Number(lastStockRows[0].saldo_stok) : 0;
            const stokBaru = stokLama + totalQtyFisik;

            await connection.query(
                `INSERT INTO stock_cards 
                (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at) 
                VALUES (?, ?, 'PEMBELIAN', ?, 'PEMBELIAN', ?, ?, 0, ?, ?, NOW())`,
                [
                    item.product_id,
                    invoice_no,
                    item.unit,
                    invoice_no,
                    totalQtyFisik,
                    stokBaru,
                    `Pembelian Stok Masuk ${item.qty} ${item.unit}`
                ]
            );

            if (updateMasterPrices) {
                await connection.query(
                    `UPDATE item_units
                     SET harga_pokok = ROUND(? * konversi / ?, 2)
                     WHERE product_id = ?`,
                    [item.cost_price, konversi, item.product_id]
                );
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Pembelian berhasil disimpan!', invoice_no });
    } catch (err) {
        await connection.rollback();
        console.error('Error createPurchase:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
};

// 5. Hapus Pembelian Berdasarkan ID
exports.deletePurchase = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const purchaseId = req.params.id;

        const [oldPur] = await connection.query(`SELECT invoice_no FROM purchases WHERE id = ?`, [purchaseId]);
        if (oldPur.length > 0) {
            await connection.query(`DELETE FROM stock_cards WHERE no_ref = ? AND tipe = 'PEMBELIAN'`, [oldPur[0].invoice_no]);
        }

        await connection.query(`DELETE FROM purchase_details WHERE purchase_id = ?`, [purchaseId]);
        await connection.query(`DELETE FROM purchases WHERE id = ?`, [purchaseId]);

        await connection.commit();
        res.json({ success: true, message: 'Transaksi pembelian berhasil dihapus!' });
    } catch (err) {
        await connection.rollback();
        console.error('Error deletePurchase:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
};

// 6. Update Transaksi Pembelian Berdasarkan ID
exports.updatePurchase = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const purchaseId = req.params.id;
        const { supplier_id, total_amount, items, notes, updateMasterPrices } = req.body;

        // 1. Ambil data transaksi lama
        const [oldPur] = await connection.query(`SELECT invoice_no FROM purchases WHERE id = ?`, [purchaseId]);
        if (oldPur.length === 0) {
            connection.release();
            return res.status(404).json({ success: false, message: 'Data pembelian tidak ditemukan' });
        }
        const invoice_no = oldPur[0].invoice_no;

        // 2. REVERT STOK LAMA: Hitung total Qty Fisik Masuk dari transaksi ini sebelumnya
        const [oldStockRows] = await connection.query(
            `SELECT product_id, SUM(qty_masuk) as total_qty_lama FROM stock_cards WHERE no_ref = ? AND tipe = 'PEMBELIAN' GROUP BY product_id`,
            [invoice_no]
        );

        // kurangi saldo_stok barang dengan total_qty_lama agar kembali ke kondisi sebelum transaksi ini
        for (const oldStock of oldStockRows) {
            const qtyLama = Number(oldStock.total_qty_lama) || 0;
            if (qtyLama > 0) {
                // Ambil stok terakhir
                const [lastStockRows] = await connection.query(
                    `SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1`,
                    [oldStock.product_id]
                );
                const stokSaatIni = lastStockRows.length > 0 ? Number(lastStockRows[0].saldo_stok) : 0;
                const stokSetelahrevert = stokSaatIni - qtyLama;

                // Catat penyesuaian/revert di kartu stok
                await connection.query(
                    `INSERT INTO stock_cards 
                    (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at) 
                    VALUES (?, ?, 'PEMBELIAN_REVERT', 'Pcs', 'ADJUSTMENT_KELUAR', ?, 0, ?, ?, ?, NOW())`,
                    [
                        oldStock.product_id,
                        invoice_no,
                        invoice_no,
                        qtyLama,
                        stokSetelahrevert,
                        `Revert Stok Pembelian Lama (Edit Invoice ${invoice_no})`
                    ]
                );
            }
        }

        // 3. Hapus data detail transaksi lama
        await connection.query(`DELETE FROM purchase_details WHERE purchase_id = ?`, [purchaseId]);

        // 4. Update Header Pembelian
        await connection.query(
            `UPDATE purchases SET supplier_id = ?, total_amount = ?, notes = ? WHERE id = ?`,
            [supplier_id || null, total_amount, notes || '', purchaseId]
        );

        // 5. Insert Detail Baru & Hitung Stok Baru
        for (const item of items) {
            await connection.query(
                `INSERT INTO purchase_details (purchase_id, product_id, unit, qty, cost_price, subtotal) VALUES (?, ?, ?, ?, ?, ?)`,
                [purchaseId, item.product_id, item.unit || 'Pcs', item.qty, item.cost_price, item.subtotal]
            );

            // Hitung Konversi ke Pcs Fisik
            const [unitRows] = await connection.query(
                `SELECT konversi FROM item_units WHERE product_id = ? AND nama_satuan = ? LIMIT 1`,
                [item.product_id, item.unit]
            );
            const konversi = unitRows.length > 0 ? (Number(unitRows[0].konversi) || 1) : 1;
            const totalQtyFisik = Number(item.qty) * konversi;

            // Ambil stok terkini (yang sudah di-revert)
            const [lastStockRows] = await connection.query(
                `SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1`,
                [item.product_id]
            );
            const stokLama = lastStockRows.length > 0 ? Number(lastStockRows[0].saldo_stok) : 0;
            const stokBaru = stokLama + totalQtyFisik;

            // Simpan ke kartu stok baru
            await connection.query(
                `INSERT INTO stock_cards 
                (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at) 
                VALUES (?, ?, 'PEMBELIAN', ?, 'PEMBELIAN', ?, ?, 0, ?, ?, NOW())`,
                [
                    item.product_id,
                    invoice_no,
                    item.unit,
                    invoice_no,
                    totalQtyFisik,
                    stokBaru,
                    `Update Pembelian ${item.qty} ${item.unit}`
                ]
            );

            if (updateMasterPrices) {
                await connection.query(
                    `UPDATE item_units
                     SET harga_pokok = ROUND(? * konversi / ?, 2)
                     WHERE product_id = ?`,
                    [item.cost_price, konversi, item.product_id]
                );
            }
        }

        await connection.commit();
        res.json({ success: true, message: 'Perubahan transaksi pembelian berhasil disimpan!', invoice_no });
    } catch (err) {
        await connection.rollback();
        console.error('Error updatePurchase:', err);
        res.status(500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
};