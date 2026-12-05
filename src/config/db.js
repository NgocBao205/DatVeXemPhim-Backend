const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false
    },
    max: Number(process.env.DB_POOL_MAX) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 20000,
    keepAlive: true,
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
    console.error('Lỗi kết nối PostgreSQL:', err.message);
});

// Tự động retry 1 lần khi gặp lỗi rớt kết nối hoặc timeout từ Supabase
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
        console.log('Đã kết nối thành công đến PostgreSQL!');
    })
    .catch((err) => {
        console.error('Lỗi kết nối CSDL ban đầu:', err.message);
    });

module.exports = pool;