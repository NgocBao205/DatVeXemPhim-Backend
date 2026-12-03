const pool = require('../config/db');
const axios = require('axios');

// Bộ lọc dự phòng phía Node.js phòng trường hợp AI Service (port 8000) bị timeout/quá tải
const EXPLICIT_TOXIC_WORDS = [
    'địt', 'đụ', 'lồn', 'cặc', 'buồi', 'đéo', 'vãi lồn', 'ngu vl',
    'chết mẹ', 'con đĩ', 'đm', 'đcm', 'vcl', 'vkl', 'clm', 'óc chó', 'súc vật'
];

const hasLocalToxicKeyword = (text) => {
    const normalized = text.toLowerCase().trim();
    return EXPLICIT_TOXIC_WORDS.some((kw) => {
        // Dùng ranh giới từ để tránh chặn nhầm từ hợp lệ (vd: "đm" không khớp nhầm từ khác)
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(^|\\s|[.,!?;:'"()\\[\\]])${escaped}($|\\s|[.,!?;:'"()\\[\\]])`, 'i');
        return regex.test(normalized);
    });
};

// Kiểm duyệt cả Toxic lẫn Spoiler qua AI service
const moderateContentAI = async (content) => {
    const localToxic = hasLocalToxicKeyword(content);
    try {
        const aiUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        const res = await axios.post(
            `${aiUrl}/api/ai/check-spoiler`,
            { content },
            { timeout: 5000 }
        );
        return {
            is_toxic: Boolean(res.data?.is_toxic) || localToxic,
            is_spoiler: Boolean(res.data?.is_spoiler)
        };
    } catch (err) {
        console.warn('AI moderation fallback:', err.message);
        return {
            is_toxic: localToxic,
            is_spoiler: false
        };
    }
};

// 3. Tạo mới hoặc Chỉnh sửa đánh giá (Upsert)
exports.createOrUpdateReview = async (req, res) => {
    try {
        const userId = req.user.id;
        const { movie_id, rating, content } = req.body;

        if (!movie_id || !rating || !content || !content.trim()) {
            return res.status(400).json({ message: 'Vui lòng nhập đầy đủ số sao và nội dung đánh giá!' });
        }

        const numericRating = Number(rating);
        if (numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ message: 'Số sao đánh giá phải từ 1 đến 5!' });
        }

        // Bước 1: Kiểm tra điều kiện ĐÃ MUA VÉ
        const ticketCheck = await pool.query(
            `SELECT t.id
             FROM public.tickets t
             JOIN public.showtimes s ON t.showtime_id = s.id
             WHERE t.user_id = $1
               AND s.movie_id = $2
               AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
             LIMIT 1`,
            [userId, movie_id]
        );

        if (ticketCheck.rows.length === 0) {
            return res.status(403).json({
                message: 'Bạn cần mua vé xem phim này trước khi gửi đánh giá!'
            });
        }

        // Bước 2: Gọi AI kiểm duyệt Toxic & Spoiler
        const { is_toxic: isToxic, is_spoiler: isSpoiler } = await moderateContentAI(content.trim());

        if (isToxic) {
            return res.status(400).json({
                code: 'TOXIC_CONTENT',
                message: 'Nội dung đánh giá chứa ngôn từ thô tục, xúc phạm hoặc vi phạm tiêu chuẩn cộng đồng nên đã bị chặn!'
            });
        }

        // Bước 3: Kiểm tra xem đã tồn tại đánh giá chưa để phân biệt message trả về
        const existing = await pool.query(
            `SELECT id FROM public.reviews WHERE user_id = $1 AND movie_id = $2`,
            [userId, movie_id]
        );
        const isUpdate = existing.rows.length > 0;

        // Bước 4: Thực hiện INSERT hoặc UPDATE (Upsert)
        const upsertRes = await pool.query(
            `INSERT INTO public.reviews (user_id, movie_id, rating, content, is_spoiler, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             ON CONFLICT (user_id, movie_id)
             DO UPDATE SET
                rating = EXCLUDED.rating,
                content = EXCLUDED.content,
                is_spoiler = EXCLUDED.is_spoiler,
                updated_at = CURRENT_TIMESTAMP
             RETURNING *`,
            [userId, movie_id, numericRating, content.trim(), isSpoiler]
        );

        res.status(isUpdate ? 200 : 201).json({
            message: isUpdate
                ? 'Đã cập nhật đánh giá của bạn thành công!'
                : 'Cảm ơn bạn đã gửi đánh giá cho bộ phim!',
            review: upsertRes.rows[0]
        });
    } catch (err) {
        console.error('Lỗi lưu đánh giá:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi gửi đánh giá' });
    }
};

// 5. Thêm bình luận hoặc trả lời lồng nhau
exports.createReviewComment = async (req, res) => {
    try {
        const userId = req.user.id;
        const { reviewId } = req.params;
        const { content, parent_id } = req.body;

        if (!content || !content.trim()) {
            return res.status(400).json({ message: 'Nội dung bình luận không được để trống!' });
        }

        const reviewExists = await pool.query(`SELECT id FROM public.reviews WHERE id = $1`, [reviewId]);
        if (reviewExists.rows.length === 0) {
            return res.status(404).json({ message: 'Bài đánh giá không tồn tại!' });
        }

        let validParentId = null;
        if (parent_id) {
            const parentCheck = await pool.query(
                `SELECT id FROM public.review_comments WHERE id = $1 AND review_id = $2`,
                [parent_id, reviewId]
            );
            if (parentCheck.rows.length === 0) {
                return res.status(400).json({ message: 'Bình luận gốc cần trả lời không hợp lệ!' });
            }
            validParentId = parent_id;
        }

        // Kiểm duyệt Toxic & Spoiler bằng AI
        const { is_toxic: isToxic, is_spoiler: isSpoiler } = await moderateContentAI(content.trim());

        if (isToxic) {
            return res.status(400).json({
                code: 'TOXIC_CONTENT',
                message: 'Bình luận chứa ngôn từ không phù hợp hoặc vi phạm tiêu chuẩn cộng đồng nên đã bị chặn!'
            });
        }

        const insertRes = await pool.query(
            `INSERT INTO public.review_comments (review_id, user_id, parent_id, content, is_spoiler, created_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
             RETURNING *`,
            [reviewId, userId, validParentId, content.trim(), isSpoiler]
        );

        res.status(201).json({
            message: 'Đã đăng bình luận!',
            comment: insertRes.rows[0]
        });
    } catch (err) {
        console.error('Lỗi gửi bình luận:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi gửi bình luận' });
    }
};

// 1. Lấy danh sách đánh giá của 1 phim
exports.getReviewsByMovie = async (req, res) => {
    try {
        const { movieId } = req.params;
        const result = await pool.query(
            `SELECT r.id, r.user_id, r.movie_id, r.rating, r.content, r.is_spoiler, r.created_at, r.updated_at,
                    u.full_name AS user_name, u.avatar_url,
                    (SELECT COUNT(*)::int FROM public.review_comments rc WHERE rc.review_id = r.id) AS comment_count
             FROM public.reviews r
             JOIN public.users u ON r.user_id = u.id
             WHERE r.movie_id = $1
             ORDER BY COALESCE(r.updated_at, r.created_at) DESC`,
            [movieId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('Lỗi lấy reviews:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi tải đánh giá' });
    }
};

// 2. Kiểm tra điều kiện đánh giá của user hiện tại với phim
exports.checkReviewEligibility = async (req, res) => {
    try {
        const userId = req.user.id;
        const { movieId } = req.params;

        // Kiểm tra user đã mua vé cho phim này chưa (Đã thanh toán hoặc Đã xác nhận vào rạp)
        const ticketCheck = await pool.query(
            `SELECT t.id
             FROM public.tickets t
             JOIN public.showtimes s ON t.showtime_id = s.id
             WHERE t.user_id = $1
               AND s.movie_id = $2
               AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
             LIMIT 1`,
            [userId, movieId]
        );

        const hasPurchased = ticketCheck.rows.length > 0;

        // Lấy đánh giá cũ của user (nếu đã từng đánh giá)
        const reviewCheck = await pool.query(
            `SELECT id, rating, content, is_spoiler, created_at, updated_at
             FROM public.reviews
             WHERE user_id = $1 AND movie_id = $2`,
            [userId, movieId]
        );

        res.json({
            can_review: hasPurchased,
            existing_review: reviewCheck.rows[0] || null
        });
    } catch (err) {
        console.error('Lỗi kiểm tra quyền đánh giá:', err);
        res.status(500).json({ message: 'Lỗi kiểm tra điều kiện đánh giá' });
    }
};

// 3. Tạo mới hoặc Chỉnh sửa đánh giá (Upsert)
exports.createOrUpdateReview = async (req, res) => {
    try {
        const userId = req.user.id;
        const { movie_id, rating, content } = req.body;

        if (!movie_id || !rating || !content || !content.trim()) {
            return res.status(400).json({ message: 'Vui lòng nhập đầy đủ số sao và nội dung đánh giá!' });
        }

        const numericRating = Number(rating);
        if (numericRating < 1 || numericRating > 5) {
            return res.status(400).json({ message: 'Số sao đánh giá phải từ 1 đến 5!' });
        }

        // Bước 1: Kiểm tra điều kiện ĐÃ MUA VÉ
        const ticketCheck = await pool.query(
            `SELECT t.id
             FROM public.tickets t
             JOIN public.showtimes s ON t.showtime_id = s.id
             WHERE t.user_id = $1
               AND s.movie_id = $2
               AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
             LIMIT 1`,
            [userId, movie_id]
        );

        if (ticketCheck.rows.length === 0) {
            return res.status(403).json({
                message: 'Bạn cần mua vé xem phim này trước khi gửi đánh giá!'
            });
        }

        // Bước 2: Gọi AI kiểm tra Spoiler
        const { is_toxic: isToxic, is_spoiler: isSpoiler } = await moderateContentAI(content.trim());

        if (isToxic) {
            return res.status(400).json({
                code: 'TOXIC_CONTENT',
                message: 'Bình luận chứa ngôn từ không phù hợp hoặc vi phạm tiêu chuẩn cộng đồng nên đã bị chặn!'
            });
        }

        // Bước 3: Kiểm tra xem đã tồn tại đánh giá chưa để phân biệt message trả về
        const existing = await pool.query(
            `SELECT id FROM public.reviews WHERE user_id = $1 AND movie_id = $2`,
            [userId, movie_id]
        );
        const isUpdate = existing.rows.length > 0;

        // Bước 4: Thực hiện INSERT hoặc UPDATE (Upsert)
        const upsertRes = await pool.query(
            `INSERT INTO public.reviews (user_id, movie_id, rating, content, is_spoiler, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
             ON CONFLICT (user_id, movie_id)
             DO UPDATE SET
                rating = EXCLUDED.rating,
                content = EXCLUDED.content,
                is_spoiler = EXCLUDED.is_spoiler,
                updated_at = CURRENT_TIMESTAMP
             RETURNING *`,
            [userId, movie_id, numericRating, content.trim(), isSpoiler]
        );

        res.status(isUpdate ? 200 : 201).json({
            message: isUpdate
                ? 'Đã cập nhật đánh giá của bạn thành công!'
                : 'Cảm ơn bạn đã gửi đánh giá cho bộ phim!',
            review: upsertRes.rows[0]
        });
    } catch (err) {
        console.error('Lỗi lưu đánh giá:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi gửi đánh giá' });
    }
};

// 4. Lấy toàn bộ cây bình luận & trả lời lồng nhau của 1 bài đánh giá
exports.getCommentsByReview = async (req, res) => {
    try {
        const { reviewId } = req.params;
        const result = await pool.query(
            `SELECT rc.id, rc.review_id, rc.user_id, rc.parent_id, rc.content, rc.is_spoiler, rc.created_at,
                    u.full_name AS user_name, u.avatar_url, u.role AS user_role,
                    EXISTS (
                        SELECT 1 FROM public.tickets t
                        JOIN public.showtimes s ON t.showtime_id = s.id
                        JOIN public.reviews r ON r.movie_id = s.movie_id
                        WHERE r.id = rc.review_id
                          AND t.user_id = rc.user_id
                          AND t.status IN ('Đã thanh toán', 'Đã xác nhận vào rạp')
                    ) AS has_purchased
             FROM public.review_comments rc
             JOIN public.users u ON rc.user_id = u.id
             WHERE rc.review_id = $1
             ORDER BY rc.created_at ASC`,
            [reviewId]
        );

        // Chuyển danh sách phẳng thành cấu trúc cây lồng nhau (nested tree)
        const rows = result.rows;
        const map = {};
        const roots = [];

        rows.forEach(item => {
            map[item.id] = { ...item, replies: [] };
        });

        rows.forEach(item => {
            if (item.parent_id && map[item.parent_id]) {
                map[item.parent_id].replies.push(map[item.id]);
            } else {
                roots.push(map[item.id]);
            }
        });

        res.json(roots);
    } catch (err) {
        console.error('Lỗi tải bình luận thảo luận:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi tải bình luận' });
    }
};

// 5. Thêm bình luận hoặc trả lời lồng nhau (Không giới hạn số lượng)
exports.createReviewComment = async (req, res) => {
    try {
        const userId = req.user.id;
        const { reviewId } = req.params;
        const { content, parent_id } = req.body;

        if (!content || !content.trim()) {
            return res.status(400).json({ message: 'Nội dung bình luận không được để trống!' });
        }

        // Kiểm tra bài đánh giá gốc có tồn tại không
        const reviewExists = await pool.query(`SELECT id FROM public.reviews WHERE id = $1`, [reviewId]);
        if (reviewExists.rows.length === 0) {
            return res.status(404).json({ message: 'Bài đánh giá không tồn tại!' });
        }

        // Nếu là trả lời lồng nhau, kiểm tra parent_id có thuộc cùng review_id không
        let validParentId = null;
        if (parent_id) {
            const parentCheck = await pool.query(
                `SELECT id FROM public.review_comments WHERE id = $1 AND review_id = $2`,
                [parent_id, reviewId]
            );
            if (parentCheck.rows.length === 0) {
                return res.status(400).json({ message: 'Bình luận gốc cần trả lời không hợp lệ!' });
            }
            validParentId = parent_id;
        }

        // Kiểm duyệt Toxic & Spoiler bằng AI
        const { is_toxic: isToxic, is_spoiler: isSpoiler } = await moderateContentAI(content.trim());

        if (isToxic) {
            return res.status(400).json({
                code: 'TOXIC_CONTENT',
                message: 'Bình luận chứa ngôn từ không phù hợp hoặc vi phạm tiêu chuẩn cộng đồng nên đã bị chặn!'
            });
        }

        const insertRes = await pool.query(
            `INSERT INTO public.review_comments (review_id, user_id, parent_id, content, is_spoiler, created_at)
             VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
             RETURNING *`,
            [reviewId, userId, validParentId, content.trim(), isSpoiler]
        );

        res.status(201).json({
            message: 'Đã đăng bình luận!',
            comment: insertRes.rows[0]
        });
    } catch (err) {
        console.error('Lỗi gửi bình luận:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi gửi bình luận' });
    }
};

// 6. Xóa bình luận (Chỉ chủ sở hữu bình luận hoặc Admin)
exports.deleteReviewComment = async (req, res) => {
    try {
        const userId = req.user.id;
        const userRole = req.user.role;
        const { commentId } = req.params;

        const check = await pool.query(`SELECT user_id FROM public.review_comments WHERE id = $1`, [commentId]);
        if (check.rows.length === 0) {
            return res.status(404).json({ message: 'Không tìm thấy bình luận!' });
        }

        if (check.rows[0].user_id !== userId && userRole !== 'Admin') {
            return res.status(403).json({ message: 'Bạn không có quyền xóa bình luận này!' });
        }

        await pool.query(`DELETE FROM public.review_comments WHERE id = $1`, [commentId]);
        res.json({ message: 'Đã xóa bình luận!' });
    } catch (err) {
        console.error('Lỗi xóa bình luận:', err);
        res.status(500).json({ message: 'Lỗi máy chủ khi xóa bình luận' });
    }
};