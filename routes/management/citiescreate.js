const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");


// ==========================================
// POST - CREATE CITY
// POST /api/cities
// ==========================================

router.post("/", async (req, res) => {
    try {

        // 1. Authentication
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required"
            });
        }

        let user;

        try {
            user = await veriftJWT(authHeader.split(" ")[1]);
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!user?.id || !user?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
        }

        // 2. Request body
        const { state_name, city_name } = req.body;

        if (!state_name?.trim() || !city_name?.trim()) {
            return res.status(400).json({
                success: false,
                message: "State name and city name are required"
            });
        }

        // 3. Check duplicate city
        const existing = await pool.query(
            `SELECT id
             FROM cities
             WHERE company_id = $1
             AND LOWER(state_name) = LOWER($2)
             AND LOWER(city_name) = LOWER($3)`,
            [
                user.company_id,
                state_name.trim(),
                city_name.trim()
            ]
        );

        if (existing.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: "This city already exists",
                city_id: existing.rows[0].id
            });
        }

        // 4. Insert city
        const result = await pool.query(
            `INSERT INTO cities (
                company_id,
                state_name,
                city_name
            )
            VALUES ($1, $2, $3)
            RETURNING *`,
            [
                user.company_id,
                state_name.trim(),
                city_name.trim()
            ]
        );

        return res.status(201).json({
            success: true,
            message: "City created successfully",
            data: result.rows[0]
        });

    } catch (error) {

        console.error("CREATE CITY ERROR:", error);

        // Handle unique constraint race condition
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "This city already exists"
            });
        }

        return res.status(500).json({
            success: false,
            message: "Failed to create city"
        });
    }
});
router.get("/", async (req, res) => {
    try {
        // 1. Authentication
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required"
            });
        }

        let user;

        try {
            user = await veriftJWT(authHeader.split(" ")[1]);
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!user?.id || !user?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
        }

        // 2. Fetch available cities for this company
        const result = await pool.query(
            `SELECT
                id,
                state_name,
                city_name,
                created_at
             FROM cities
             WHERE company_id = $1
             ORDER BY state_name ASC, city_name ASC`,
            [user.company_id]
        );

        return res.status(200).json({
            success: true,
            message: "Cities fetched successfully",
            count: result.rows.length,
            data: result.rows
        });

    } catch (error) {
        console.error("FETCH CITIES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch cities"
        });
    }
});
module.exports = router;