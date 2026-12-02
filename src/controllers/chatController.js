const pool = require('../config/db');
const axios = require('axios');

const chatController = {
    askChatbot: async (req, res) => {
        try {
            const { question, history } = req.body;
            if (!question || !question.trim()) {
                return res.status(400).json({ message: "Vui lòng nhập câu hỏi!" });
            }

            const fallbackPoster = 'https://via.placeholder.com/200x300?text=CINEVIE';

            // 1. Lấy danh sách phim đang chiếu & sắp chiếu (kèm ID và poster_url)
            const movieRes = await pool.query(
                `SELECT id, title, poster_url, duration, age_rating, status, vote_average 
                 FROM Movies 
                 WHERE status IN ('Đang chiếu', 'Sắp chiếu')
                 ORDER BY id DESC`
            );

            // 2. Lấy lịch chiếu sắp tới kèm poster phim và số ghế trống thực tế
            const showtimeRes = await pool.query(
                `SELECT s.id, m.title as movie_title, m.poster_url, r.name as room_name, r.capacity,
                        s.start_time, s.base_price,
                        (r.capacity - COUNT(t.id)) as available_seats
                 FROM Showtimes s
                 JOIN Movies m ON s.movie_id = m.id
                 JOIN Rooms r ON s.room_id = r.id
                 LEFT JOIN Tickets t ON s.id = t.showtime_id AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
                 WHERE s.start_time >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp
                   AND s.status != 'Hủy'
                 GROUP BY s.id, m.title, m.poster_url, r.name, r.capacity, s.start_time, s.base_price
                 ORDER BY s.start_time ASC
                 LIMIT 15`
            );

            let dynamicContext = "=== DANH SÁCH PHIM ===\n";
            if (movieRes.rows.length === 0) {
                dynamicContext += "Hiện chưa có phim nào.\n";
            } else {
                movieRes.rows.forEach(m => {
                    const poster = m.poster_url || fallbackPoster;
                    const tmdbScore = (m.vote_average !== null && Number(m.vote_average) > 0)
                        ? Number(m.vote_average).toFixed(1)
                        : 'Chưa có';
                    dynamicContext += `- Tên phim: "${m.title}" | Poster: ${poster} | Trạng thái: ${m.status} | Thời lượng: ${m.duration} phút | Giới hạn tuổi: ${m.age_rating || 'P'} | Điểm TMDB: ${tmdbScore} | Link phim: /movie/${m.id}\n`;
                });
            }

            dynamicContext += "\n=== LỊCH CHIẾU SẮP TỚI ===\n";
            if (showtimeRes.rows.length === 0) {
                dynamicContext += "Hiện chưa có suất chiếu nào được mở bán.\n";
            } else {
                showtimeRes.rows.forEach(st => {
                    const startObj = new Date(st.start_time);
                    const showTime = startObj.toLocaleTimeString('vi-VN', {
                        hour: '2-digit', minute: '2-digit'
                    });
                    const showDate = startObj.toLocaleDateString('vi-VN', {
                        day: '2-digit', month: '2-digit', year: 'numeric'
                    });
                    const poster = st.poster_url || fallbackPoster;

                    dynamicContext += `- Tên phim: "${st.movie_title}" | Poster: ${poster} | Phòng: ${st.room_name} | Suất chiếu: ${showTime} | Ngày chiếu: ${showDate} | Giá gốc: ${Number(st.base_price).toLocaleString('vi-VN')}đ | Còn trống: ${st.available_seats}/${st.capacity} ghế | Link đặt vé: /booking/${st.id}\n`;
                });
            }

            // 3. Gọi sang Microservice AI Python (port 8000)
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