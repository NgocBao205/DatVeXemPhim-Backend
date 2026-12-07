const pool = require('../config/db');

const favoriteController = {
    // 1. Lấy danh sách ID các phim người dùng đã thích
    getUserFavorites: async (req, res) => {
        try {
            const userId = req.user.id;
            const result = await pool.query(
                `SELECT 
                    f.movie_id,
                    f.added_at,
                    m.title,
                    m.poster_url,
                    m.duration,
                    m.age_rating,
                    m.vote_average,
                    m.status
                 FROM Favorite_Movies f
                 JOIN Movies m ON f.movie_id = m.id
                 WHERE f.user_id = $1
                 ORDER BY f.added_at DESC`,
                [userId]
            );
            res.status(200).json({
                success: true,
                data: result.rows
            });
        } catch (error) {
            console.error("Lỗi lấy danh sách phim yêu thích:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    },

    // 2. Thả tim hoặc Bỏ tim một bộ phim
    toggleFavorite: async (req, res) => {
        try {
            const userId = req.user.id;
            const movieId = parseInt(req.params.movieId, 10);

            if (isNaN(movieId)) {
                return res.status(400).json({ message: "ID phim không hợp lệ!" });
            }

            // Bước 1: Thử xóa trước. Nếu xóa được nghĩa là trước đó đã thích -> Bỏ thích
            const deleteRes = await pool.query(
                'DELETE FROM Favorite_Movies WHERE user_id = $1 AND movie_id = $2 RETURNING 1',
                [userId, movieId]
            );

            if (deleteRes.rowCount > 0) {
                return res.status(200).json({
                    is_favorite: false,
                    message: "Đã xóa phim khỏi danh sách yêu thích!"
                });
            }

            // Bước 2: Chưa thích -> Thêm vào yêu thích, bỏ qua nếu trùng khóa do request đồng thời
            await pool.query(
                `INSERT INTO Favorite_Movies (user_id, movie_id, created_at) 
                 VALUES ($1, $2, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp) 
                 ON CONFLICT (user_id, movie_id) DO NOTHING`,
                [userId, movieId]
            );

            return res.status(200).json({
                is_favorite: true,
                message: "Đã thêm phim vào danh sách yêu thích!"
            });
        } catch (error) {
            console.error("Lỗi toggle yêu thích phim:", error);
            res.status(500).json({ message: "Lỗi máy chủ nội bộ" });
        }
    }
};

module.exports = favoriteController;
