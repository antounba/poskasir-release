// File: routes/barcodeTemplateRoutes.js
const express = require('express');
const router = express.Router();
const barcodeTemplateController = require('../controllers/barcodeTemplateController');

// Deteksi & aktivasi printer OS / Windows
router.get('/system/printers', barcodeTemplateController.getSystemPrinters);
router.post('/system/default-printer', barcodeTemplateController.activateSystemPrinter);

// CRUD Template Barcode & QR
router.get('/', barcodeTemplateController.getAllTemplates);
router.get('/:id', barcodeTemplateController.getTemplateById);
router.post('/', barcodeTemplateController.createTemplate);
router.put('/:id', barcodeTemplateController.updateTemplate);
router.put('/:id/default', barcodeTemplateController.setDefaultTemplate);
router.delete('/:id', barcodeTemplateController.deleteTemplate);

module.exports = router;
