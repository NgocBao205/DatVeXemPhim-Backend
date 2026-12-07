const pool = require('../config/db');
const redis = require('../config/redis');
const crypto = require('crypto');

const SEAT_LOCK_TTL = Number(process.env.SEAT_LOCK_TTL_SECONDS) || 300;
const VIP_SURCHARGE = Number(process.env.VIP_SEAT_SURCHARGE) || 15000;
const COUPLE_MULTIPLIER = Number(process.env.COUPLE_SEAT_MULTIPLIER) || 2;
const COUPLE_SURCHARGE = Number(process.env.COUPLE_SEAT_SURCHARGE) || 15000;

const ticketController = {
    // 1. Giữ 1 hoặc nhiều ghế tạm thời
    lockSeat: async (req, res) => {
        try {
            const { seat_id, seat_ids, showtime_id } = req.body;
            const user_id = req.user.id;

            // Hỗ trợ cả 1 ghế hoặc mảng nhiều ghế
            const seatsToLock = Array.isArray(seat_ids) && seat_ids.length > 0 
                ? seat_ids 
                : (seat_id ? [seat_id] : []);

            if (seatsToLock.length === 0 || !showtime_id) {
                return res.status(400).json({ message: "Thiếu thông tin ghế hoặc showtime_id" });
            }

            // Kiểm tra các ghế đã bán trong CSDL chưa
            const checkSold = await pool.query(
                `SELECT seat_id FROM Tickets 
                 WHERE showtime_id = $1 AND seat_id = ANY($2) AND status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')`,
                [showtime_id, seatsToLock]
            );

            if (checkSold.rows.length > 0) {
                const soldSeats = checkSold.rows.map(r => r.seat_id).join(', ');
                return res.status(409).json({ message: `Ghế [${soldSeats}] đã có người mua từ trước!` });
            }

            // Kiểm tra Redis lock của từng ghế
            const lockedSeats = [];
            for (const sId of seatsToLock) {
                const lockKey = `lock:showtime_${showtime_id}:seat_${sId}`;
                const isLocked = await redis.set(lockKey, user_id, { nx: true, ex: SEAT_LOCK_TTL });
                if (isLocked) {
                    lockedSeats.push(sId);
                }
            }

            if (lockedSeats.length < seatsToLock.length) {
                // Nhả lại các ghế vừa khóa nếu không khóa được trọn bộ
                for (const sId of lockedSeats) {
                    await redis.del(`lock:showtime_${showtime_id}:seat_${sId}`);
                }
                return res.status(409).json({ 
                    message: "Một trong các ghế bạn chọn vừa có người khác giữ. Vui lòng chọn ghế khác!" 
                });
            }

            // Phát sóng thời gian thực cho tất cả client
            const io = req.app.get('socketio');
            if (io) {
                for (const sId of lockedSeats) {
                    io.emit('seat_locked', { showtime_id, seat_id: sId, status: 'locked' });
                    io.emit('seatLocked', sId);
                }
            }

            res.status(200).json({
                message: `Giữ ghế thành công! Bạn có ${Math.floor(SEAT_LOCK_TTL / 60)} phút để thanh toán.`,
                seat_ids: lockedSeats,
                expire_in: `${Math.floor(SEAT_LOCK_TTL / 60)} phút`
            });

        } catch (error) {
            console.error("Lỗi khi giữ ghế:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 2. Nhả ghế
    unlockSeat: async (req, res) => {
        try {
            const { seat_id, seat_ids, showtime_id } = req.body;
            const user_id = req.user.id;

            const seatsToUnlock = Array.isArray(seat_ids) && seat_ids.length > 0 
                ? seat_ids 
                : (seat_id ? [seat_id] : []);

            const io = req.app.get('socketio');

            for (const sId of seatsToUnlock) {
                const lockKey = `lock:showtime_${showtime_id}:seat_${sId}`;
                const currentOwner = await redis.get(lockKey);
                if (currentOwner && currentOwner.toString() === user_id.toString()) {
                    await redis.del(lockKey);
                    if (io) {
                        io.emit('seat_unlocked', { showtime_id, seat_id: sId });
                    }
                }
            }

            res.status(200).json({ message: "Nhả ghế thành công!" });
        } catch (error) {
            console.error("Lỗi nhả ghế:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 3. Xem lịch sử vé của người dùng đang đăng nhập
    getMyTickets: async (req, res) => {
        try {
            const user_id = req.user.id;
            const result = await pool.query(
                `SELECT t.id, t.booking_code, t.total_price, t.payment_method, t.status,
                        TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as created_at,
                        TO_CHAR(s.start_time, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as start_time,
                        TO_CHAR(s.end_time, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as end_time,
                        m.title as movie_title, m.poster_url, m.duration,
                        r.name as room_name,
                        st.row_letter, st.seat_number, st.type as seat_type
                 FROM Tickets t
                 JOIN Showtimes s ON t.showtime_id = s.id
                 JOIN Movies m ON s.movie_id = m.id
                 JOIN Rooms r ON s.room_id = r.id
                 LEFT JOIN Seats st ON t.seat_id = st.id
                 WHERE t.user_id = $1
                 ORDER BY t.id DESC`,
                [user_id]
            );

            res.status(200).json(result.rows);
        } catch (error) {
            console.error("Lỗi lấy vé của tôi:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 4. Bán vé tại quầy
    staffSellTicket: async (req, res) => {
        try {
            const { showtime_id, seat_id, seat_ids, payment_method = 'Tiền mặt tại quầy' } = req.body;
            const staff_id = req.user.id;

            const seatsList = Array.isArray(seat_ids) && seat_ids.length > 0
                ? seat_ids
                : (seat_id ? [seat_id] : []);

            if (!showtime_id || seatsList.length === 0) {
                return res.status(400).json({ message: "Thiếu thông tin suất chiếu hoặc ghế ngồi" });
            }

            const validPaymentMethod = (payment_method === 'VietQR') ? 'VietQR' : 'Tiền mặt tại quầy';

            // Lấy giá vé gốc và room_id từ suất chiếu
            const stRes = await pool.query('SELECT base_price, room_id FROM Showtimes WHERE id = $1', [showtime_id]);
            if (stRes.rows.length === 0) return res.status(404).json({ message: "Không tìm thấy suất chiếu" });

            const base_price = Number(stRes.rows[0].base_price);
            const room_id = stRes.rows[0].room_id;

            // Kiểm tra ghế đã bán chưa
            const checkSold = await pool.query(
                `SELECT seat_id FROM Tickets 
                 WHERE showtime_id = $1 AND seat_id = ANY($2) AND status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')`,
                [showtime_id, seatsList]
            );
            if (checkSold.rows.length > 0) {
                return res.status(409).json({ message: "Một số ghế đã có người mua trước đó!" });
            }

            // Lấy chi tiết loại ghế để tính phụ thu
            const seatsDetailRes = await pool.query(
                `SELECT id, row_letter, seat_number, type FROM Seats WHERE room_id = $1 AND id = ANY($2)`,
                [room_id, seatsList]
            );

            const randomCode = crypto.randomBytes(3).toString('hex').toUpperCase();
            const baseBookingCode = `POS${Date.now().toString().slice(-6)}${randomCode}`;

            const io = req.app.get('socketio');
            const createdTickets = [];
            let totalAmount = 0;

            for (const sId of seatsList) {
                const sObj = seatsDetailRes.rows.find(r => r.id === Number(sId));
                let seatPrice = base_price;
                if (sObj) {
                    if (sObj.type === 'VIP') seatPrice += VIP_SURCHARGE;
                    else if (sObj.type === 'Couple') seatPrice = seatPrice * COUPLE_MULTIPLIER + COUPLE_SURCHARGE;
                }
                totalAmount += seatPrice;

                const ticketBookingCode = seatsList.length > 1 ? `${baseBookingCode}-${sId}` : baseBookingCode;

                const ticketRes = await pool.query(
                    `INSERT INTO Tickets (booking_code, user_id, showtime_id, seat_id, total_price, payment_method, status, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, 'Đã xác nhận vào rạp', (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp) RETURNING *`,
                    [ticketBookingCode, staff_id, showtime_id, sId, seatPrice, validPaymentMethod]
                );
                createdTickets.push(ticketRes.rows[0]);

                // Xóa khóa Redis nếu có
                await redis.del(`lock:showtime_${showtime_id}:seat_${sId}`);

                // Bắn Socket.IO cập nhật tức thì màn hình khách hàng online
                if (io) {
                    io.emit('seat_sold', { showtime_id, seat_id: sId, status: 'sold' });
                }
            }

            res.status(201).json({
                message: "Xuất vé tại quầy thành công!",
                booking_code: baseBookingCode,
                total_amount: totalAmount,
                tickets: createdTickets
            });
        } catch (error) {
            console.error("Lỗi bán vé tại quầy:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 5. Tra cứu vé theo booking_code hoặc ID (hỗ trợ cả đơn 1 ghế lẫn nhiều ghế)
    lookupTicket: async (req, res) => {
        try {
            const { code } = req.params;
            const cleanCode = code.trim();

            const result = await pool.query(
                `SELECT t.id, t.booking_code, t.total_price, t.payment_method, t.status,
                        TO_CHAR(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as created_at,
                        u.full_name as customer_name, u.email as customer_email, u.phone as customer_phone,
                        TO_CHAR(s.start_time, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as start_time,
                        TO_CHAR(s.end_time, 'YYYY-MM-DD"T"HH24:MI:SS+07:00') as end_time,
                        m.title as movie_title, m.poster_url, m.duration,
                        r.name as room_name,
                        st.row_letter, st.seat_number, st.type as seat_type
                 FROM Tickets t
                 LEFT JOIN Users u ON t.user_id = u.id
                 JOIN Showtimes s ON t.showtime_id = s.id
                 JOIN Movies m ON s.movie_id = m.id
                 JOIN Rooms r ON s.room_id = r.id
                 LEFT JOIN Seats st ON t.seat_id = st.id
                 WHERE t.booking_code ILIKE $1 
                    OR t.booking_code ILIKE $2 
                    OR t.id::text = $3
                 ORDER BY t.id ASC`,
                [cleanCode, `${cleanCode}-%`, cleanCode.replace(/^CINE-/i, '')]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ message: `Không tìm thấy vé nào với mã "${cleanCode}"!` });
            }

            res.status(200).json({
                ticket: result.rows[0],
                tickets: result.rows
            });
        } catch (error) {
            console.error("Lỗi tra cứu vé:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 6. Xác nhận vé vào rạp (hỗ trợ cả vé lẻ lẫn toàn bộ ghế trong cùng mã đơn)
    verifyTicketEntry: async (req, res) => {
        try {
            const { id } = req.params;
            const cleanId = id.trim();

            const result = await pool.query(
                `UPDATE Tickets SET status = 'Đã xác nhận vào rạp' 
                 WHERE (id::text = $1 OR booking_code ILIKE $1 OR booking_code ILIKE $2) 
                   AND status = 'Đã thanh toán' 
                 RETURNING *`,
                [cleanId, `${cleanId}-%`]
            );

            if (result.rows.length === 0) {
                return res.status(400).json({ message: "Vé không hợp lệ, đã hủy hoặc đã xác nhận vào rạp từ trước!" });
            }

            res.status(200).json({
                message: `Xác nhận ${result.rows.length} vé vào rạp thành công!`,
                ticket: result.rows[0],
                tickets: result.rows
            });
        } catch (error) {
            console.error("Lỗi xác nhận vé:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    }
};

module.exports = ticketController;