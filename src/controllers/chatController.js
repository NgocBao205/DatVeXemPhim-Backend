const pool = require('../config/db');
const axios = require('axios');
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000';

// 1. Cache dữ liệu phim & lịch chiếu trong RAM - 60 giây
let cinemaCache = {
    context: null,
    moviesMap: {},
    showtimesMap: {},
    expiredAt: 0
};

const MAX_QUESTION_LENGTH = Number(process.env.CHAT_MAX_QUESTION_LENGTH) || 500;
const CACHE_TTL_MS = Number(process.env.CHAT_CACHE_TTL_MS) || 60 * 1000;
const RATE_LIMIT_WINDOW_MS = Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS) || 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = Number(process.env.CHAT_RATE_LIMIT_MAX) || 5;

const rateLimitMap = new Map();

function isRateLimited(ip) {
    const now = Date.now();
    const timestamps = rateLimitMap.get(ip) || [];
    const recent = timestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);

    if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
        rateLimitMap.set(ip, recent);
        return true;
    }

    recent.push(now);
    rateLimitMap.set(ip, recent);

    if (rateLimitMap.size > 1000) {
        for (const [key, list] of rateLimitMap.entries()) {
            if (list.every(ts => now - ts >= RATE_LIMIT_WINDOW_MS)) {
                rateLimitMap.delete(key);
            }
        }
    }
    return false;
}

// 3. Phản hồi nhanh câu chào hỏi / cảm ơn đơn giản
function getQuickReply(question) {
    const normalized = question
        .toLowerCase()
        .replace(/[.,!?;:~]/g, '')
        .trim();

    const greetings = [
        'hi', 'hello', 'hey', 'alo', 'chao', 'chào',
        'xin chao', 'xin chào', 'chao ban', 'chào bạn',
        'chao shop', 'chào shop', 'chao rap', 'chào rạp'
    ];
    if (greetings.includes(normalized)) {
        return "Xin chào! Tôi là Trợ lý AI của rạp chiếu phim CINEVIE. Bạn cần hỗ trợ xem lịch chiếu, giá vé, combo bắp nước hay quy định đặt vé ạ?";
    }

    const thanks = ['cam on', 'cảm ơn', 'cam on ban', 'cảm ơn bạn', 'thanks', 'thank you', 'ok', 'oke'];
    if (thanks.includes(normalized)) {
        return "Rất vui được hỗ trợ bạn! Nếu cần tra cứu thêm suất chiếu hoặc thông tin ưu đãi tại CINEVIE, bạn cứ nhắn cho mình nhé.";
    }

    return null;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// 4. Lấy dữ liệu rạp: tạo chuỗi rút gọn cho AI + lưu Map đầy đủ để ghép thẻ HTML
async function getDynamicCinemaData() {
    const now = Date.now();
    if (cinemaCache.context && now < cinemaCache.expiredAt) {
        return cinemaCache;
    }

    const fallbackPoster = process.env.DEFAULT_POSTER_URL || 'https://via.placeholder.com/200x300?text=CINEVIE';

    const movieRes = await pool.query(
        `SELECT id, title, poster_url, duration, age_rating, status, vote_average 
         FROM Movies 
         WHERE status IN ('Đang chiếu', 'Sắp chiếu')
         ORDER BY id DESC`
    );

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
         LIMIT 12`
    );

    const moviesMap = {};
    let dynamicContext = "=== DANH SÁCH PHIM ===\n";

    if (movieRes.rows.length === 0) {
        dynamicContext += "Hiện chưa có phim nào.\n";
    } else {
        movieRes.rows.forEach(m => {
            const poster = m.poster_url || fallbackPoster;
            const tmdbScore = (m.vote_average !== null && Number(m.vote_average) > 0)
                ? Number(m.vote_average).toFixed(1)
                : 'Chưa có';

            moviesMap[String(m.id)] = {
                id: m.id,
                title: m.title,
                poster,
                tmdbScore
            };

            // Chỉ gửi thông tin phim, suất chiếu + ID sang AI
            dynamicContext += `- ID: ${m.id} | Tên: "${m.title}" | Trạng thái: ${m.status} | Thời lượng: ${m.duration}p | Tuổi: ${m.age_rating || 'P'} | Điểm: ${tmdbScore}\n`;
        });
    }

    const showtimesMap = {};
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

            showtimesMap[String(st.id)] = {
                id: st.id,
                movieTitle: st.movie_title,
                poster,
                showTime,
                showDate
            };

            // Chỉ gửi thông tin phim, suất chiếu + ID sang AI
            dynamicContext += `- ID: ${st.id} | Phim: "${st.movie_title}" | Phòng: ${st.room_name} | Giờ: ${showTime} | Ngày: ${showDate} | Giá: ${Number(st.base_price).toLocaleString('vi-VN')}đ | Trống: ${st.available_seats}/${st.capacity}\n`;
        });
    }

    cinemaCache = {
        context: dynamicContext,
        moviesMap,
        showtimesMap,
        expiredAt: now + CACHE_TTL_MS
    };

    return cinemaCache;
}

// 5. Lắp ghép các mã thành thẻ HTML hoàn chỉnh
function hydrateMediaCards(rawAnswer, moviesMap, showtimesMap) {
    if (!rawAnswer) return '';

    let hydrated = rawAnswer.replace(/\[\[\s*MOVIE\s*:\s*(\d+)\s*\]\]/gi, (_, id) => {
        const movie = moviesMap[String(id)];
        if (!movie) return '';

        const safeTitle = escapeHtml(movie.title);
        const safePoster = escapeHtml(movie.poster);
        const ratingText = movie.tmdbScore === 'Chưa có'
            ? '★ Chưa có đánh giá'
            : `★ ${movie.tmdbScore}/10`;

        return `<a href="/movie/${movie.id}" class="ai-media-card"><img src="${safePoster}" alt="${safeTitle}" /><div class="ai-media-info"><span class="ai-media-title">${safeTitle}</span><span class="ai-media-rating">${ratingText}</span></div></a>`;
    });

    hydrated = hydrated.replace(/\[\[\s*SHOWTIME\s*:\s*(\d+)\s*\]\]/gi, (_, id) => {
        const st = showtimesMap[String(id)];
        if (!st) return '';

        const safeTitle = escapeHtml(st.movieTitle);
        const safePoster = escapeHtml(st.poster);

        return `<a href="/booking/${st.id}" class="ai-media-card"><img src="${safePoster}" alt="${safeTitle}" /><div class="ai-media-info"><span class="ai-media-title">${safeTitle}</span><span class="ai-media-meta">Suất chiếu: ${st.showTime} | Ngày chiếu: ${st.showDate}</span></div></a>`;
    });

    // Dọn dẹp dấu gạch ngang hoặc dòng trống thừa quanh thẻ card vừa lắp ghép
    hydrated = hydrated.replace(/(?:^|\n)\s*[-*•]\s*(?=<a\b[^>]*class="ai-media-card")/gi, '\n');
    hydrated = hydrated.replace(/\s*\n+\s*(<a\b[^>]*class="ai-media-card"[^>]*>)/gi, '$1');
    hydrated = hydrated.replace(/(<\/a>)\s*\n+\s*/gi, '$1');

    return hydrated.trim();
}

const chatController = {
    askChatbot: async (req, res) => {
        try {
            const { question, history } = req.body;
            if (!question || !question.trim()) {
                return res.status(400).json({ message: "Vui lòng nhập câu hỏi!" });
            }

            const cleanQuestion = question.trim();

            // Kiểm tra đầu vào quá dài
            if (cleanQuestion.length > MAX_QUESTION_LENGTH) {
                return res.status(200).json({
                    message: "Thành công",
                    answer: `Xin lỗi bạn, câu hỏi của bạn hơi dài (vượt quá ${MAX_QUESTION_LENGTH} ký tự) nên mình chưa thể xử lý hết. Bạn vui lòng rút gọn nội dung hoặc chia thành từng câu hỏi ngắn để CINEVIE hỗ trợ chính xác nhất nhé!`
                });
            }

            // Kiểm tra giới hạn tần suất gửi tin nhắn
            const clientIp = req.headers['x-forwarded-for'] || req.ip || 'unknown';
            if (isRateLimited(clientIp)) {
                return res.status(429).json({
                    message: "Bạn đang gửi tin nhắn hơi nhanh, vui lòng đợi khoảng 30 giây rồi thử lại nhé!"
                });
            }

            // Phản hồi nhanh câu chào hỏi / cảm ơn
            const quickReply = getQuickReply(cleanQuestion);
            if (quickReply) {
                return res.status(200).json({
                    message: "Thành công",
                    answer: quickReply
                });
            }

            const { context, moviesMap, showtimesMap } = await getDynamicCinemaData();

            // Giới hạn 6 tin nhắn gần nhất và làm gọn thẻ card cũ
            const recentHistory = Array.isArray(history)
                ? history.slice(-6).map(item => ({
                    role: item.role,
                    content: String(item.content || '').replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, '[Đã hiển thị thẻ thông tin]')
                }))
                : [];

            const aiResponse = await axios.post(`${AI_SERVICE_URL}/api/ai/chat`, {
                question: cleanQuestion,
                context_data: context,
                history: recentHistory
            });

            const finalAnswer = hydrateMediaCards(aiResponse.data.answer, moviesMap, showtimesMap);

            res.status(200).json({
                message: "Thành công",
                answer: finalAnswer
            });

        } catch (error) {
            console.error("Lỗi Chatbot:", error.message);
            res.status(500).json({
                message: "Chatbot AI hiện đang bận hoặc chưa được khởi động, vui lòng thử lại sau."
            });
        }
    }
};

module.exports = chatController;