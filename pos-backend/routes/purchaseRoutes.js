// File: routes/purchaseRoutes.js
const express = require('express');
const router = express.Router();
const purchaseController = require('../controllers/purchaseController');

router.get('/', purchaseController.getPurchases);
router.get('/suppliers', purchaseController.getSuppliers);
router.get('/:id', purchaseController.getPurchaseById);
router.post('/', purchaseController.createPurchase);
router.put('/:id', purchaseController.updatePurchase); // <-- Tambahkan route PUT untuk Edit
router.delete('/:id', purchaseController.deletePurchase);

module.exports = router;