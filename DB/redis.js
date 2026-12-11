const { createClient } = require("redis");

// const redis = createClient({
//     socket: {
//         host: "redis",
//         port: 6379
//     }
// });
const redis = createClient({
    socket: {
        host: "100.96.84.42",
        port: 6379
    }
});
redis.on("connect", () => {
    console.log("✅ Redis TCP connection established");
});

redis.on("ready", () => {
    console.log("✅ Redis is ready to accept commands");
});

redis.on("error", (err) => {
    console.error("❌ Redis Error:", err.message);
});

redis.on("close", () => {
    console.log("⚠️ Redis connection closed");
});

redis.on("reconnecting", () => {
    console.log("🔄 Reconnecting to Redis...");
});

async function connectRedis() {
    try {
        if (!redis.isOpen) {
            await redis.connect();
            console.log("✅ Redis connected");
        }
    } catch (err) {
        console.error("❌ Redis connection failed:", err);
    }
}

module.exports = {
    redis,
    connectRedis
};