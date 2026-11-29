// File: routes/stockOpnameRoutes.js
const express = require('express');
const router = express.Router();
const stockOpnameController = require('../controllers/stockOpnameController');

// POST /api/stock-opnames/adjust
router.post('/adjust', stockOpnameController.adjustStock);
router.post('/adjust-batch', stockOpnameController.adjustStockBatch);
router.get('/cards/:productId', stockOpnameController.getStockCardHistory);
router.put('/threshold/:productId', stockOpnameController.updateProductMinStock);

module.exports = router;