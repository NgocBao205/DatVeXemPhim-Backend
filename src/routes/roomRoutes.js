const express = require('express');
const router = express.Router();
const roomController = require('../controllers/roomController');
const authMiddleware = require('../middlewares/authMiddleware');

// 1. Lấy tất cả phòng chiếu
router.get('/', roomController.getAllRooms);

// 2. Lấy chi tiết phòng chiếu & danh sách ghế
router.get('/:id', roomController.getRoomById);

// 3. Tạo phòng chiếu mới
router.post('/', authMiddleware.verifyAdmin, roomController.createRoom);

// 4. Cập nhật thông tin phòng
router.put('/:id', authMiddleware.verifyAdmin, roomController.updateRoom);

// 5. Cập nhật cấu hình loại ghế
router.put('/:id/seats', authMiddleware.verifyAdmin, roomController.updateSeatTypes);

// 6. Xóa phòng chiếu
router.delete('/:id', authMiddleware.verifyAdmin, roomController.deleteRoom);

module.exports = router;
