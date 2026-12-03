const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false
    },
    max: 10, // Giới hạn 10 kết nối đồng thời để tránh quá tải Supabase Free Tier
    idleTimeoutMillis: 30000, // Giữ kết nối ấm trong 30s thay vì đóng sau 2s
    connectionTimeoutMillis: 20000, // Tăng timeout lên 20s để đủ thời gian bắt tay SSL
    keepAlive: true, // Giữ TCP socket không bị firewall/ISP ngắt ngầm
    keepAliveInitialDelayMillis: 10000
});

pool.on('error', (err) => {
    if (
        err.code === 'ECONNRESET' ||
        err.message.includes('ECONNRESET') ||
        err.message.includes('Connection terminated')
    ) {
        return;
    }
    console.error('Lỗi kết nối PostgreSQL Pool:', err.message);
});

// Tự động retry 1 lần khi gặp lỗi rớt kết nối hoặc timeout từ Supabase Pooler
const originalQuery = pool.query.bind(pool);
const queryWithRetry = async (text, params) => {
    try {
        return await originalQuery(text, params);
    } catch (err) {
        const isTransientError =
            err.code === 'ECONNRESET' ||
            err.code === 'ETIMEDOUT' ||
            err.message?.includes('ECONNRESET') ||
            err.message?.includes('Connection terminated');

        if (isTransientError) {
            await new Promise((resolve) => setTimeout(resolve, 500));
            return await originalQuery(text, params);
        }
        throw err;
    }
};

// Áp dụng cơ chế tự thử lại cho toàn bộ lệnh pool.query() trong các controller
pool.query = queryWithRetry;
pool.queryWithRetry = queryWithRetry;

pool.query('SELECT 1')
    .then(() => {
        console.log('Đã kết nối thành công đến PostgreSQL (Supabase Pooler)!');
    })
    .catch((err) => {
        console.error('Lỗi kết nối CSDL ban đầu:', err.message);
    });

module.exports = pool;