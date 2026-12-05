const express = require('express');
const router = express.Router();
const paymentController = require('../controllers/paymentController');
const authMiddleware = require('../middlewares/authMiddleware');

// Khách hàng gọi để lấy link thanh toán
router.post('/create-url', authMiddleware.verifyToken, paymentController.createPayment);

// Cổng thanh toán gọi về Server
router.post('/webhook', paymentController.webhookIPN);

module.exports = router;