const express = require('express');
const cors = require('cors');
const env = require('dotenv').config({ quiet: true });
if (env.parsed) {
    console.log(`Môi trường được đưa vào từ .env (${Object.keys(env.parsed).length})`);
}

const http = require('http');
const { Server } = require('socket.io');

const app = express();
const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map(origin => origin.trim())
    : '*';

app.use(cors({
    origin: allowedOrigins,
    credentials: true
}));
app.use(express.json());

// Khởi động các cơ sở dữ liệu
require('./config/db');
require('./config/redis');

// Tự động quét và đồng bộ trạng thái Phim & Suất chiếu định kỳ mỗi 60 giây ở background
const { syncNow } = require('./middlewares/autoSyncMiddleware');
syncNow();
setInterval(syncNow, Number(process.env.AUTO_SYNC_INTERVAL_MS) || 60000);

// Khai báo các Router
const authRoutes = require('./routes/authRoutes');
const movieRoutes = require('./routes/movieRoutes');
const showtimeRoutes = require('./routes/showtimeRoutes');
const ticketRoutes = require('./routes/ticketRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const chatRoutes = require('./routes/chatRoutes');
const roomRoutes = require('./routes/roomRoutes');
const adminRoutes = require('./routes/adminRoutes');
const favoriteRoutes = require('./routes/favoriteRoutes');

app.use('/api/auth', authRoutes);
app.use('/api/movies', movieRoutes);
app.use('/api/showtimes', showtimeRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/favorites', favoriteRoutes);

app.get('/', (req, res) => {
    res.send('Kết nối thành công Backend CINEVIE API Full Stack!');
});

// Bọc Express app bằng HTTP Server
const server = http.createServer(app);

const io = new Server(server, {
    cors: {
        origin: allowedOrigins,
        methods: ["GET", "POST"]
    }
});

// Lắng nghe các kết nối từ client
io.on('connection', (socket) => {
    console.log(`[Socket.IO] Client kết nối: ${socket.id}`);

    // Join room theo showtime
    socket.on('join_showtime', (showtimeId) => {
        socket.join(`showtime_${showtimeId}`);
        console.log(`[Socket.IO] Client ${socket.id} join showtime_${showtimeId}`);
    });

    // Client gửi yêu cầu lock ghế
    socket.on('lockSeat', (seatId) => {
        socket.broadcast.emit('seat_locked', { seat_id: seatId });
        socket.broadcast.emit('seatLocked', seatId);
    });

    // Client nhả ghế
    socket.on('unlockSeat', (seatId) => {
        socket.broadcast.emit('seat_unlocked', { seat_id: seatId });
    });

    socket.on('disconnect', () => {
        console.log(`[Socket.IO] Client ngắt kết nối: ${socket.id}`);
    });
});

app.set('socketio', io);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
    console.log(`Backend CINEVIE đang chạy tại http://localhost:${PORT}`);
});
