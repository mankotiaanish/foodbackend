// config/db.js
import mongoose from 'mongoose';

export async function connectDB() {
    const mongo_url = process.env.MONGO_CONN;

    if (!mongo_url) {
        console.error('❌ MONGO_CONN is not defined in .env');
        process.exit(1);
    }

    try {
        await mongoose.connect(mongo_url);
        console.log('✅ MongoDB Connected...');
    } catch (err) {
        console.error('❌ MongoDB Connection Error:', err.message);
        process.exit(1);
    }
}
