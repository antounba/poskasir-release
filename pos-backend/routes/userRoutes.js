// File: backend/routes/userRoutes.js
const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');

router.get('/', userController.getUsers);
router.post('/', userController.createUser);
router.put('/:id', userController.updateUser);
router.post('/:id/reset-password', userController.resetUserPassword);
router.post('/change-own-password', userController.changeOwnPassword);
router.delete('/:id', userController.deleteUser);

module.exports = router;