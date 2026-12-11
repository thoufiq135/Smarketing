const { Pool } = require("pg");
require("dotenv").config()
const Userspool = new Pool({
    host: "100.117.158.50",
    port: 5432,
    user: "admin",
    password: "admin",
    database: "stackenzo_hrm"
});

async function connect_usersDB() {
    try {
        const client = await Userspool.connect();
        console.log("✅HRM PostgreSQL Connected");

        client.release(); 

        return Userspool;
    } catch (err) {
        console.error("❌ Database connection failed:", err.message);

        console.log("Retrying in 10 seconds...");
        setTimeout(connect_usersDB, 10000);
    }
}

module.exports = {connect_usersDB,Userspool};