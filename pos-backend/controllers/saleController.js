// File: controllers/saleController.js
const db = require('../config/db');
const { ensureDefaultCustomer } = require('./customerController');

// Generator nomor transaksi otomatis aman multi-perangkat (mencegah bentrok/duplikat antar perangkat kasir)
// Format standar: KSR-YYMMXXXX (misal KSR-26110018 untuk tahun 2026, bulan 11, urutan ke-18)
async function generateNextInvoiceNumber(connection) {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yymm = `${yy}${mm}`;
    const prefix = `KSR-${yymm}`;

    // Cari no_faktur yang berawalan KSR-YYMM (misal "KSR-2611%") atau YYMM (misal "2611%")
    const [rows] = await connection.query(
        `SELECT no_faktur FROM sales 
         WHERE no_faktur LIKE ? OR no_faktur LIKE ? 
         ORDER BY id DESC LIMIT 200`,
        [`${prefix}%`, `${yymm}%`]
    );

    let maxSeq = 0;
    for (const row of rows) {
        const nf = String(row.no_faktur || '').trim();
        // Bersihkan prefix non-digit jika ada ('KSR-')
        const cleanDigits = nf.replace(/^[^0-9]+/, '');

        // Cek apakah angka berawalan dengan YYMM (misal 2611)
        if (cleanDigits.startsWith(yymm)) {
            let remainder = cleanDigits.slice(yymm.length);
            // Jika remainder masih berawalan YYMM (akibat duplikasi lama misal 261126110018), buang duplikatnya
            if (remainder.startsWith(yymm)) {
                remainder = remainder.slice(yymm.length);
            }
            const match = remainder.match(/^(\d+)/);
            if (match) {
                let seq = parseInt(match[1], 10);
                // Jika seq melebihi 99999, ambil 4 digit terakhir
                if (seq > 99999) {
                    seq = parseInt(match[1].slice(-4), 10);
                }
                if (!isNaN(seq) && seq > maxSeq) {
                    maxSeq = seq;
                }
            }
        }
    }

    let nextSeq = maxSeq + 1;
    let candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;

    // Pastikan nomor kandidat belum pernah dipakai di database
    while (true) {
        const [check] = await connection.query(
            'SELECT id FROM sales WHERE no_faktur = ? LIMIT 1',
            [candidate]
        );
        if (check.length === 0) break;
        nextSeq++;
        candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;
    }

    return candidate;
}

exports.getNextInvoice = async (req, res) => {
    let connection;
    try {
        connection = await db.getConnection();
        const nextNo = await generateNextInvoiceNumber(connection);
        return res.json({ success: true, next_no_faktur: nextNo });
    } catch (err) {
        const now = new Date();
        const fallback = `KSR-${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}0001`;
        return res.json({ success: true, next_no_faktur: fallback });
    } finally {
        if (connection) connection.release();
    }
};

const resolveSaleTimestamp = (tanggalInput, existingCreatedAt = null) => {
    const raw = String(tanggalInput || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;

    const baseDate = existingCreatedAt ? new Date(existingCreatedAt) : new Date();
    const validBase = !Number.isNaN(baseDate.getTime()) ? baseDate : new Date();
    const existingYmd = [
        validBase.getFullYear(),
        String(validBase.getMonth() + 1).padStart(2, '0'),
        String(validBase.getDate()).padStart(2, '0')
    ].join('-');

    if (existingCreatedAt && existingYmd === raw) {
        return validBase;
    }

    const hms = [
        String(validBase.getHours()).padStart(2, '0'),
        String(validBase.getMinutes()).padStart(2, '0'),
        String(validBase.getSeconds()).padStart(2, '0')
    ].join(':');
    return `${raw} ${hms}`;
};

exports.createSale = async (req, res) => {
    const connection = await db.getConnection();
    try {
        const {
            no_faktur,
            tanggal,
            user_id,
            customer_id,
            subtotal,
            diskon,
            total_bayar,
            jumlah_uang,
            kembalian,
            metode_pembayaran,
            status_pembayaran,
            print_mode,
            keterangan_antrian,
            keterangan, 
            items
        } = req.body;

        await connection.query('SET FOREIGN_KEY_CHECKS=0;');
        await connection.beginTransaction();

        const safeUserId = (user_id && !isNaN(parseInt(user_id, 10))) ? parseInt(user_id, 10) : 1;
        const requestedCustomerId = Number.parseInt(customer_id, 10);
        const safeCustomerId = Number.isInteger(requestedCustomerId) && requestedCustomerId > 0
            ? requestedCustomerId
            : await ensureDefaultCustomer(connection);

        // PENANGANAN NOMOR TRANSAKSI MULTI-PERANGKAT:
        // Jika nomor faktur bentrok (sudah ada yang checkout duluan dari perangkat lain),
        // otomatis buat nomor urut baru yang unik tanpa menggagalkan transaksi!
        let finalNoFaktur = String(no_faktur || '').trim().substring(0, 50);
        if (!finalNoFaktur) {
            finalNoFaktur = await generateNextInvoiceNumber(connection);
        } else {
            const [existing] = await connection.query(
                'SELECT id FROM sales WHERE no_faktur = ? LIMIT 1 FOR UPDATE',
                [finalNoFaktur]
            );
            if (existing.length > 0) {
                // Terjadi bentrok nomor transaksi multi-perangkat!
                finalNoFaktur = await generateNextInvoiceNumber(connection);
            }
        }

        const cleanNoFaktur = finalNoFaktur;
        const safeKeteranganAntrian = keterangan_antrian ? String(keterangan_antrian).substring(0, 255) : null;
        const safeKeteranganTransaksi = keterangan ? String(keterangan).substring(0, 255) : null;
        const customCreatedAt = resolveSaleTimestamp(tanggal);

        // 1. Insert Header Transaksi
        const [saleResult] = await connection.query(
            `INSERT INTO sales 
            (no_faktur, user_id, customer_id, subtotal, diskon, total_bayar, jumlah_uang, kembalian, metode_pembayaran, print_mode, status_pembayaran, keterangan_antrian, keterangan${customCreatedAt ? ', created_at' : ''}) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${customCreatedAt ? ', ?' : ''})`, 
            [
                cleanNoFaktur,
                safeUserId,
                safeCustomerId,
                parseFloat(subtotal) || 0,
                parseFloat(diskon) || 0,
                parseFloat(total_bayar) || 0,
                parseFloat(jumlah_uang) || 0,
                parseFloat(kembalian) || 0,
                metode_pembayaran || 'Tunai',
                print_mode || 'thermal',
                status_pembayaran || 'Lunas',
                safeKeteranganAntrian,
                safeKeteranganTransaksi,
                ...(customCreatedAt ? [customCreatedAt] : [])
            ]
        );

        const saleId = saleResult.insertId;

        // 2. Insert Detail Item & Kurangi Stok jika bukan Antrian Pending
        if (Array.isArray(items) && items.length > 0) {
            for (const item of items) {
                const safeProductId = (item.product_id && !isNaN(parseInt(item.product_id, 10)))
                    ? parseInt(item.product_id, 10)
                    : null;
                const itemQty = parseInt(item.qty, 10) || 1;
                const itemUnit = item.satuan || 'Pcs';

                await connection.query(
                    `INSERT INTO sale_details (sale_id, product_id, harga_satuan, qty, subtotal) 
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        saleId,
                        safeProductId,
                        parseFloat(item.harga_satuan) || 0,
                        itemQty,
                        parseFloat(item.subtotal) || 0
                    ]
                );

                // Pengurangan Stok Otomatis ke Kartu Stok (Hanya untuk transaksi non-Pending)
                if (safeProductId && status_pembayaran !== 'Pending') {
                    const [productRows] = await connection.query(
                        'SELECT tipe_item FROM item_products WHERE id = ? LIMIT 1',
                        [safeProductId]
                    );
                    if (String(productRows[0]?.tipe_item || '').toLowerCase() === 'jasa') {
                        continue;
                    }

                    const [unitRows] = await connection.query(
                        'SELECT konversi FROM item_units WHERE product_id = ? AND (nama_satuan = ? OR barcode = ?) LIMIT 1',
                        [safeProductId, itemUnit, itemUnit]
                    );
                    const konversi = unitRows.length > 0 ? (Number(unitRows[0].konversi) || 1) : 1;
                    const totalQtyFisik = itemQty * konversi;

                    // Ambil saldo stok terakhir
                    const [lastStockRows] = await connection.query(
                        'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1',
                        [safeProductId]
                    );
                    const currentBalance = lastStockRows.length > 0 ? (Number(lastStockRows[0].saldo_stok) || 0) : 0;
                    const newBalance = currentBalance - totalQtyFisik;

                    await connection.query(
                        `INSERT INTO stock_cards 
                        (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at) 
                        VALUES (?, ?, 'PENJUALAN', ?, 'PENJUALAN', ?, 0, ?, ?, ?, NOW())`,
                        [
                            safeProductId,
                            cleanNoFaktur,
                            itemUnit,
                            cleanNoFaktur,
                            totalQtyFisik,
                            newBalance,
                            `Penjualan Kasir Faktur ${cleanNoFaktur} (${itemQty} ${itemUnit})`
                        ]
                    );
                }
            }
        }

        await connection.commit();
        await connection.query('SET FOREIGN_KEY_CHECKS=1;');

        return res.json({
            success: true,
            message: 'Transaksi berhasil disimpan!',
            saleId,
            no_faktur: cleanNoFaktur,
            data: { id: saleId, no_faktur: cleanNoFaktur }
        });

    } catch (err) {
        await connection.rollback();
        await connection.query('SET FOREIGN_KEY_CHECKS=1;');

        console.error('Error SQL Simpan Transaksi:', err.sqlMessage || err);
        return res.status(500).json({
            success: false,
            message: `DB Error: ${err.sqlMessage || err.message}`
        });
    } finally {
        connection.release();
    }
};

exports.updateSale = async (req, res) => {
    const connection = await db.getConnection();
    let transactionStarted = false;
    try {
        const saleId = Number.parseInt(req.params.id, 10);
        const { items } = req.body;

        if (!Number.isInteger(saleId) || saleId < 1 || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Data transaksi dan minimal satu barang wajib diisi.' });
        }
        if (items.some((item) => {
            if (!item || typeof item !== 'object') return true;
            const qty = Number(item.qty);
            const price = Number(item.harga_satuan);
            return !Number.isInteger(qty) || qty < 1 || !Number.isFinite(price) || price < 0;
        })) {
            return res.status(400).json({ success: false, message: 'Jumlah barang dan harga harus valid.' });
        }

        const normalizedItems = items.map((item) => {
            const qty = Number(item.qty);
            const price = Number(item.harga_satuan);
            const productId = Number.parseInt(item.product_id, 10);

            return {
                productId: Number.isInteger(productId) && productId > 0 ? productId : null,
                qty,
                price,
                subtotal: qty * price,
                unit: String(item.satuan || 'Pcs').trim().slice(0, 50) || 'Pcs'
            };
        });

        await connection.beginTransaction();
        transactionStarted = true;

        const [saleRows] = await connection.query(
            'SELECT * FROM sales WHERE id = ? FOR UPDATE',
            [saleId]
        );
        if (saleRows.length === 0) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan.' });
        }

        const sale = saleRows[0];
        if (sale.status_pembayaran === 'Pending') {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: 'Antrian pending tidak dapat diedit dari riwayat transaksi.' });
        }

        const subtotal = normalizedItems.reduce((sum, item) => sum + item.subtotal, 0);
        const requestedDiscount = Number(req.body.diskon ?? sale.diskon);
        const requestedAmountPaid = Number(req.body.jumlah_uang ?? sale.jumlah_uang);
        if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: 'Diskon harus berupa angka nol atau lebih.' });
        }
        if (!Number.isFinite(requestedAmountPaid) || requestedAmountPaid < 0) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: 'Jumlah uang diterima harus berupa angka nol atau lebih.' });
        }
        const discount = Math.min(requestedDiscount, subtotal);
        const total = subtotal - discount;
        const amountPaid = requestedAmountPaid;
        const change = Math.max(0, amountPaid - total);
        const paymentMethod = String(req.body.metode_pembayaran || sale.metode_pembayaran || 'Tunai').slice(0, 50);
        const paymentStatus = req.body.status_pembayaran === 'Cashbon' ||
            (paymentMethod.toLowerCase().includes('cashbon') && amountPaid < total)
            ? 'Cashbon'
            : 'Lunas';
        const customerId = req.body.customer_id === undefined
            ? sale.customer_id
            : (req.body.customer_id === null ? null : Number.parseInt(req.body.customer_id, 10));
        if (customerId !== null && (!Number.isInteger(customerId) || customerId < 1)) {
            await connection.rollback();
            transactionStarted = false;
            return res.status(400).json({ success: false, message: 'Pelanggan transaksi tidak valid.' });
        }
        const note = req.body.keterangan === undefined
            ? sale.keterangan
            : (req.body.keterangan ? String(req.body.keterangan).slice(0, 255) : null);

        const [previousStock] = await connection.query(
            `SELECT sc.product_id,
                    GREATEST(
                        SUM(CASE WHEN sc.tipe = 'PENJUALAN' THEN sc.qty_keluar ELSE 0 END) -
                        SUM(CASE WHEN sc.tipe = 'PENJUALAN_VOID' AND sc.keterangan LIKE 'Koreksi transaksi faktur %' THEN sc.qty_masuk ELSE 0 END),
                        0
                    ) AS total_qty_keluar
             FROM stock_cards sc
             JOIN item_products ip ON ip.id = sc.product_id
             WHERE sc.no_ref = ? AND sc.tipe IN ('PENJUALAN', 'PENJUALAN_VOID')
               AND LOWER(COALESCE(ip.tipe_item, '')) <> 'jasa'
             GROUP BY sc.product_id`,
            [sale.no_faktur]
        );

        for (const oldStock of previousStock) {
            const qtyToRestore = Number(oldStock.total_qty_keluar) || 0;
            if (qtyToRestore <= 0) continue;

            const [lastStockRows] = await connection.query(
                'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1',
                [oldStock.product_id]
            );
            const balance = Number(lastStockRows[0]?.saldo_stok) || 0;
            await connection.query(
                `INSERT INTO stock_cards
                 (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at)
                 VALUES (?, ?, 'PENJUALAN_VOID', 'Pcs', 'ADJUSTMENT_MASUK', ?, ?, 0, ?, ?, NOW())`,
                [
                    oldStock.product_id,
                    sale.no_faktur,
                    sale.no_faktur,
                    qtyToRestore,
                    balance + qtyToRestore,
                    `Koreksi transaksi faktur ${sale.no_faktur}`
                ]
            );
        }

        await connection.query('DELETE FROM sale_details WHERE sale_id = ?', [saleId]);
        for (const item of normalizedItems) {
            await connection.query(
                `INSERT INTO sale_details (sale_id, product_id, harga_satuan, qty, subtotal)
                 VALUES (?, ?, ?, ?, ?)`,
                [saleId, item.productId, item.price, item.qty, item.subtotal]
            );

            if (item.productId) {
                const [productRows] = await connection.query(
                    'SELECT tipe_item FROM item_products WHERE id = ? LIMIT 1',
                    [item.productId]
                );
                if (String(productRows[0]?.tipe_item || '').toLowerCase() === 'jasa') {
                    continue;
                }

                const [unitRows] = await connection.query(
                    'SELECT konversi FROM item_units WHERE product_id = ? AND (nama_satuan = ? OR barcode = ?) LIMIT 1',
                    [item.productId, item.unit, item.unit]
                );
                const conversion = Number(unitRows[0]?.konversi) || 1;
                const qtyOut = item.qty * conversion;
                const [lastStockRows] = await connection.query(
                    'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1',
                    [item.productId]
                );
                const balance = Number(lastStockRows[0]?.saldo_stok) || 0;

                await connection.query(
                    `INSERT INTO stock_cards
                     (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at)
                     VALUES (?, ?, 'PENJUALAN', ?, 'PENJUALAN', ?, 0, ?, ?, ?, NOW())`,
                    [
                        item.productId,
                        sale.no_faktur,
                        item.unit,
                        sale.no_faktur,
                        qtyOut,
                        balance - qtyOut,
                        `Koreksi penjualan faktur ${sale.no_faktur} (${item.qty} ${item.unit})`
                    ]
                );
            }
        }

        const nextCreatedAt = resolveSaleTimestamp(req.body?.tanggal, sale.created_at) || sale.created_at;

        await connection.query(
            `UPDATE sales
             SET subtotal = ?, diskon = ?, total_bayar = ?, jumlah_uang = ?, kembalian = ?,
                 metode_pembayaran = ?, status_pembayaran = ?, customer_id = ?, keterangan = ?, created_at = ?
             WHERE id = ?`,
            [subtotal, discount, total, amountPaid, change, paymentMethod, paymentStatus, customerId, note, nextCreatedAt, saleId]
        );

        await connection.commit();
        transactionStarted = false;
        return res.json({ success: true, message: 'Transaksi berhasil diperbarui.' });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        console.error('Error koreksi transaksi:', err.sqlMessage || err);
        return res.status(500).json({
            success: false,
            message: err.sqlMessage || err.message
        });
    } finally {
        connection.release();
    }
};

exports.getSalesHistory = async (req, res) => {
    try {
        // Auto-heal transaksi berstatus Cashbon yang masih memiliki jumlah_uang >= total_bayar atau keterangan tunai
        await db.query(`
            UPDATE sales 
            SET jumlah_uang = 0, 
                kembalian = 0, 
                metode_pembayaran = 'Cashbon',
                keterangan = CONCAT('Pembayaran: Cashbon Rp ', REPLACE(FORMAT(total_bayar, 0), ',', '.'))
            WHERE status_pembayaran IN ('Cashbon', 'Belum Lunas') 
              AND jumlah_uang >= total_bayar 
              AND total_bayar > 0
              AND id NOT IN (SELECT DISTINCT sale_id FROM cashbon_payments)
        `).catch(() => {});

        const { date, startDate, endDate, user_id, status } = req.query;
        const validDate = (value) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
            const timestamp = Date.parse(`${value}T00:00:00Z`);
            return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
        };
        let query = `
          SELECT 
            s.id,
            s.no_faktur,
            s.customer_id,
            s.subtotal,
            s.diskon,
            s.total_bayar,
            s.jumlah_uang,
            s.kembalian,
            s.metode_pembayaran,
            s.print_mode,
            s.status_pembayaran,
            s.keterangan_antrian,
            s.keterangan,
            s.created_at,
            COALESCE(u.name, 'Admin') AS nama_kasir,
            COALESCE(c.nama, 'Umum') AS nama_pelanggan,
            COALESCE(c.alamat, '') AS alamat_pelanggan,
            COALESCE(c.telepon, '') AS telepon_pelanggan
          FROM sales s
          LEFT JOIN users u ON s.user_id = u.id
          LEFT JOIN customers c ON s.customer_id = c.id
          WHERE 1=1
        `;
        const params = [];

        if (user_id) {
            query += ` AND s.user_id = ?`;
            params.push(user_id);
        }

        if (date) {
            query += ` AND DATE(s.created_at) = ?`;
            params.push(date);
        } else if (startDate || endDate) {
            if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
                return res.status(400).json({
                    success: false,
                    message: 'Rentang tanggal riwayat tidak valid.'
                });
            }
            query += ` AND DATE(s.created_at) BETWEEN ? AND ?`;
            params.push(startDate, endDate);
        }

        if (status) {
            query += ` AND s.status_pembayaran = ?`;
            params.push(status);
        }

        query += ` ORDER BY s.id DESC`;

        const [rows] = await db.query(query, params);
        return res.json({ success: true, data: rows || [] });
    } catch (err) {
        console.error('Error sales history:', err.sqlMessage || err);
        return res.status(500).json({
            success: false,
            message: 'Gagal memuat riwayat transaksi.'
        });
    }
};

exports.getSalesReport = async (req, res) => {
    try {
        const { startDate, endDate, period } = req.query;
        const validDate = (value) => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
            const timestamp = Date.parse(`${value}T00:00:00Z`);
            return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
        };
        const dateFormats = new Map([
            ['daily', '%Y-%m-%d'],
            ['monthly', '%Y-%m-%d'],
            ['yearly', '%Y-%m']
        ]);
        const dateFormat = dateFormats.get(period);

        if (!validDate(startDate) || !validDate(endDate) || startDate > endDate || !dateFormat) {
            return res.status(400).json({ success: false, message: 'Rentang tanggal atau periode laporan tidak valid.' });
        }

        const dateFilter = `DATE(s.created_at) BETWEEN ? AND ? AND COALESCE(s.status_pembayaran, '') <> 'Pending'`;
        const params = [startDate, endDate];
        const costJoin = `
            LEFT JOIN item_products ip ON ip.id = sd.product_id
            LEFT JOIN (
                SELECT product_id, MAX(harga_pokok) AS harga_pokok
                FROM item_units
                WHERE is_default_unit = 1
                GROUP BY product_id
            ) unit_cost ON unit_cost.product_id = sd.product_id
        `;

        const [summaryRows] = await db.query(
            `SELECT
                COUNT(*) AS transaction_count,
                COALESCE(SUM(s.total_bayar), 0) AS sales_total,
                COALESCE(SUM(s.diskon), 0) AS discount_total
             FROM sales s
             WHERE ${dateFilter}`,
            params
        );
        const [salesSeries] = await db.query(
            `SELECT
                DATE_FORMAT(s.created_at, '${dateFormat}') AS period,
                COUNT(*) AS transaction_count,
                COALESCE(SUM(s.total_bayar), 0) AS sales_total,
                COALESCE(SUM(s.diskon), 0) AS discount_total
             FROM sales s
             WHERE ${dateFilter}
             GROUP BY DATE_FORMAT(s.created_at, '${dateFormat}')
             ORDER BY period ASC`,
            params
        );
        const [costSeries] = await db.query(
            `SELECT
                DATE_FORMAT(s.created_at, '${dateFormat}') AS period,
                COALESCE(SUM(sd.qty * CASE
                    WHEN LOWER(COALESCE(ip.tipe_item, '')) = 'jasa' THEN 0
                    ELSE COALESCE(unit_cost.harga_pokok, 0)
                END), 0) AS estimated_cost,
                COALESCE(SUM(CASE
                    WHEN sd.id IS NOT NULL
                         AND LOWER(COALESCE(ip.tipe_item, '')) <> 'jasa'
                         AND COALESCE(unit_cost.harga_pokok, 0) <= 0 THEN 1
                    ELSE 0
                END), 0) AS missing_cost_lines
             FROM sales s
             LEFT JOIN sale_details sd ON sd.sale_id = s.id
             ${costJoin}
             WHERE ${dateFilter}
             GROUP BY DATE_FORMAT(s.created_at, '${dateFormat}')
             ORDER BY period ASC`,
            params
        );
        const summary = summaryRows[0] || {};
        const costByPeriod = new Map(costSeries.map((row) => [row.period, row]));
        const reportSeries = salesSeries.map((row) => {
            const costs = costByPeriod.get(row.period) || {};
            const salesTotal = Number(row.sales_total || 0);
            const estimatedCost = Number(costs.estimated_cost || 0);
            return {
                period: row.period,
                transaction_count: Number(row.transaction_count || 0),
                sales_total: salesTotal,
                discount_total: Number(row.discount_total || 0),
                estimated_cost: estimatedCost,
                estimated_gross_profit: salesTotal - estimatedCost,
                missing_cost_lines: Number(costs.missing_cost_lines || 0)
            };
        });
        const estimatedCost = reportSeries.reduce((total, row) => total + row.estimated_cost, 0);

        return res.json({
            success: true,
            data: {
                summary: {
                    transaction_count: Number(summary.transaction_count || 0),
                    sales_total: Number(summary.sales_total || 0),
                    discount_total: Number(summary.discount_total || 0),
                    estimated_cost: estimatedCost,
                    estimated_gross_profit: Number(summary.sales_total || 0) - estimatedCost,
                    missing_cost_lines: reportSeries.reduce((total, row) => total + row.missing_cost_lines, 0)
                },
                series: reportSeries
            }
        });
    } catch (err) {
        console.error('Error sales report:', err.sqlMessage || err);
        return res.status(500).json({ success: false, message: 'Gagal memuat laporan penjualan.' });
    }
};

exports.getSaleDetail = async (req, res) => {
    try {
        const { id } = req.params;
        const [saleRows] = await db.query('SELECT no_faktur FROM sales WHERE id = ?', [id]);
        const [items] = await db.query(
            `SELECT sd.*, COALESCE(p.nama_item, 'Barang/Jasa') as nama_barang, p.kode_item, p.tipe_item
             FROM sale_details sd
             LEFT JOIN item_products p ON sd.product_id = p.id
             WHERE sd.sale_id = ?
             ORDER BY sd.id ASC`,
            [id]
        );

        if (saleRows.length > 0) {
            const invoiceNo = saleRows[0].no_faktur;
            const [editRows] = await db.query(
                `SELECT MAX(id) AS last_edit_id
                 FROM stock_cards
                 WHERE no_ref = ? AND tipe = 'PENJUALAN_VOID'
                   AND keterangan LIKE 'Koreksi transaksi faktur %'`,
                [invoiceNo]
            );
            const lastEditId = Number(editRows[0]?.last_edit_id) || 0;
            const [stockRows] = await db.query(
                `SELECT product_id, unit_name
                 FROM stock_cards
                 WHERE no_ref = ? AND tipe = 'PENJUALAN' AND id > ?
                 ORDER BY id ASC`,
                [invoiceNo, lastEditId]
            );
            const unitsByProduct = new Map();
            stockRows.forEach((row) => {
                const productId = String(row.product_id);
                const units = unitsByProduct.get(productId) || [];
                units.push(row.unit_name);
                unitsByProduct.set(productId, units);
            });
            const unitIndexes = new Map();
            const detailedItems = items.map((item) => {
                const productId = String(item.product_id);
                const units = unitsByProduct.get(productId) || [];
                const unitIndex = unitIndexes.get(productId) || 0;
                unitIndexes.set(productId, unitIndex + 1);
                return {
                    ...item,
                    satuan: item.satuan || units[unitIndex] || 'Pcs'
                };
            });
            return res.json({ success: true, data: detailedItems });
        }

        return res.json({ success: true, data: items || [] });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.getPendingSales = async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT 
                s.id,
                s.no_faktur,
                s.subtotal,
                s.diskon,
                s.total_bayar,
                s.keterangan_antrian,
                s.keterangan,
                s.customer_id,
                s.created_at,
                COALESCE(c.nama, 'Umum') AS nama_pelanggan
            FROM sales s
            LEFT JOIN customers c ON s.customer_id = c.id
            WHERE s.status_pembayaran = 'Pending'
            ORDER BY s.id DESC
        `);
        return res.json({ success: true, data: rows || [] });
    } catch (err) {
        console.error('Error getPendingSales:', err);
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.deleteSale = async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const { id } = req.params;

        const [saleRows] = await connection.query('SELECT no_faktur, status_pembayaran FROM sales WHERE id = ?', [id]);
        if (saleRows.length > 0) {
            const sale = saleRows[0];
            // Jika transaksi non-pending dihapus / dibatalkan, kembalikan stok
            if (sale.status_pembayaran !== 'Pending') {
                const [oldStockRows] = await connection.query(
                    `SELECT sc.product_id,
                            GREATEST(
                                SUM(CASE WHEN sc.tipe = 'PENJUALAN' THEN sc.qty_keluar ELSE 0 END) -
                                SUM(CASE WHEN sc.tipe = 'PENJUALAN_VOID' AND sc.keterangan LIKE 'Koreksi transaksi faktur %' THEN sc.qty_masuk ELSE 0 END),
                                0
                            ) AS total_qty_keluar
                     FROM stock_cards sc
                     JOIN item_products ip ON ip.id = sc.product_id
                     WHERE sc.no_ref = ? AND sc.tipe IN ('PENJUALAN', 'PENJUALAN_VOID')
                       AND LOWER(COALESCE(ip.tipe_item, '')) <> 'jasa'
                     GROUP BY sc.product_id`,
                    [sale.no_faktur]
                );
                for (const oldStock of oldStockRows) {
                    const qtyKeluar = Number(oldStock.total_qty_keluar) || 0;
                    if (qtyKeluar > 0) {
                        const [lastStock] = await connection.query(
                            'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1',
                            [oldStock.product_id]
                        );
                        const cur = lastStock.length > 0 ? (Number(lastStock[0].saldo_stok) || 0) : 0;
                        const newBal = cur + qtyKeluar;
                        await connection.query(
                            `INSERT INTO stock_cards 
                            (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at)
                            VALUES (?, ?, 'PENJUALAN_VOID', 'Pcs', 'ADJUSTMENT_MASUK', ?, ?, 0, ?, ?, NOW())`,
                            [
                                oldStock.product_id,
                                sale.no_faktur,
                                sale.no_faktur,
                                qtyKeluar,
                                newBal,
                                `Void / Hapus Transaksi Faktur ${sale.no_faktur}`
                            ]
                        );
                    }
                }
            }
            await connection.query('DELETE FROM sale_details WHERE sale_id = ?', [id]);
            await connection.query('DELETE FROM sales WHERE id = ?', [id]);
        }

        await connection.commit();
        return res.json({ success: true, message: 'Transaksi/Antrian dihapus' });
    } catch (err) {
        await connection.rollback();
        return res.status(500).json({ success: false, message: err.message });
    } finally {
        connection.release();
    }
};

/**
 * Update Status Pembayaran Transaksi (misal jika terlanjur Lunas padahal seharusnya Cashbon atau sebaliknya)
 */
exports.updatePaymentStatus = async (req, res) => {
    const connection = await db.getConnection();
    let transactionStarted = false;
    try {
        const saleId = Number.parseInt(req.params.id, 10);
        const {
            status_pembayaran,     // 'Cashbon' | 'Lunas'
            metode_pembayaran,     // 'Cashbon' | 'Tunai' | 'QRIS' | 'Transfer'
            customer_id,           // id pelanggan
            jumlah_uang,           // DP awal / nominal dibayar
            keterangan             // catatan transaksi
        } = req.body;

        if (!saleId || isNaN(saleId)) {
            return res.status(400).json({ success: false, message: 'ID transaksi tidak valid.' });
        }

        await connection.beginTransaction();
        transactionStarted = true;

        const [saleRows] = await connection.query('SELECT * FROM sales WHERE id = ? FOR UPDATE', [saleId]);
        if (!saleRows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan.' });
        }
        const sale = saleRows[0];

        // Validasi status
        const validStatuses = ['Lunas', 'Cashbon', 'Pending'];
        const targetStatus = status_pembayaran || sale.status_pembayaran;
        if (!validStatuses.includes(targetStatus)) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `Status pembayaran "${targetStatus}" tidak valid.` });
        }

        // Parsing customer_id secara aman (null jika tidak dipilih atau kosong, hindari NaN)
        let targetCustomerId = null;
        if (customer_id !== undefined && customer_id !== null && customer_id !== '' && customer_id !== 'null') {
            const parsed = Number.parseInt(customer_id, 10);
            targetCustomerId = (!isNaN(parsed) && parsed > 0) ? parsed : null;
        } else if (customer_id === undefined) {
            targetCustomerId = sale.customer_id || null;
        }

        // Validasi Pelanggan jika status diubah menjadi Cashbon
        if (targetStatus === 'Cashbon') {
            if (!targetCustomerId) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: 'Pelanggan wajib dipilih jika status transaksi diubah menjadi Cashbon.'
                });
            }
            // Pastikan pelanggan tersebut ada di database
            const [custRows] = await connection.query('SELECT id, nama FROM customers WHERE id = ? LIMIT 1', [targetCustomerId]);
            if (!custRows.length) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: 'Pelanggan yang dipilih tidak ditemukan di database.'
                });
            }
        }

        let targetMetode = metode_pembayaran;
        if (!targetMetode) {
            targetMetode = targetStatus === 'Cashbon' ? 'Cashbon' : (sale.metode_pembayaran === 'Cashbon' ? 'Tunai' : (sale.metode_pembayaran || 'Tunai'));
        }

        let targetJumlahUang = Math.round(Number(sale.jumlah_uang || 0));
        let targetKembalian = Math.round(Number(sale.kembalian || 0));
        const totalBayar = Math.round(Number(sale.total_bayar || 0));

        if (targetStatus === 'Cashbon') {
            // Jika cashbon: jumlah_uang adalah DP (default 0 atau input user)
            let dp = (jumlah_uang !== undefined && jumlah_uang !== null && jumlah_uang !== '')
                ? Math.max(0, Math.round(Number(jumlah_uang) || 0))
                : 0;
            // Jika DP yang dikirimkan >= totalBayar, reset ke 0 agar transaksi benar-benar berstatus piutang
            if (dp >= totalBayar && totalBayar > 0) {
                dp = 0;
            }
            targetJumlahUang = dp;
            targetKembalian = 0;
            targetMetode = 'Cashbon';
        } else if (targetStatus === 'Lunas') {
            // Jika lunas: jumlah_uang minimal sama dengan total_bayar
            if (jumlah_uang !== undefined && jumlah_uang !== null && jumlah_uang !== '') {
                const bayar = Math.max(0, Math.round(Number(jumlah_uang) || 0));
                if (bayar >= totalBayar) {
                    targetJumlahUang = bayar;
                    targetKembalian = bayar - totalBayar;
                } else {
                    targetJumlahUang = totalBayar;
                    targetKembalian = 0;
                }
            } else {
                targetJumlahUang = totalBayar;
                targetKembalian = 0;
            }
            if (targetMetode === 'Cashbon') {
                targetMetode = 'Tunai';
            }
        }

        // Penyesuaian Keterangan:
        // Keterangan BUKAN null, melainkan menyesuaikan status dan metode pembayaran:
        // - Jika Cashbon: "Pembayaran: Cashbon Rp ..." (atau dengan rincian DP jika ada)
        // - Jika Tunai/Lunas: "Pembayaran: Tunai Rp ..."
        let targetKeterangan = '';
        const manualNote = String(keterangan || sale.keterangan || '')
            .replace(/(?:^|\s*\|\s*)Pembayaran:.*$/i, '')
            .trim();

        if (targetStatus === 'Cashbon') {
            const sisaPiutang = Math.max(0, totalBayar - targetJumlahUang);
            const autoPaymentNote = targetJumlahUang > 0
                ? `Pembayaran: Tunai Rp ${targetJumlahUang.toLocaleString('id-ID')}; Cashbon Rp ${sisaPiutang.toLocaleString('id-ID')}`
                : `Pembayaran: Cashbon Rp ${sisaPiutang.toLocaleString('id-ID')}`;
            targetKeterangan = manualNote
                ? `${manualNote} | ${autoPaymentNote}`.substring(0, 255)
                : autoPaymentNote;
        } else {
            const autoPaymentNote = `Pembayaran: ${targetMetode || 'Tunai'} Rp ${targetJumlahUang.toLocaleString('id-ID')}`;
            targetKeterangan = manualNote
                ? `${manualNote} | ${autoPaymentNote}`.substring(0, 255)
                : autoPaymentNote;
        }

        // Jika user secara spesifik mengisi keterangan di form, selaraskan bila masih berisi teks pembayaran lama
        if (keterangan && typeof keterangan === 'string' && keterangan.trim()) {
            const trimmed = keterangan.trim();
            if (targetStatus === 'Cashbon' && trimmed.toLowerCase().startsWith('pembayaran: tunai')) {
                const sisaPiutang = Math.max(0, totalBayar - targetJumlahUang);
                targetKeterangan = `Pembayaran: Cashbon Rp ${sisaPiutang.toLocaleString('id-ID')}`;
            } else if (targetStatus === 'Lunas' && trimmed.toLowerCase().startsWith('pembayaran: cashbon')) {
                targetKeterangan = `Pembayaran: ${targetMetode || 'Tunai'} Rp ${targetJumlahUang.toLocaleString('id-ID')}`;
            } else {
                targetKeterangan = trimmed.substring(0, 255);
            }
        }

        await connection.query(
            `UPDATE sales 
             SET status_pembayaran = ?, metode_pembayaran = ?, customer_id = ?, jumlah_uang = ?, kembalian = ?, keterangan = ?
             WHERE id = ?`,
            [targetStatus, targetMetode, targetCustomerId, targetJumlahUang, targetKembalian, targetKeterangan, saleId]
        );

        await connection.commit();
        transactionStarted = false;

        res.json({
            success: true,
            message: `Status transaksi ${sale.no_faktur || sale.id} berhasil diperbarui menjadi "${targetStatus}".`,
            data: {
                id: saleId,
                status_pembayaran: targetStatus,
                metode_pembayaran: targetMetode,
                customer_id: targetCustomerId,
                jumlah_uang: targetJumlahUang,
                kembalian: targetKembalian,
                keterangan: targetKeterangan
            }
        });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        console.error('Error updatePaymentStatus:', err);
        res.status(500).json({ success: false, message: err.sqlMessage || err.message || 'Gagal mengubah status pembayaran.' });
    } finally {
        connection.release();
    }
};
