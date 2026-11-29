// File: server.js
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const { verifyApiKey } = require('./middleware/authMiddleware');
const db = require('./config/db');

// Import Routes
const authRoutes = require('./routes/authRoutes');
const systemRoutes = require('./routes/systemRoutes');
const settingRoutes = require('./routes/settingRoutes');
const unitRoutes = require('./routes/unitRoutes');
const productRoutes = require('./routes/productRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const brandRoutes = require('./routes/brandRoutes');
const customerRoutes = require('./routes/customerRoutes');
const supplierRoutes = require('./routes/supplierRoutes');
const saleRoutes = require('./routes/saleRoutes');
const userRoutes = require('./routes/userRoutes');
const purchaseRoutes = require('./routes/purchaseRoutes');
const stockOpnameRoutes = require('./routes/stockOpnameRoutes');
const barcodeTemplateRoutes = require('./routes/barcodeTemplateRoutes');
const notaTemplateRoutes = require('./routes/notaTemplateRoutes');
const cashbonRoutes = require('./routes/cashbonRoutes');
const depositRoutes = require('./routes/depositRoutes');
const licenseRoutes = require('./routes/licenseRoutes');
const licenseController = require('./controllers/licenseController');
const qrisRoutes = require('./routes/qrisRoutes');
const qrisController = require('./controllers/qrisController');
const telegramRoutes = require('./routes/telegramRoutes');
const telegramController = require('./controllers/telegramController');
const whatsappRoutes = require('./routes/whatsappRoutes');
const whatsappController = require('./controllers/whatsappController');
const googleDriveController = require('./controllers/googleDriveController');

const path = require('path');

const app = express();

app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'x-api-key'] }));
app.use(express.json({
    limit: '20mb',
    verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
    }
}));
app.use(express.urlencoded({ limit: '20mb', extended: true }));

// 1. PUBLIC ROUTES (Hanya status server dan login)
app.get('/api/system/status', async (req, res) => {
    try {
        await db.query('SELECT 1');
        return res.json({ success: true, status: 'online', server: 'online', database: 'online' });
    } catch (error) {
        console.error('Health check database gagal:', error.message);
        return res.status(503).json({
            success: false,
            status: 'offline',
            server: 'online',
            database: 'offline'
        });
    }
});
app.get('/api/system/google-drive/callback', googleDriveController.oauthCallback);
app.get('/api/qris/stream', qrisController.streamQrisNotif);
app.post('/api/qris/incoming-notif', qrisController.incomingQrisNotif);
app.post('/api/qris/dana/notify', qrisController.danaNotify);
app.post('/v1.0/debit/notify', qrisController.danaNotify);
app.post('/api/telegram/webhook', telegramController.handleWebhook);
app.get('/api/whatsapp/webhook', (_req, res) => res.status(200).json({ status: true, message: 'Fonnte WhatsApp webhook ready' }));
app.post('/api/whatsapp/webhook', whatsappController.handleWebhook);
app.use('/api/auth', authRoutes);

// 2. MIDDLEWARE KUNCI API (Semua rute di bawah wajib lulus API Key)
app.use('/api', verifyApiKey);
app.use('/api/license', licenseRoutes);
app.use('/api', licenseController.verifyLicenseMiddleware);

// 3. PROTECTED ROUTES (Telah dilindungi API Key)
app.use('/api', systemRoutes);
app.use('/api/settings', settingRoutes);
app.use('/api/units', unitRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/brands', brandRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/products', productRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api/users', userRoutes);
app.use('/api/purchases', purchaseRoutes);
app.use('/api/stock-opnames', stockOpnameRoutes);
app.use('/api/barcode-templates', barcodeTemplateRoutes);
app.use('/api/nota-template', notaTemplateRoutes);
app.use('/api/cashbon', cashbonRoutes);
app.use('/api/deposits', depositRoutes);
app.use('/api/qris', qrisRoutes);
app.use('/api/telegram', telegramRoutes);
app.use('/api/whatsapp', whatsappRoutes);

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || '0.0.0.0';
const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Server Backend POS berjalan di ${HOST}:${PORT}`);
    googleDriveController.startDailyBackupScheduler();
    // Pastikan kolom users.pin_code siap menyimpan hash PIN (bcrypt)
    require('./controllers/authController').ensurePinColumn()
        .catch(err => console.error('⚠️ Gagal menyiapkan kolom PIN hash:', err.message));
    // Pastikan tabel nota_template dan kolom settings.fonnte_token siap di database
    require('./controllers/notaTemplateController').ensureSchemaUpdates()
        .catch(err => console.error('⚠️ Gagal menyiapkan tabel nota_template / fonnte_token:', err.message));
    // Pastikan tabel deposit siap di database agar ikut dalam proses backup & reset data
    require('./controllers/depositController').ensureDepositTable()
        .catch(err => console.error('⚠️ Gagal menyiapkan tabel deposit:', err.message));
    // Pastikan tabel lisensi siap di database
    licenseController.ensureLicenseTable()
        .catch(err => console.error('⚠️ Gagal menyiapkan tabel lisensi:', err.message));
    // Pastikan tabel qris_accounts siap di database
    qrisController.ensureQrisTable()
        .catch(err => console.error('⚠️ Gagal menyiapkan tabel qris_accounts:', err.message));
    // Pastikan tabel app_update_config siap di database
    require('./controllers/updateController').ensureUpdateTable()
        .catch(err => console.error('⚠️ Gagal menyiapkan tabel app_update_config:', err.message));
    // Jalankan migrasi database otomatis (penambahan tabel/kolom dari update terbaru)
    require('./utils/migrationRunner').runMigrations()
        .then(res => {
            if (res.applied?.length) {
                console.log(`✅ Migrasi DB otomatis diterapkan (${res.applied.length}): ${res.applied.join(', ')}`);
            }
        })
        .catch(err => console.error('⚠️ Gagal menjalankan migrasi database otomatis:', err.message));
});

httpServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
        console.error(`❌ [PORT BENTROK] Port ${PORT} sudah dipakai oleh aplikasi lain (misal Node.js lain)!`);
        console.error(`👉 Ubah PORT di pos-backend/.env (misal PORT=5005) lalu restart server.`);
        process.exit(1);
    }
    console.error('❌ Server error:', err.message);
});
