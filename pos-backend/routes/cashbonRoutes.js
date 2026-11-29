// File: routes/cashbonRoutes.js
const express = require('express');
const router = express.Router();
const cashbonController = require('../controllers/cashbonController');

router.get('/customers', cashbonController.getCustomersWithCashbon);
router.get('/customer/:customerId/sales', cashbonController.getCustomerCashbonSales);
router.get('/sale/:saleId', cashbonController.getSaleDetail);
router.post('/pay', cashbonController.payCashbon);
router.post('/pay-all', cashbonController.payAllCustomerCashbon);
router.get('/receipt/:paymentId', cashbonController.getPaymentReceipt);

module.exports = router;
