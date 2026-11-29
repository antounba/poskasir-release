// File: routes/saleRoutes.js
const express = require('express');
const router = express.Router();
const saleController = require('../controllers/saleController');
const printerController = require('../controllers/printerController'); // <-- Import printer controller

// ==========================================
// 1. RUTE STATIS (Harus diletakkan di atas rute parameter /:id)
// ==========================================
router.get('/next-invoice', saleController.getNextInvoice); // Generator nomor transaksi anti bentrok multi-perangkat
router.get('/pending', saleController.getPendingSales); // Endpoint antrian pending
router.post('/verify-admin', printerController.verifyAdminPassword); // Endpoint verifikasi password admin
router.get('/printers', printerController.getSystemPrinters); // Deteksi printer sistem tanpa kunci layanan
router.post('/default-printer', printerController.setDefaultPrinter); // Set printer default OS
router.post('/cash-drawer', printerController.openCashDrawer); // Buka laci kasir RJ11 4-pin langsung via printer thermal
router.post('/print-thermal', printerController.printThermalReceipt); // Cetak struk thermal langsung tanpa dialog browser
router.post('/send-whatsapp', printerController.sendWhatsAppFonnte); // Kirim struk transaksi via WhatsApp (Fonnte API)
router.get('/report', saleController.getSalesReport);

// ==========================================
// 2. RUTE UTAMA & PARAMETER
// ==========================================
router.get('/', saleController.getSalesHistory);
router.post('/', saleController.createSale); // Endpoint Simpan Transaksi

router.put('/:id/payment-status', saleController.updatePaymentStatus);
router.patch('/:id/payment-status', saleController.updatePaymentStatus);
router.put('/:id', saleController.updateSale);
router.get('/:id/details', saleController.getSaleDetail);
router.delete('/:id', saleController.deleteSale);

module.exports = router;