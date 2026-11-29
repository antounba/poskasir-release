// File: routes/settingRoutes.js
const express = require('express');
const router = express.Router();
const settingController = require('../controllers/settingController');
const multer = require('multer');

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/'),
    filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`)
});
const upload = multer({ storage });

router.get('/', settingController.getSettings);
router.put('/', upload.fields([{ name: 'logo_toko' }, { name: 'stempel_toko' }]), settingController.updateSettings);

module.exports = router;