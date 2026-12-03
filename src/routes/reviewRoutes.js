const express = require('express');
const router = express.Router();
const reviewController = require('../controllers/reviewController');
const { verifyToken } = require('../middlewares/authMiddleware');

router.get('/movie/:movieId', reviewController.getReviewsByMovie);
router.get('/eligibility/:movieId', verifyToken, reviewController.checkReviewEligibility);
router.post('/', verifyToken, reviewController.createOrUpdateReview);

// Routes cho Tính năng 2: Thảo luận & Trả lời lồng nhau trên từng bài đánh giá
router.get('/:reviewId/comments', reviewController.getCommentsByReview);
router.post('/:reviewId/comments', verifyToken, reviewController.createReviewComment);
router.delete('/comments/:commentId', verifyToken, reviewController.deleteReviewComment);

module.exports = router;