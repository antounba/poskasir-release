// File: controllers/cashbonController.js
const db = require('../config/db');

/**
 * 1. Mendapatkan daftar pelanggan yang memiliki tanggungan cashbon/piutang aktif.
 */
exports.getCustomersWithCashbon = async (req, res) => {
    try {
        // Auto-heal 1: Normalisasi transaksi yang diubah dari Lunas ke Cashbon
        // Jika status Cashbon tapi jumlah_uang >= total_bayar dan belum ada pembayaran di cashbon_payments,
        // reset jumlah_uang = 0, kembalian = 0, metode_pembayaran = 'Cashbon', dan keterangan = "Pembayaran: Cashbon Rp ..."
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
        `);

        // Auto-heal 2: Perbarui keterangan lama (seperti NULL atau Pembayaran: Tunai...) pada nota cashbon menjadi "Pembayaran: Cashbon Rp ..."
        await db.query(`
            UPDATE sales 
            SET keterangan = CONCAT('Pembayaran: Cashbon Rp ', REPLACE(FORMAT(total_bayar, 0), ',', '.'))
            WHERE status_pembayaran IN ('Cashbon', 'Belum Lunas')
              AND (
                keterangan IS NULL 
                OR TRIM(keterangan) = ''
                OR LOWER(keterangan) LIKE '%pembayaran: tunai%'
              )
        `);

        const query = `
            SELECT 
                COALESCE(c.id, 0) AS customer_id,
                COALESCE(c.kode_pelanggan, 'UMUM') AS kode_pelanggan,
                COALESCE(c.nama, 'Pelanggan Umum') AS nama_pelanggan,
                COALESCE(c.telepon, '-') AS telepon,
                COALESCE(c.alamat, '-') AS alamat,
                COALESCE(c.limit_cashbon, 0) AS limit_cashbon,
                COUNT(DISTINCT s.id) AS total_nota,
                SUM(s.total_bayar) AS total_penjualan,
                SUM(COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0)) AS total_terbayar,
                SUM(s.total_bayar - (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0))) AS sisa_cashbon,
                MIN(s.created_at) AS cashbon_tertua,
                MAX(s.created_at) AS cashbon_terbaru
            FROM sales s
            LEFT JOIN customers c ON s.customer_id = c.id
            LEFT JOIN (
                SELECT sale_id, SUM(jumlah_bayar) AS total_bayar_cicilan
                FROM cashbon_payments
                GROUP BY sale_id
            ) p ON s.id = p.sale_id
            WHERE 
                s.status_pembayaran <> 'Lunas'
                AND s.status_pembayaran <> 'Pending'
                AND (s.total_bayar > (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0)))
            GROUP BY COALESCE(c.id, 0), c.kode_pelanggan, c.nama, c.telepon, c.alamat, c.limit_cashbon
            HAVING sisa_cashbon > 0
            ORDER BY sisa_cashbon DESC, nama_pelanggan ASC
        `;

        const [rows] = await db.query(query);

        const data = rows.map(r => ({
            ...r,
            limit_cashbon: Math.round(Number(r.limit_cashbon || 0)),
            total_nota: Number(r.total_nota || 0),
            total_penjualan: Math.round(Number(r.total_penjualan || 0)),
            total_terbayar: Math.round(Number(r.total_terbayar || 0)),
            sisa_cashbon: Math.round(Number(r.sisa_cashbon || 0))
        }));

        res.json({ success: true, data });
    } catch (err) {
        console.error('Error getCustomersWithCashbon:', err);
        res.status(500).json({ success: false, message: 'Gagal mengambil data pelanggan cashbon: ' + err.message });
    }
};

/**
 * 2. Mendapatkan daftar nota transaksi cashbon milik pelanggan tertentu.
 */
exports.getCustomerCashbonSales = async (req, res) => {
    try {
        const customerId = req.params.customerId;
        if (!customerId) {
            return res.status(400).json({ success: false, message: 'ID Pelanggan tidak valid' });
        }

        // Auto-heal untuk pelanggan ini jika ada transaksi cashbon yang jumlah_uang >= total_bayar
        await db.query(`
            UPDATE sales 
            SET jumlah_uang = 0, 
                kembalian = 0, 
                metode_pembayaran = 'Cashbon',
                keterangan = CONCAT('Pembayaran: Cashbon Rp ', REPLACE(FORMAT(total_bayar, 0), ',', '.'))
            WHERE (customer_id = ? OR (? = '0' AND customer_id IS NULL))
              AND status_pembayaran IN ('Cashbon', 'Belum Lunas') 
              AND jumlah_uang >= total_bayar 
              AND total_bayar > 0
              AND id NOT IN (SELECT DISTINCT sale_id FROM cashbon_payments)
        `, [customerId, customerId]);

        await db.query(`
            UPDATE sales 
            SET keterangan = CONCAT('Pembayaran: Cashbon Rp ', REPLACE(FORMAT(total_bayar, 0), ',', '.'))
            WHERE (customer_id = ? OR (? = '0' AND customer_id IS NULL))
              AND status_pembayaran IN ('Cashbon', 'Belum Lunas')
              AND (
                keterangan IS NULL 
                OR TRIM(keterangan) = ''
                OR LOWER(keterangan) LIKE '%pembayaran: tunai%'
              )
        `, [customerId, customerId]);

        // Ambil data sales pelanggan (menggunakan kolom u.name untuk users dan LEFT JOIN customers)
        const salesQuery = `
            SELECT 
                s.id,
                s.no_faktur,
                s.user_id,
                COALESCE(u.name, 'Kasir') AS nama_kasir,
                COALESCE(s.customer_id, 0) AS customer_id,
                COALESCE(c.nama, 'Pelanggan Umum') AS nama_pelanggan,
                COALESCE(c.telepon, '-') AS telepon_pelanggan,
                COALESCE(c.alamat, '-') AS alamat_pelanggan,
                s.subtotal,
                s.diskon,
                s.total_bayar,
                COALESCE(s.jumlah_uang, 0) AS dp_awal,
                COALESCE(p.total_bayar_cicilan, 0) AS total_cicilan,
                (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0)) AS total_dibayar,
                (s.total_bayar - (COALESCE(s.jumlah_uang, 0) + COALESCE(p.total_bayar_cicilan, 0))) AS sisa_cashbon,
                s.metode_pembayaran,
                s.status_pembayaran,
                s.keterangan,
                s.created_at
            FROM sales s
            LEFT JOIN customers c ON s.customer_id = c.id
            LEFT JOIN users u ON s.user_id = u.id
            LEFT JOIN (
                SELECT sale_id, SUM(jumlah_bayar) AS total_bayar_cicilan
                FROM cashbon_payments
                GROUP BY sale_id
            ) p ON s.id = p.sale_id
            WHERE (s.customer_id = ? OR (? = '0' AND s.customer_id IS NULL))
            ORDER BY s.created_at DESC
        `;

        const [sales] = await db.query(salesQuery, [customerId, customerId]);

        // Ambil items untuk semua sales tersebut dari sale_details JOIN item_products & item_units
        if (sales.length > 0) {
            const saleIds = sales.map(s => s.id);
            const [items] = await db.query(
                `SELECT 
                    sd.id,
                    sd.sale_id,
                    sd.product_id,
                    COALESCE(p.kode_item, '') AS kode_barang,
                    COALESCE(p.nama_item, 'Barang/Jasa') AS nama_barang,
                    COALESCE(p.nama_item, 'Barang/Jasa') AS nama,
                    COALESCE(u.nama_satuan, 'Pcs') AS satuan,
                    sd.qty,
                    sd.harga_satuan,
                    sd.subtotal
                 FROM sale_details sd
                 LEFT JOIN item_products p ON sd.product_id = p.id
                 LEFT JOIN item_units u ON p.id = u.product_id AND u.is_default_unit = 1
                 WHERE sd.sale_id IN (?)
                 ORDER BY sd.id ASC`,
                [saleIds]
            );

            // Ambil riwayat pembayaran cicilan dari cashbon_payments
            const [payments] = await db.query(
                `SELECT 
                    id, sale_id, customer_id, jumlah_bayar, tanggal_bayar, keterangan
                 FROM cashbon_payments
                 WHERE sale_id IN (?)
                 ORDER BY tanggal_bayar DESC`,
                [saleIds]
            );

            sales.forEach(sale => {
                sale.items = items.filter(it => it.sale_id === sale.id);
                sale.payments = payments.filter(pm => pm.sale_id === sale.id);
            });
        }

        const data = sales.map(sale => {
            const isLunasStatus = String(sale.status_pembayaran || '').toLowerCase() === 'lunas';
            const rawDp = Math.round(Number(sale.dp_awal || sale.jumlah_uang || 0));
            const rawCicilan = Math.round(Number(sale.total_cicilan || 0));
            const totalBayar = Math.round(Number(sale.total_bayar || 0));
            const isConvertedFromLunas = !isLunasStatus && totalBayar > 0 && (rawDp + rawCicilan) >= totalBayar;
            const dpAwal = isConvertedFromLunas ? 0 : rawDp;
            const cicilan = isConvertedFromLunas ? 0 : rawCicilan;
            const totalDibayar = isLunasStatus ? totalBayar : (dpAwal + cicilan);
            const sisa = isLunasStatus ? 0 : Math.max(0, totalBayar - totalDibayar);
            return {
                ...sale,
                total_bayar: totalBayar,
                subtotal: Math.round(Number(sale.subtotal || 0)),
                diskon: Math.round(Number(sale.diskon || 0)),
                dp_awal: dpAwal,
                total_cicilan: cicilan,
                total_dibayar: totalDibayar,
                sisa_cashbon: sisa
            };
        });

        res.json({ success: true, data });
    } catch (err) {
        console.error('Error getCustomerCashbonSales:', err);
        res.status(500).json({ success: false, message: 'Gagal mengambil nota cashbon: ' + err.message });
    }
};

/**
 * 3. Mendapatkan rincian 1 nota penjualan lengkap.
 */
exports.getSaleDetail = async (req, res) => {
    try {
        const saleId = req.params.saleId;
        const [saleRows] = await db.query(
            `SELECT 
                s.*,
                c.nama AS nama_pelanggan,
                c.kode_pelanggan,
                c.telepon AS telepon_pelanggan,
                c.alamat AS alamat_pelanggan,
                COALESCE(u.name, 'Kasir') AS nama_kasir
             FROM sales s
             LEFT JOIN customers c ON s.customer_id = c.id
             LEFT JOIN users u ON s.user_id = u.id
             WHERE s.id = ?`,
            [saleId]
        );

        if (!saleRows.length) {
            return res.status(404).json({ success: false, message: 'Nota transaksi tidak ditemukan' });
        }

        const sale = saleRows[0];
        const [items] = await db.query(
            `SELECT 
                sd.id,
                sd.sale_id,
                sd.product_id,
                COALESCE(p.kode_item, '') AS kode_barang,
                COALESCE(p.nama_item, 'Barang/Jasa') AS nama_barang,
                COALESCE(p.nama_item, 'Barang/Jasa') AS nama,
                COALESCE(u.nama_satuan, 'Pcs') AS satuan,
                sd.qty,
                sd.harga_satuan,
                sd.subtotal
             FROM sale_details sd
             LEFT JOIN item_products p ON sd.product_id = p.id
             LEFT JOIN item_units u ON p.id = u.product_id AND u.is_default_unit = 1
             WHERE sd.sale_id = ?
             ORDER BY sd.id ASC`,
            [saleId]
        );
        const [payments] = await db.query('SELECT * FROM cashbon_payments WHERE sale_id = ? ORDER BY tanggal_bayar DESC', [saleId]);

        const totalCicilan = payments.reduce((sum, p) => sum + Math.round(Number(p.jumlah_bayar || 0)), 0);
        const totalDibayar = Math.round(Number(sale.jumlah_uang || 0)) + totalCicilan;
        const sisaTagihan = Math.max(0, Math.round(Number(sale.total_bayar || 0)) - totalDibayar);

        sale.items = items;
        sale.payments = payments;
        sale.total_cicilan = totalCicilan;
        sale.total_dibayar = totalDibayar;
        sale.sisa_cashbon = sisaTagihan;

        res.json({ success: true, data: sale });
    } catch (err) {
        console.error('Error getSaleDetail:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

/**
 * 4. Input Pembayaran / Pelunasan Cashbon.
 */
exports.payCashbon = async (req, res) => {
    const connection = await db.getConnection();
    try {
        const { sale_id, customer_id, jumlah_bayar, keterangan } = req.body;

        const numBayar = Math.round(parseFloat(jumlah_bayar));
        if (!sale_id || isNaN(numBayar) || numBayar <= 0) {
            return res.status(400).json({ success: false, message: 'Nominal pembayaran tidak valid.' });
        }

        await connection.beginTransaction();

        const [sales] = await connection.query(
            'SELECT id, customer_id, total_bayar, jumlah_uang, status_pembayaran, no_faktur FROM sales WHERE id = ? FOR UPDATE',
            [sale_id]
        );

        if (!sales.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Transaksi penjualan tidak ditemukan.' });
        }

        const sale = sales[0];
        const effectiveCustomerId = customer_id || sale.customer_id;

        const [existingPayments] = await connection.query(
            'SELECT COALESCE(SUM(jumlah_bayar), 0) AS total_cicilan FROM cashbon_payments WHERE sale_id = ?',
            [sale_id]
        );

        const dpAwal = Math.round(Number(sale.jumlah_uang || 0));
        const cicilanLama = Math.round(Number(existingPayments[0]?.total_cicilan || 0));
        const sisaSebelumnya = Math.max(0, Math.round(Number(sale.total_bayar)) - (dpAwal + cicilanLama));

        const [paymentResult] = await connection.query(
            `INSERT INTO cashbon_payments (sale_id, customer_id, jumlah_bayar, keterangan, tanggal_bayar)
             VALUES (?, ?, ?, ?, NOW())`,
            [sale_id, effectiveCustomerId, numBayar, keterangan || 'Pembayaran Pelunasan Cashbon']
        );

        const sisaBaru = Math.max(0, sisaSebelumnya - numBayar);
        const isLunas = sisaBaru <= 0;

        if (isLunas) {
            await connection.query(
                `UPDATE sales SET status_pembayaran = 'Lunas' WHERE id = ?`,
                [sale_id]
            );
        }

        await connection.commit();

        res.json({
            success: true,
            message: isLunas ? 'Pembayaran berhasil! Nota transaksi ini telah LUNAS.' : 'Pembayaran cicilan berhasil disimpan.',
            data: {
                payment_id: paymentResult.insertId,
                sale_id: sale.id,
                no_faktur: sale.no_faktur,
                jumlah_bayar: numBayar,
                sisa_cashbon: sisaBaru,
                is_lunas: isLunas
            }
        });
    } catch (err) {
        await connection.rollback();
        console.error('Error payCashbon:', err);
        res.status(500).json({ success: false, message: 'Gagal memproses pembayaran: ' + err.message });
    } finally {
        connection.release();
    }
};

/**
 * 5. Mendapatkan data Kwitansi Pelunasan berdasarkan payment_id.
 */
exports.getPaymentReceipt = async (req, res) => {
    try {
        const paymentId = req.params.paymentId;
        const [paymentRows] = await db.query(
            `SELECT 
                p.id AS payment_id,
                p.sale_id,
                p.jumlah_bayar,
                p.tanggal_bayar,
                p.keterangan AS catatan_bayar,
                s.no_faktur,
                s.total_bayar,
                s.jumlah_uang AS dp_awal,
                s.status_pembayaran,
                s.created_at AS tanggal_transaksi,
                c.id AS customer_id,
                c.nama AS nama_pelanggan,
                c.kode_pelanggan,
                c.telepon,
                c.alamat,
                COALESCE(u.name, 'Kasir') AS nama_kasir
             FROM cashbon_payments p
             JOIN sales s ON p.sale_id = s.id
             LEFT JOIN customers c ON p.customer_id = c.id
             LEFT JOIN users u ON s.user_id = u.id
             WHERE p.id = ?`,
            [paymentId]
        );

        if (!paymentRows.length) {
            return res.status(404).json({ success: false, message: 'Data pembayaran tidak ditemukan.' });
        }

        const payment = paymentRows[0];

        const [allPayments] = await db.query(
            'SELECT id, jumlah_bayar, tanggal_bayar FROM cashbon_payments WHERE sale_id = ? ORDER BY tanggal_bayar ASC',
            [payment.sale_id]
        );

        const totalSemuaCicilan = allPayments.reduce((sum, item) => sum + Math.round(Number(item.jumlah_bayar || 0)), 0);
        const totalDibayar = Math.round(Number(payment.dp_awal || 0)) + totalSemuaCicilan;
        const sisaSaatIni = Math.max(0, Math.round(Number(payment.total_bayar || 0)) - totalDibayar);

        payment.all_payments = allPayments;
        payment.total_dibayar = totalDibayar;
        payment.sisa_saat_ini = sisaSaatIni;

        res.json({ success: true, data: payment });
    } catch (err) {
        console.error('Error getPaymentReceipt:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

/**
 * 6. Pelunasan Seluruh Nota Cashbon Pelanggan Sekaligus (Bayar Pelunasan Semua Jumlah).
 */
exports.payAllCustomerCashbon = async (req, res) => {
    const connection = await db.getConnection();
    try {
        const { customer_id, jumlah_bayar, keterangan } = req.body;
        if (!customer_id) {
            return res.status(400).json({ success: false, message: 'ID Pelanggan tidak valid.' });
        }

        await connection.beginTransaction();

        // 1. Ambil data pelanggan
        const [custRows] = await connection.query(
            'SELECT id, kode_pelanggan, nama, telepon, alamat FROM customers WHERE id = ? FOR UPDATE',
            [customer_id]
        );
        if (!custRows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Data pelanggan tidak ditemukan.' });
        }
        const customer = custRows[0];

        // 2. Ambil semua sales milik customer ini yang belum lunas
        const [sales] = await connection.query(
            `SELECT 
                s.id, s.no_faktur, s.total_bayar, COALESCE(s.jumlah_uang, 0) AS dp_awal,
                COALESCE(p.total_cicilan, 0) AS total_cicilan,
                s.status_pembayaran, s.created_at
             FROM sales s
             LEFT JOIN (
                 SELECT sale_id, SUM(jumlah_bayar) AS total_cicilan
                 FROM cashbon_payments
                 WHERE customer_id = ?
                 GROUP BY sale_id
             ) p ON s.id = p.sale_id
             WHERE s.customer_id = ?
             ORDER BY s.created_at ASC, s.id ASC FOR UPDATE`,
            [customer_id, customer_id]
        );

        // Filter nota yang masih ada sisa cashbon > 0
        const unpaidSales = [];
        let totalHutangAktif = 0;

        for (const s of sales) {
            const totBayar = Math.round(Number(s.total_bayar || 0));
            const dp = Math.round(Number(s.dp_awal || 0));
            const cicilan = Math.round(Number(s.total_cicilan || 0));
            const sisa = Math.max(0, totBayar - (dp + cicilan));
            if (sisa > 0) {
                unpaidSales.push({
                    id: s.id,
                    no_faktur: s.no_faktur,
                    total_bayar: totBayar,
                    total_dibayar: dp + cicilan,
                    sisa_cashbon: sisa
                });
                totalHutangAktif += sisa;
            }
        }

        if (unpaidSales.length === 0) {
            await connection.rollback();
            return res.json({ success: true, message: 'Semua nota transaksi pelanggan ini sudah lunas!', settled_sales: [] });
        }

        // Tentukan jumlah bayar: jika tidak dikirim atau >= totalHutangAktif, maka bayar lunas penuh
        let nominalBayar = Math.round(parseFloat(jumlah_bayar));
        if (isNaN(nominalBayar) || nominalBayar <= 0 || nominalBayar >= totalHutangAktif) {
            nominalBayar = totalHutangAktif;
        }

        let sisaUangBayar = nominalBayar;
        const settledSales = [];
        const paymentIds = [];

        for (const sale of unpaidSales) {
            if (sisaUangBayar <= 0) break;

            const alokasi = Math.min(sale.sisa_cashbon, sisaUangBayar);
            const isLunasNota = alokasi >= sale.sisa_cashbon;

            const [pRes] = await connection.query(
                `INSERT INTO cashbon_payments (sale_id, customer_id, jumlah_bayar, keterangan, tanggal_bayar)
                 VALUES (?, ?, ?, ?, NOW())`,
                [sale.id, customer_id, alokasi, keterangan || `Pelunasan Semua Cashbon Nota ${sale.no_faktur}`]
            );
            paymentIds.push(pRes.insertId);

            if (isLunasNota) {
                await connection.query(
                    `UPDATE sales SET status_pembayaran = 'Lunas' WHERE id = ?`,
                    [sale.id]
                );
            }

            settledSales.push({
                sale_id: sale.id,
                no_faktur: sale.no_faktur,
                jumlah_bayar: alokasi,
                sisa_sebelumnya: sale.sisa_cashbon,
                sisa_akhir: Math.max(0, sale.sisa_cashbon - alokasi),
                is_lunas: isLunasNota
            });

            sisaUangBayar -= alokasi;
        }

        await connection.commit();

        const sisaPiutangPelangganBaru = Math.max(0, totalHutangAktif - nominalBayar);

        res.json({
            success: true,
            message: sisaPiutangPelangganBaru <= 0
                ? `Pelunasan TOTAL Berhasil! Seluruh nota cashbon (${settledSales.length} Nota) telah LUNAS 100%.`
                : `Pembayaran pelunasan berhasil dialokasikan ke ${settledSales.length} nota cashbon.`,
            data: {
                customer_id: customer.id,
                kode_pelanggan: customer.kode_pelanggan,
                nama_pelanggan: customer.nama,
                telepon: customer.telepon,
                alamat: customer.alamat,
                total_bayar: nominalBayar,
                total_sebelumnya: totalHutangAktif,
                sisa_piutang_pelanggan: sisaPiutangPelangganBaru,
                settled_sales: settledSales,
                payment_ids: paymentIds,
                tanggal_bayar: new Date(),
                keterangan: keterangan || 'Pelunasan Seluruh Nota Cashbon'
            }
        });

    } catch (err) {
        await connection.rollback();
        console.error('Error payAllCustomerCashbon:', err);
        res.status(500).json({ success: false, message: 'Gagal memproses pelunasan semua nota: ' + err.message });
    } finally {
        connection.release();
    }
};
