// File: routes/notaTemplateRoutes.js
const express = require('express');
const router = express.Router();
const notaTemplateController = require('../controllers/notaTemplateController');

router.get('/', notaTemplateController.getTemplates);
router.post('/', notaTemplateController.saveTemplate);

module.exports = router;
