// File: routes/productRoutes.js
const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const productController = require('../controllers/productController');

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadPath = path.join(__dirname, '../uploads/products');
        if (!fs.existsSync(uploadPath)) {
            fs.mkdirSync(uploadPath, { recursive: true });
        }
        cb(null, uploadPath);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname);
        cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 3 * 1024 * 1024 }, // 3MB limit
    fileFilter: (req, file, cb) => {
        if (/image\/(jpeg|jpg|png|webp|gif)/.test(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Hanya format gambar (JPEG, PNG, WEBP, GIF) yang diizinkan!'));
        }
    }
});

router.get('/next-code', productController.getNextCode);
router.post('/upload-image', (req, res, next) => {
    upload.single('image')(req, res, (err) => {
        if (err) {
            console.error('Upload image error:', err);
            return res.status(400).json({
                success: false,
                message: err.message || 'Gagal mengunggah gambar produk.'
            });
        }
        next();
    });
}, productController.uploadImage);
router.post('/import', productController.importItems);
router.get('/', productController.getAll);
router.post('/', productController.create);
router.post('/item-mahir', productController.createItemMahir);
router.put('/item-mahir/:id', productController.updateItemMahir); 
router.put('/datasheet-row/:id', productController.datasheetRowUpdate);
router.put('/quick-price/:id', productController.quickPriceUpdate); 
router.put('/inline-update/:id', productController.inlineUpdate); 
router.put('/:id', productController.update);
router.delete('/:id', productController.delete);

module.exports = router;
