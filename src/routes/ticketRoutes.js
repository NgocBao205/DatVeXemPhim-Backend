const express = require('express');
const router = express.Router();
const ticketController = require('../controllers/ticketController');
const authMiddleware = require('../middlewares/authMiddleware');

// 1. Giữ ghế
router.post('/lock-seat', authMiddleware.verifyToken, ticketController.lockSeat);

// 2. Nhả ghế
router.post('/unlock-seat', authMiddleware.verifyToken, ticketController.unlockSeat);

// 3. Xem danh sách vé đã mua của tôi
router.get('/my-tickets', authMiddleware.verifyToken, ticketController.getMyTickets);

// 4. Nhân viên bán vé tại quầy
router.post('/staff-sell', authMiddleware.verifyStaff, ticketController.staffSellTicket);

// 5. Nhân viên tra cứu vé theo mã booking_code
router.get('/lookup/:code', authMiddleware.verifyStaff, ticketController.lookupTicket);

// 6. Nhân viên xác nhận vé vào rạp
router.patch('/:id/verify', authMiddleware.verifyStaff, ticketController.verifyTicketEntry);

module.exports = router;
