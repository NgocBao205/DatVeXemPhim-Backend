const pool = require('../config/db');
const redis = require('../config/redis');
const crypto = require('crypto');

const getWebhookSecret = () => {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET || process.env.JWT_SECRET;
    if (!secret) {
        throw new Error('Thiếu biến môi trường PAYMENT_WEBHOOK_SECRET');
    }
    return secret;
};

const VIP_SURCHARGE = Number(process.env.VIP_SEAT_SURCHARGE) || 15000;
const COUPLE_MULTIPLIER = Number(process.env.COUPLE_SEAT_MULTIPLIER) || 2;
const COUPLE_SURCHARGE = Number(process.env.COUPLE_SEAT_SURCHARGE) || 15000;

const paymentController = {
    // 1. API Khởi tạo thanh toán VietQR
    createPayment: async (req, res) => {
        try {
            const { showtime_id, seat_id, seat_ids, payment_method, use_points } = req.body;
            const user_id = req.user.id;

            const seatsList = Array.isArray(seat_ids) && seat_ids.length > 0 
                ? seat_ids 
                : (seat_id ? [seat_id] : []);

            if (seatsList.length === 0 || !showtime_id) {
                return res.status(400).json({ message: "Thiếu thông tin ghế hoặc showtime_id" });
            }

            // KIỂM TRA ZERO TRUST: Lấy base_price và thông tin ghế thực tế từ DB
            const showtimeRes = await pool.query(
                `SELECT s.base_price, s.room_id, m.title as movie_title, r.name as room_name 
                 FROM Showtimes s 
                 JOIN Movies m ON s.movie_id = m.id
                 JOIN Rooms r ON s.room_id = r.id
                 WHERE s.id = $1`, 
                [showtime_id]
            );
            if (showtimeRes.rows.length === 0) return res.status(404).json({ message: "Không tìm thấy suất chiếu" });
            
            const base_price = Number(showtimeRes.rows[0].base_price);

            // Truy vấn loại ghế thực tế của các ghế được chọn để tính phụ thu
            const seatsDetailRes = await pool.query(
                `SELECT id, row_letter, seat_number, type FROM Seats WHERE room_id = $1 AND id = ANY($2)`,
                [showtimeRes.rows[0].room_id, seatsList]
            );

            let total_amount = 0;
            const seatNames = [];

            seatsList.forEach(sId => {
                const sObj = seatsDetailRes.rows.find(r => r.id === Number(sId));
                let seatPrice = base_price;
                if (sObj) {
                    seatNames.push(`${sObj.row_letter}${sObj.seat_number}`);
                    if (sObj.type === 'VIP') seatPrice += VIP_SURCHARGE;
                    else if (sObj.type === 'Couple') seatPrice = seatPrice * COUPLE_MULTIPLIER + COUPLE_SURCHARGE;
                } else {
                    seatNames.push(`Ghế #${sId}`);
                }
                total_amount += seatPrice;
            });

            // Tính giảm giá bằng điểm tích lũy 1 điểm = 1đ, giảm tối đa 30% giá vé
            let points_used = 0;
            let final_amount = total_amount;

            if (use_points) {
                const userRes = await pool.query('SELECT COALESCE(loyalty_points, 0) as loyalty_points FROM Users WHERE id = $1', [user_id]);
                const currentPoints = parseInt(userRes.rows[0]?.loyalty_points || 0, 10);
                const maxDiscount = Math.floor(total_amount * 0.3);
                points_used = Math.min(currentPoints, maxDiscount);
                final_amount = Math.max(0, total_amount - points_used);
            }

            // Sinh mã booking code bảo mật cao chuẩn hệ thống rạp: CNV + Timestamp + 6 ký tự ngẫu nhiên
            const randomCode = crypto.randomBytes(3).toString('hex').toUpperCase();
            const bookingCode = `CNV${Date.now().toString().slice(-6)}${randomCode}`;

            // Thông tin tài khoản ngân hàng đọc từ biến môi trường .env
            const BANK_ID = process.env.VIETQR_BANK_ID || 'VCB';
            const BANK_NAME = process.env.VIETQR_BANK_NAME || 'Vietcombank';
            const ACCOUNT_NO = process.env.VIETQR_ACCOUNT_NO || '';
            const ACCOUNT_NAME = process.env.VIETQR_ACCOUNT_NAME || 'RAP CHIEU PHIM CINEVIE';

            // Tạo link ảnh VietQR động chuẩn Napas 247 theo số tiền thực trả
            const qrUrl = `https://img.vietqr.io/image/${BANK_ID}-${ACCOUNT_NO}-compact2.png?amount=${final_amount}&addInfo=${bookingCode}&accountName=${encodeURIComponent(ACCOUNT_NAME)}`;

            // Ký số bảo mật HMAC SHA-256
            const secretKey = getWebhookSecret();
            const rawData = `showtime_id=${showtime_id}&seat_ids=${seatsList.join(',')}&amount=${final_amount}&points_used=${points_used}&bookingCode=${bookingCode}`;
            const signature = crypto.createHmac('sha256', secretKey).update(rawData).digest('hex');

            res.status(200).json({
                message: "Tạo thông tin thanh toán VietQR thành công!",
                booking_code: bookingCode,
                qr_url: qrUrl,
                original_amount: total_amount,
                points_used: points_used,
                final_amount: final_amount,
                bank_info: {
                    bank: BANK_NAME,
                    account_no: ACCOUNT_NO,
                    account_name: ACCOUNT_NAME,
                    amount: final_amount,
                    content: bookingCode
                },
                movie_title: showtimeRes.rows[0].movie_title,
                room_name: showtimeRes.rows[0].room_name,
                seats: seatNames,
                mock_webhook_data: {
                    user_id,
                    showtime_id,
                    seat_ids: seatsList,
                    amount: final_amount,
                    points_used: points_used,
                    booking_code: bookingCode,
                    payment_method: payment_method || 'VietQR',
                    signature: signature
                }
            });
        } catch (error) {
            console.error("Lỗi tạo thanh toán:", error);
            res.status(500).json({ message: "Lỗi tạo thanh toán" });
        }
    },

    // 2. API Webhook / Xác nhận thanh toán
    webhookIPN: async (req, res) => {
        try {
            const { user_id, showtime_id, seat_id, seat_ids, amount, points_used = 0, booking_code, payment_method, signature } = req.body;

            const seatsList = Array.isArray(seat_ids) && seat_ids.length > 0 
                ? seat_ids 
                : (seat_id ? [seat_id] : []);

            // BƯỚC 1: BẢO MẬT - ĐỐI CHIẾU CHỮ KÝ
            const secretKey = getWebhookSecret();
            const rawData = `showtime_id=${showtime_id}&seat_ids=${seatsList.join(',')}&amount=${amount}&points_used=${points_used}&bookingCode=${booking_code}`;
            const serverSignature = crypto.createHmac('sha256', secretKey).update(rawData).digest('hex');

            if (serverSignature !== signature) {
                return res.status(400).json({ message: "Cảnh báo bảo mật: Chữ ký không hợp lệ! Phát hiện gian lận." });
            }

            // BƯỚC 2: CHỐNG GỌI TRÙNG WEBHOOK (IDEMPOTENCY)
            const existingTickets = await pool.query(
                `SELECT id FROM Tickets WHERE booking_code = $1 OR booking_code LIKE $2 LIMIT 1`,
                [booking_code, `${booking_code}-%`]
            );
            if (existingTickets.rows.length > 0) {
                return res.status(200).json({
                    message: "Giao dịch này đã được xác nhận trước đó!",
                    booking_code: booking_code
                });
            }

            // BƯỚC 3: LƯU VÉ VÀO POSTGRESQL
            const io = req.app.get('socketio');
            const createdTicketIds = [];
            const pricePerSeat = Math.round(Number(amount) / seatsList.length);

            const validPaymentMethod = (payment_method === 'Tiền mặt tại quầy') ? 'Tiền mặt tại quầy' : 'VietQR';

            for (const sId of seatsList) {
                const ticketBookingCode = seatsList.length > 1 ? `${booking_code}-${sId}` : booking_code;

                const insertTicket = await pool.query(
                    `INSERT INTO Tickets (booking_code, user_id, showtime_id, seat_id, total_price, payment_method, status, created_at) 
                     VALUES ($1, $2, $3, $4, $5, $6, 'Đã thanh toán', (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp) RETURNING id`,
                    [ticketBookingCode, user_id, showtime_id, sId, pricePerSeat, validPaymentMethod]
                );
                createdTicketIds.push(insertTicket.rows[0].id);

                // GIẢI PHÓNG KHÓA REDIS
                await redis.del(`lock:showtime_${showtime_id}:seat_${sId}`);

                // BẮN SOCKET.IO BÁO GHẾ ĐÃ BÁN
                if (io) {
                    io.emit('seat_sold', {
                        showtime_id: showtime_id,
                        seat_id: sId,
                        status: 'sold'
                    });
                }
            }

            // BƯỚC 4: XỬ LÝ ĐIỂM THƯỞNG
            const pointsDeducted = Math.max(0, parseInt(points_used, 10) || 0);
            const pointsEarned = validPaymentMethod === 'VietQR' ? Math.floor(Number(amount) / 100) : 0;

            let newLoyaltyPoints = null;
            if (user_id) {
                const updatePtsRes = await pool.query(
                    `UPDATE Users 
                     SET loyalty_points = GREATEST(0, COALESCE(loyalty_points, 0) - $1) + $2 
                     WHERE id = $3 
                     RETURNING loyalty_points`,
                    [pointsDeducted, pointsEarned, user_id]
                );
                if (updatePtsRes.rows.length > 0) {
                    newLoyaltyPoints = updatePtsRes.rows[0].loyalty_points;
                }
            }

            res.status(200).json({ 
                message: "Xác nhận giao dịch thành công! Vé đã được xuất.",
                booking_code: booking_code,
                ticket_ids: createdTicketIds,
                points_used: pointsDeducted,
                points_earned: pointsEarned,
                new_loyalty_points: newLoyaltyPoints
            });

        } catch (error) {
            console.error("Lỗi Webhook IPN:", error);
            res.status(500).json({ message: "Lỗi xử lý Webhook" });
        }
    }
};

module.exports = paymentController;