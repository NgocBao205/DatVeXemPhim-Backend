const pool = require('../config/db');
const axios = require('axios');

const chatController = {
    askChatbot: async (req, res) => {
        try {
            // 1. Nhận thêm mảng history từ Frontend gửi lên
            const { question, history } = req.body;
            if (!question || !question.trim()) {
                return res.status(400).json({ message: "Vui lòng nhập câu hỏi!" });
            }

            // 2. Lấy danh sách phim đang chiếu & sắp chiếu từ PostgreSQL (kèm ID)
            const movieRes = await pool.query(
                `SELECT id, title, duration, age_rating, status, vote_average 
                 FROM Movies 
                 WHERE status IN ('Đang chiếu', 'Sắp chiếu')
                 ORDER BY id DESC`
            );

            // 3. Lấy lịch chiếu sắp tới kèm số ghế còn trống thực tế (kèm ID suất chiếu)
            const showtimeRes = await pool.query(
                `SELECT s.id, m.title as movie_title, r.name as room_name, r.capacity,
                        s.start_time, s.base_price,
                        (r.capacity - COUNT(t.id)) as available_seats
                 FROM Showtimes s
                 JOIN Movies m ON s.movie_id = m.id
                 JOIN Rooms r ON s.room_id = r.id
                 LEFT JOIN Tickets t ON s.id = t.showtime_id AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
                 WHERE s.start_time >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp
                   AND s.status != 'Hủy'
                 GROUP BY s.id, m.title, r.name, r.capacity, s.start_time, s.base_price
                 ORDER BY s.start_time ASC
                 LIMIT 15`
            );

            let dynamicContext = "=== DANH SÁCH PHIM ===\n";
            if (movieRes.rows.length === 0) {
                dynamicContext += "Hiện chưa có phim nào.\n";
            } else {
                movieRes.rows.forEach(m => {
                    dynamicContext += `- Phim "${m.title}" | Trạng thái: ${m.status} | Thời lượng: ${m.duration} phút | Giới hạn tuổi: ${m.age_rating || 'P'} | Điểm TMDB: ${m.vote_average || 'N/A'} | Link phim: /movie/${m.id}\n`;
                });
            }

            dynamicContext += "\n=== LỊCH CHIẾU SẮP TỚI ===\n";
            if (showtimeRes.rows.length === 0) {
                dynamicContext += "Hiện chưa có suất chiếu nào được mở bán.\n";
            } else {
                showtimeRes.rows.forEach(st => {
                    const timeStr = new Date(st.start_time).toLocaleString('vi-VN', {
                        hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric'
                    });
                    dynamicContext += `- Phim "${st.movie_title}" | Phòng: ${st.room_name} | Giờ chiếu: ${timeStr} | Giá gốc: ${Number(st.base_price).toLocaleString('vi-VN')}đ | Còn trống: ${st.available_seats}/${st.capacity} ghế | Link đặt vé: /booking/${st.id}\n`;
                });
            }

            // 4. Gọi sang Microservice AI Python (port 8000) kèm theo history
            const aiResponse = await axios.post('http://localhost:8000/api/ai/chat', {
                question: question,
                context_data: dynamicContext,
                history: Array.isArray(history) ? history : []
            });

            res.status(200).json({
                message: "Thành công",
                answer: aiResponse.data.answer
            });

        } catch (error) {
            console.error("Lỗi Chatbot:", error.message);
            res.status(500).json({
                message: "Chatbot AI (port 8000) hiện đang bận hoặc chưa được khởi động, vui lòng thử lại sau."
            });
        }
    }
};

module.exports = chatController;