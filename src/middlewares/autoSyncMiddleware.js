const pool = require('../config/db');

let lastSyncTimestamp = 0;
const SYNC_INTERVAL_MS = 30000; // Giãn cách 30s (đã có cron 60s hỗ trợ ở index.js)
let isSyncing = false;

const runSyncQueries = async () => {
    if (isSyncing) return;
    isSyncing = true;
    try {
        await pool.query(`
            UPDATE Movies 
            SET status = 'Đang chiếu' 
            WHERE status = 'Sắp chiếu' 
              AND release_date IS NOT NULL 
              AND release_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        `);

        await pool.query(`
            UPDATE Showtimes 
            SET status = 'Đang chiếu' 
            WHERE status = 'Sắp chiếu' 
              AND start_time <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp
              AND end_time > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp
        `);

        await pool.query(`
            UPDATE Showtimes 
            SET status = 'Đã chiếu' 
            WHERE status IN ('Sắp chiếu', 'Đang chiếu') 
              AND end_time <= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Ho_Chi_Minh')::timestamp
        `);
    } finally {
        isSyncing = false;
    }
};

const autoSyncStatus = async (req, res, next) => {
    const now = Date.now();
    if (now - lastSyncTimestamp < SYNC_INTERVAL_MS) {
        return next();
    }

    try {
        lastSyncTimestamp = now;
        await runSyncQueries();
    } catch (error) {
        console.error("Lỗi tự động đồng bộ trạng thái Phim/Suất Chiếu:", error.message);
    }
    next();
};

const syncNow = async () => {
    try {
        await runSyncQueries();
    } catch (err) {
        console.error("Lỗi syncNow:", err.message);
    }
};

module.exports = {
    autoSyncStatus,
    syncNow
};