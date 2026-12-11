
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");

// ==========================================
// AUTHENTICATION HELPER
// ==========================================

async function authenticate(req, res) {
    const authHeader = req.headers.authorization;

    if (!authHeader?.startsWith("Bearer ")) {
        res.status(401).json({
            success: false,
            message: "Authorization token required"
        });
        return null;
    }

    try {
        const token = authHeader.split(" ")[1];
        const user = await veriftJWT(token);

        if (!user?.id || !user?.company_id) {
            res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
            return null;
        }

        return user;

    } catch (error) {
        res.status(401).json({
            success: false,
            message: "Invalid or expired token"
        });
        return null;
    }
}

const isUUID = (value) =>
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);


// ==========================================
// 1. POST - ADD CITIES TO CAMPAIGN
// POST /api/campaigns/:id/cities
// ==========================================

router.post("/:id", async (req, res) => {
    const client = await pool.connect();

    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { id: campaignId } = req.params;
        const { cities } = req.body;

        if (!isUUID(campaignId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID"
            });
        }

        if (!Array.isArray(cities) || cities.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Please provide at least one city"
            });
        }

        // Validate city IDs and planned days
        for (const city of cities) {
            if (!isUUID(city.city_id)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid city ID"
                });
            }

            if (
                !Number.isInteger(Number(city.planned_days)) ||
                Number(city.planned_days) <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Planned days must be a positive integer"
                });
            }
        }

        // Prevent duplicate city IDs in the same request
        const cityIds = cities.map(city => city.city_id);

        if (new Set(cityIds).size !== cityIds.length) {
            return res.status(400).json({
                success: false,
                message: "Duplicate cities found in request"
            });
        }

        await client.query("BEGIN");

        // Verify campaign belongs to company
        const campaignResult = await client.query(
            `SELECT id, status
             FROM campaigns
             WHERE id = $1 AND company_id = $2
             FOR UPDATE`,
            [campaignId, user.company_id]
        );

        if (campaignResult.rows.length === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        // Verify all cities belong to company
        const cityResult = await client.query(
            `SELECT id
             FROM cities
             WHERE id = ANY($1::uuid[])
             AND company_id = $2`,
            [cityIds, user.company_id]
        );

        if (cityResult.rows.length !== cityIds.length) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "One or more cities are invalid or do not belong to your company"
            });
        }

        // Insert campaign cities
        const insertedCities = [];

        for (const city of cities) {
            const result = await client.query(
                `INSERT INTO campaign_cities (
                    campaign_id,
                    city_id,
                    planned_days
                )
                VALUES ($1, $2, $3)
                ON CONFLICT (campaign_id, city_id)
                DO NOTHING
                RETURNING *`,
                [
                    campaignId,
                    city.city_id,
                    Number(city.planned_days)
                ]
            );

            if (result.rows.length > 0) {
                insertedCities.push(result.rows[0]);
            }
        }

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Campaign cities added successfully",
            inserted_count: insertedCities.length,
            skipped_count: cities.length - insertedCities.length,
            data: insertedCities
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("ADD CAMPAIGN CITIES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to add campaign cities"
        });

    } finally {
        client.release();
    }
});


// ==========================================
// 2. GET - GET CAMPAIGN CITIES
// GET /api/campaigns/:id/cities
// ==========================================

router.get("/:id", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { id: campaignId } = req.params;

        if (!isUUID(campaignId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID"
            });
        }

        // Verify campaign ownership and fetch cities
        const campaignResult = await pool.query(
            `SELECT id, name, status
             FROM campaigns
             WHERE id = $1 AND company_id = $2`,
            [campaignId, user.company_id]
        );

        if (campaignResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        const result = await pool.query(
            `SELECT
                cc.id,
                cc.campaign_id,
                cc.city_id,
                cc.planned_days,
                cc.created_at,
                c.city_name,
                c.state_name
             FROM campaign_cities cc
             INNER JOIN cities c
                ON c.id = cc.city_id
             WHERE cc.campaign_id = $1
             ORDER BY c.state_name ASC, c.city_name ASC`,
            [campaignId]
        );

        return res.status(200).json({
            success: true,
            message: "Campaign cities fetched successfully",
            campaign: campaignResult.rows[0],
            total_cities: result.rows.length,
            total_planned_days: result.rows.reduce(
                (sum, city) => sum + city.planned_days,
                0
            ),
            data: result.rows
        });

    } catch (error) {
        console.error("GET CAMPAIGN CITIES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch campaign cities"
        });
    }
});


// ==========================================
// 3. PUT - UPDATE PLANNED DAYS
// PUT /api/campaigns/:id/cities/:cityId
// ==========================================

router.put("/:id/:cityId", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { id: campaignId, cityId } = req.params;
        const { planned_days } = req.body;

        if (!isUUID(campaignId) || !isUUID(cityId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID or city ID"
            });
        }

        if (
            !Number.isInteger(Number(planned_days)) ||
            Number(planned_days) <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Planned days must be a positive integer"
            });
        }

        const result = await pool.query(
            `UPDATE campaign_cities cc
             SET planned_days = $1
             FROM campaigns c
             WHERE cc.campaign_id = c.id
             AND cc.campaign_id = $2
             AND cc.city_id = $3
             AND c.company_id = $4
             RETURNING
                cc.*`,
            [
                Number(planned_days),
                campaignId,
                cityId,
                user.company_id
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign city not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Planned days updated successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("UPDATE CAMPAIGN CITY ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update planned days"
        });
    }
});


// ==========================================
// 4. DELETE - REMOVE CITY FROM CAMPAIGN
// DELETE /api/campaigns/:id/cities/:cityId
// ==========================================

router.delete("/:id/:cityId", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { id: campaignId, cityId } = req.params;

        if (!isUUID(campaignId) || !isUUID(cityId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID or city ID"
            });
        }

        // Check if targets in this city have assignments
        const assignmentCheck = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM target_assignments ta
             INNER JOIN targets t ON t.id = ta.target_id
             INNER JOIN campaigns c ON c.id = ta.campaign_id
             WHERE ta.campaign_id = $1
             AND t.city_id = $2
             AND c.company_id = $3
             AND ta.status <> 'CANCELLED'`,
            [campaignId, cityId, user.company_id]
        );

        if (assignmentCheck.rows[0].total > 0) {
            return res.status(409).json({
                success: false,
                message: "Cannot remove this city because it has active target assignments. Cancel or reassign them first."
            });
        }

        const result = await pool.query(
            `DELETE FROM campaign_cities cc
             USING campaigns c
             WHERE cc.campaign_id = c.id
             AND cc.campaign_id = $1
             AND cc.city_id = $2
             AND c.company_id = $3
             RETURNING cc.*`,
            [campaignId, cityId, user.company_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign city not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "City removed from campaign successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("DELETE CAMPAIGN CITY ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to remove city from campaign"
        });
    }
});

module.exports = router;
