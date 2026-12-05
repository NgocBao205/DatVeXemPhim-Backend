const nodemailer = require('nodemailer');
const cleanEnv = (val) => (val ? val.replace(/"/g, '').trim() : '');

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: cleanEnv(process.env.EMAIL_USER),
        pass: cleanEnv(process.env.EMAIL_PASS)
    }
});

const sendMail = async ({ to, subject, html }) => {
    try {
        const fromEmail = cleanEnv(process.env.EMAIL_USER);
        const fromName = cleanEnv(process.env.EMAIL_FROM_NAME) || 'CINEVIE Cinema';
        if (!fromEmail) {
            throw new Error('Chưa cấu hình EMAIL_USER trong file .env');
        }

        const info = await transporter.sendMail({
            from: `"${fromName}" <${fromEmail}>`,
            to,
            subject,
            html
        });
        console.log(`[Email Sent] Message ID: ${info.messageId} to ${to}`);
        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error(`[Email Error] Không thể gửi email tới ${to}:`, error.message);
        return { success: false, error: error.message };
    }
};

module.exports = {
    transporter,
    sendMail
};
