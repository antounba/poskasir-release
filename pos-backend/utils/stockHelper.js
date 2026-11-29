// File: utils/stockHelper.js
const db = require('../config/db');

/**
 * Tambah / Kurangi stok barang dan catat ke Kartu Stok
 * @param {Object} connection - Koneksi transaksi MySQL (optional)
 * @param {Number} productId - ID barang di item_products
 * @param {String} unitName - Satuan barang (Pcs, Pak, Dus)
 * @param {Number} qty - Jumlah barang (positif)
 * @param {String} tipeTransaksi - 'PEMBELIAN' | 'ADJUSTMENT_MASUK' | 'ADJUSTMENT_KELUAR'
 * @param {String} refNo - Nomor Nota Pembelian / Bukti Opname
 * @param {String} keterangan - Catatan tambahan
 */
exports.updateStock = async ({
    connection = null,
    productId,
    unitName = 'Pcs',
    qty = 0,
    tipeTransaksi = 'PEMBELIAN',
    refNo = '',
    keterangan = ''
}) => {
    const conn = connection || (await db.getConnection());
    const isLocalConn = !connection;

    try {
        if (isLocalConn) await conn.beginTransaction();

        // 1. Ambil faktor konversi satuan jika barang dibeli dalam PAK/DUS (misal: 1 Pak = 12 Pcs)
        const [unitRows] = await conn.query(
            'SELECT konversi FROM item_units WHERE product_id = ? AND nama_satuan = ?',
            [productId, unitName]
        );
        const konversi = unitRows.length > 0 ? Number(unitRows[0].konversi) || 1 : 1;
        const totalQtyBase = qty * konversi; // Konversi ke satuan dasar (Pcs)
        if (!Number.isSafeInteger(totalQtyBase)) {
            throw new Error('Jumlah stok hasil konversi harus berupa angka bulat yang valid.');
        }

        // 2. Hitung qty masuk / keluar
        const isMasuk = ['PEMBELIAN', 'ADJUSTMENT_MASUK'].includes(tipeTransaksi);
        const qtyMasuk = isMasuk ? totalQtyBase : 0;
        const qtyKeluar = isMasuk ? 0 : totalQtyBase;

        // 3. Hitung saldo stok terakhir dari stock_cards
        const [lastStockRows] = await conn.query(
            'SELECT saldo_stok FROM stock_cards WHERE product_id = ? ORDER BY id DESC LIMIT 1',
            [productId]
        );
        const currentBalance = lastStockRows.length > 0 ? Number(lastStockRows[0].saldo_stok) || 0 : 0;
        const newBalance = currentBalance + qtyMasuk - qtyKeluar;

        // 4. Catat transaksi ke stock_cards
        await conn.query(
            `INSERT INTO stock_cards
             (product_id, no_ref, tipe, unit_name, tipe_transaksi, referensi_no, qty_masuk, qty_keluar, saldo_stok, keterangan, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
                productId,
                refNo,
                tipeTransaksi,
                unitName,
                tipeTransaksi,
                refNo,
                qtyMasuk,
                qtyKeluar,
                newBalance,
                keterangan
            ]
        );

        if (isLocalConn) await conn.commit();
        return { success: true, newBalance };
    } catch (err) {
        if (isLocalConn) await conn.rollback();
        throw err;
    } finally {
        if (isLocalConn) conn.release();
    }
};