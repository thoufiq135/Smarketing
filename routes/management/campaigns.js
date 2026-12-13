const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");
const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isUUID = (value) => {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
};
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
router.post("/", async (req, res) => {
    try {
console.log("came to post")
        // 1. Verify Authorization Header
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token is required"
            });
        }

        const token = authHeader.split(" ")[1];

        // 2. Verify JWT
        let token_data;

        try {
            token_data = await veriftJWT(token);
            // console.log(token_data)
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!token_data?.id || !token_data?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information in token"
            });
        }

        // 3. Request Body
        const {
            name,
            description,
            product_name,
            start_date,
            end_date
        } = req.body;

        // 4. Validate Required Fields
        if (!name?.trim()) {
            return res.status(400).json({
                success: false,
                message: "Campaign name is required"
            });
        }

        if (!product_name?.trim()) {
            return res.status(400).json({
                success: false,
                message: "Product name is required"
            });
        }

        if (!start_date || !end_date) {
            return res.status(400).json({
                success: false,
                message: "Start date and end date are required"
            });
        }

        // 5. Validate Date Format
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

        if (!dateRegex.test(start_date) || !dateRegex.test(end_date)) {
            return res.status(400).json({
                success: false,
                message: "Dates must be in YYYY-MM-DD format"
            });
        }

        const start = new Date(`${start_date}T00:00:00Z`);
        const end = new Date(`${end_date}T00:00:00Z`);

        if (
            Number.isNaN(start.getTime()) ||
            Number.isNaN(end.getTime()) ||
            start.toISOString().slice(0, 10) !== start_date ||
            end.toISOString().slice(0, 10) !== end_date
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign dates"
            });
        }

        if (end < start) {
            return res.status(400).json({
                success: false,
                message: "End date cannot be before start date"
            });
        }
console.log("inserting data")
        // 6. Create Campaign
    const result = await pool.query(
    `INSERT INTO campaigns (
        company_id,
        name,
        description,
        product_name,
        start_date,
        end_date,
        status,
        created_by
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING *`,
    [
        token_data.company_id,
        name.trim(),
        description?.trim() || null,
        product_name.trim(),
        start_date,
        end_date,
        "DRAFT",
        token_data.id
    ]
);

const campaign = result.rows[0];

if (!campaign) {
    return res.status(400).json({
        status: "fail",
        message: "error with DB"
    });
}

return res.status(201).json({
    status: "Success",
    message: "added new capign",
    data: campaign
});
    } catch (error) {

        console.error("CREATE CAMPAIGN ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create campaign"
        });
    }
});
router.put("/:id", async (req, res) => {
    try {
        // Verify JWT
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required"
            });
        }

        let token_data;

        try {
            token_data = await veriftJWT(authHeader.split(" ")[1]);
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!token_data?.id || !token_data?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
        }

        const { id } = req.params;

        const {
            name,
            description,
            product_name,
            start_date,
            end_date,
            status
        } = req.body;

        // Fetch existing campaign
        const existingResult = await pool.query(
            `SELECT * FROM campaigns
             WHERE id = $1 AND company_id = $2`,
            [id, token_data.company_id]
        );

        if (existingResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        const existing = existingResult.rows[0];

        // Merge existing values with supplied values
        const updatedName = name !== undefined ? name : existing.name;
        const updatedDescription = description !== undefined
            ? description
            : existing.description;
        const updatedProduct = product_name !== undefined
            ? product_name
            : existing.product_name;
        const updatedStart = start_date !== undefined
            ? start_date
            : existing.start_date.toISOString().slice(0, 10);
        const updatedEnd = end_date !== undefined
            ? end_date
            : existing.end_date.toISOString().slice(0, 10);
        const updatedStatus = status !== undefined
            ? status
            : existing.status;

        // Validate fields
        if (!updatedName?.trim() || !updatedProduct?.trim()) {
            return res.status(400).json({
                success: false,
                message: "Campaign name and product name are required"
            });
        }

        const allowedStatuses = [
            "DRAFT",
            "ACTIVE",
            "PAUSED",
            "COMPLETED",
            "CANCELLED"
        ];

        if (!allowedStatuses.includes(updatedStatus)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign status"
            });
        }

        // Prevent reopening a cancelled campaign
        if (
            existing.status === "CANCELLED" &&
            updatedStatus !== "CANCELLED"
        ) {
            return res.status(400).json({
                success: false,
                message: "Cancelled campaigns cannot be reactivated"
            });
        }

        // Validate dates
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

        if (
            !dateRegex.test(String(updatedStart)) ||
            !dateRegex.test(String(updatedEnd))
        ) {
            return res.status(400).json({
                success: false,
                message: "Dates must be in YYYY-MM-DD format"
            });
        }

        const start = new Date(`${updatedStart}T00:00:00Z`);
        const end = new Date(`${updatedEnd}T00:00:00Z`);

        if (
            Number.isNaN(start.getTime()) ||
            Number.isNaN(end.getTime()) ||
            start.toISOString().slice(0, 10) !== String(updatedStart) ||
            end.toISOString().slice(0, 10) !== String(updatedEnd)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign dates"
            });
        }

        if (end < start) {
            return res.status(400).json({
                success: false,
                message: "End date cannot be before start date"
            });
        }

        // Update campaign
        const result = await pool.query(
            `UPDATE campaigns
             SET
                name = $1,
                description = $2,
                product_name = $3,
                start_date = $4,
                end_date = $5,
                status = $6,
                updated_at = NOW()
             WHERE id = $7 AND company_id = $8
             RETURNING *`,
            [
                updatedName.trim(),
                updatedDescription?.trim() || null,
                updatedProduct.trim(),
                updatedStart,
                updatedEnd,
                updatedStatus,
                id,
                token_data.company_id
            ]
        );

        return res.status(200).json({
            success: true,
            message: "Campaign updated successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("UPDATE CAMPAIGN ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update campaign"
        });
    }
});
router.delete("/:id", async (req, res) => {
    try {
        // Verify JWT
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required"
            });
        }

        let token_data;

        try {
            token_data = await veriftJWT(authHeader.split(" ")[1]);
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!token_data?.id || !token_data?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
        }

        const { id } = req.params;

        // Find campaign
        const existingResult = await pool.query(
            `SELECT * FROM campaigns
             WHERE id = $1 AND company_id = $2`,
            [id, token_data.company_id]
        );

        if (existingResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        const campaign = existingResult.rows[0];

        // Only DRAFT and CANCELLED campaigns can be deleted
        if (!["DRAFT", "CANCELLED"].includes(campaign.status)) {
            return res.status(400).json({
                success: false,
                message: "Only DRAFT or CANCELLED campaigns can be deleted"
            });
        }

        // Delete campaign
        const result = await pool.query(
            `DELETE FROM campaigns
             WHERE id = $1 AND company_id = $2
             RETURNING *`,
            [id, token_data.company_id]
        );

        return res.status(200).json({
            success: true,
            message: "Campaign deleted successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("DELETE CAMPAIGN ERROR:", error);

        if (error.code === "23503") {
            return res.status(409).json({
                success: false,
                message: "Cannot delete this campaign because assignments or other records are linked to it. Cancel the campaign instead."
            });
        }

        return res.status(500).json({
            success: false,
            message: "Failed to delete campaign"
        });
    }
});

router.get("/", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const {
            status,
            city_id,
            employee_id,
            product_name,
            search,
            date_from,
            date_to,
            page = 1,
            limit = 10
        } = req.query;

        const uuidRegex =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (city_id && !uuidRegex.test(city_id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid city ID"
            });
        }

        if (employee_id && !uuidRegex.test(employee_id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid employee ID"
            });
        }

        const allowedStatuses = [
            "DRAFT",
            "ACTIVE",
            "PAUSED",
            "COMPLETED",
            "CANCELLED"
        ];

        if (status && !allowedStatuses.includes(status.toUpperCase())) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign status"
            });
        }

        const currentPage = Math.max(parseInt(page) || 1, 1);
        const pageLimit = Math.min(
            Math.max(parseInt(limit) || 10, 1),
            100
        );
        const offset = (currentPage - 1) * pageLimit;

        const values = [user.company_id];
        const conditions = ["c.company_id = $1"];

        const addFilter = (sql, value) => {
            values.push(value);
            conditions.push(sql.replace("?", `$${values.length}`));
        };

        if (status) {
            addFilter("c.status = ?", status.toUpperCase());
        }

        if (city_id) {
            addFilter(
                `EXISTS (
                    SELECT 1
                    FROM campaign_cities cc
                    WHERE cc.campaign_id = c.id
                    AND cc.city_id = ?
                )`,
                city_id
            );
        }

        if (employee_id) {
            addFilter(
                `EXISTS (
                    SELECT 1
                    FROM campaign_cities cc
                    INNER JOIN campaign_city_employees cce
                        ON cce.campaign_city_id = cc.id
                    WHERE cc.campaign_id = c.id
                    AND cce.employee_id = ?
                    AND cce.status = 'ACTIVE'
                )`,
                employee_id
            );
        }

        if (product_name) {
            addFilter(
                "c.product_name ILIKE ?",
                `%${product_name}%`
            );
        }

        if (search) {
            addFilter(
                `(
                    c.name ILIKE ?
                    OR c.product_name ILIKE ?
                    OR COALESCE(c.description, '') ILIKE ?
                )`,
                `%${search}%`
            );

            // Replace the three placeholders with separate values.
            values.pop();
            conditions.pop();

            values.push(
                `%${search}%`,
                `%${search}%`,
                `%${search}%`
            );

            const n = values.length;
            conditions.push(
                `(c.name ILIKE $${n - 2}
                  OR c.product_name ILIKE $${n - 1}
                  OR COALESCE(c.description, '') ILIKE $${n})`
            );
        }

        if (date_from) {
            addFilter("c.end_date >= ?::date", date_from);
        }

        if (date_to) {
            addFilter("c.start_date <= ?::date", date_to);
        }

        const whereClause = conditions.join(" AND ");

        // Total matching campaigns
        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM campaigns c
             WHERE ${whereClause}`,
            values
        );

        // Fetch campaigns with city and employee counts
        const dataValues = [...values];
        dataValues.push(pageLimit);
        const limitParam = dataValues.length;

        dataValues.push(offset);
        const offsetParam = dataValues.length;

        const result = await pool.query(
            `SELECT
                c.*,

                (
                    SELECT COUNT(*)::int
                    FROM campaign_cities cc
                    WHERE cc.campaign_id = c.id
                ) AS total_cities,

                (
                    SELECT COUNT(DISTINCT cce.employee_id)::int
                    FROM campaign_cities cc
                    INNER JOIN campaign_city_employees cce
                        ON cce.campaign_city_id = cc.id
                    WHERE cc.campaign_id = c.id
                    AND cce.status = 'ACTIVE'
                ) AS total_employees

             FROM campaigns c
             WHERE ${whereClause}
             ORDER BY c.created_at DESC
             LIMIT $${limitParam}
             OFFSET $${offsetParam}`,
            dataValues
        );

        const total = countResult.rows[0].total;

        return res.status(200).json({
            success: true,
            message: "Campaigns fetched successfully",
            pagination: {
                page: currentPage,
                limit: pageLimit,
                total,
                total_pages: Math.ceil(total / pageLimit)
            },
            filters: {
                status: status || null,
                city_id: city_id || null,
                employee_id: employee_id || null,
                product_name: product_name || null,
                search: search || null,
                date_from: date_from || null,
                date_to: date_to || null
            },
            data: result.rows
        });

    } catch (error) {
        console.error("GET FILTERED CAMPAIGNS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch campaigns"
        });
    }
});

router.get("/:id", async (req, res) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader?.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required"
            });
        }

        let token_data;

        try {
            token_data = await veriftJWT(authHeader.split(" ")[1]);
        } catch (error) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        if (!token_data?.id || !token_data?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid user information"
            });
        }

        const { id } = req.params;

        const uuidRegex =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (!uuidRegex.test(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID"
            });
        }

        const result = await pool.query(
            `SELECT *
             FROM campaigns
             WHERE id = $1 AND company_id = $2`,
            [id, token_data.company_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Campaign fetched successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("GET CAMPAIGN ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch campaign"
        });
    }
});
router.post("/:id/cities", async (req, res) => {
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

router.get("/:id/available-employees", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { id: campaignId } = req.params;
        const { search, page = 1, limit = 20 } = req.query;

        if (!isUUID(campaignId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID"
            });
        }

        const campaignResult = await pool.query(
            `SELECT id, name, status
             FROM campaigns
             WHERE id = $1 AND company_id = $2`,
            [campaignId, user.company_id]
        );

        if (!campaignResult.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        const currentPage = Math.max(parseInt(page) || 1, 1);
        const pageLimit = Math.min(
            Math.max(parseInt(limit) || 20, 1),
            100
        );
        const offset = (currentPage - 1) * pageLimit;

        const values = [campaignId, user.company_id];

        let searchCondition = "";

        if (search) {
            values.push(`%${search}%`);
            const p = values.length;

            searchCondition = `
                AND (
                    e.employee_code ILIKE $${p}
                    OR CONCAT_WS(' ', e.first_name, e.last_name)
                        ILIKE $${p}
                    OR e.email ILIKE $${p}
                )
            `;
        }

        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM employees e
             WHERE e.company_id = $2
             AND e.is_active = TRUE

             AND NOT EXISTS (
                SELECT 1
                FROM campaign_cities cc
                INNER JOIN campaign_city_employees cce
                    ON cce.campaign_city_id = cc.id
                WHERE cc.campaign_id = $1
                AND cce.employee_id = e.id
                AND cce.status = 'ACTIVE'
             )

             ${searchCondition}`,
            values
        );

        const dataValues = [...values];
        dataValues.push(pageLimit);
        const limitParam = dataValues.length;

        dataValues.push(offset);
        const offsetParam = dataValues.length;

        const result = await pool.query(
            `SELECT
                e.id,
                e.employee_code,
                CONCAT_WS(' ', e.first_name, e.last_name)
                    AS full_name,
                e.email,
                e.phone,
                e.profile_image,
                e.job_title,
                e.department_id

             FROM employees e

             WHERE e.company_id = $2
             AND e.is_active = TRUE

             AND NOT EXISTS (
                SELECT 1
                FROM campaign_cities cc
                INNER JOIN campaign_city_employees cce
                    ON cce.campaign_city_id = cc.id
                WHERE cc.campaign_id = $1
                AND cce.employee_id = e.id
                AND cce.status = 'ACTIVE'
             )

             ${searchCondition}

             ORDER BY e.first_name ASC
             LIMIT $${limitParam}
             OFFSET $${offsetParam}`,
            dataValues
        );

        return res.status(200).json({
            success: true,
            message: "Available employees fetched successfully",
            campaign: campaignResult.rows[0],
            pagination: {
                page: currentPage,
                limit: pageLimit,
                total: countResult.rows[0].total,
                total_pages: Math.ceil(
                    countResult.rows[0].total / pageLimit
                )
            },
            data: result.rows
        });

    } catch (error) {
        console.error("AVAILABLE CAMPAIGN EMPLOYEES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch available employees"
        });
    }
});


// ==========================================
// 2. GET - GET CAMPAIGN CITIES

// ==========================================

router.get("/:id/cities", async (req, res) => {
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

router.put("/:id/cities/:cityId", async (req, res) => {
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

router.delete("/:id/cities/:cityId", async (req, res) => {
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

// ============================================
// GET: CAMPAIGN VISITS WITH PAGINATION
// ============================================

router.get("/:campaignId/visits", async (req, res) => {
    try {
        const user = await authenticate(req, res);
        if (!user) return;

        const { campaignId } = req.params;
        const { page = 1, limit = 20, status } = req.query;

        // Validate campaign ID
        if (!UUID_REGEX.test(campaignId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID"
            });
        }

        // Validate pagination
        const currentPage = Math.max(parseInt(page, 10) || 1, 1);
        const pageLimit = Math.min(
            Math.max(parseInt(limit, 10) || 20, 1),
            100
        );
        const offset = (currentPage - 1) * pageLimit;

        // Validate visit status if supplied
        const allowedStatuses = [
            "PENDING",
            "IN_PROGRESS",
            "COMPLETED",
            "REJECTED",
            "CANCELLED"
        ];

        if (status && !allowedStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Invalid visit status"
            });
        }

        // Verify campaign belongs to company
        const campaignResult = await pool.query(
            `SELECT id, name, status
             FROM campaigns
             WHERE id = $1
               AND company_id = $2`,
            [campaignId, user.company_id]
        );

        if (campaignResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Campaign not found"
            });
        }

        const values = [campaignId, user.company_id];

        let statusCondition = "";

        if (status) {
            values.push(status);
            statusCondition = `AND v.status = $${values.length}`;
        }

        // Count visits
        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM target_visits v
             INNER JOIN target_assignments a
                ON a.id = v.assignment_id
               AND a.company_id = v.company_id
             WHERE a.campaign_id = $1
               AND v.company_id = $2
               ${statusCondition}`,
            values
        );

        const total = countResult.rows[0].total;

        // Fetch campaign visits
        const dataValues = [...values, pageLimit, offset];

        const result = await pool.query(
            `SELECT
                v.id AS visit_id,
                v.assignment_id,
                v.target_id,
                v.employee_id,

                v.visit_type,
                v.status,
                v.verification_status,

                v.captured_latitude,
                v.captured_longitude,
                v.gps_accuracy_meters,
                v.distance_from_target_meters,

                v.location_captured_at,
                v.started_at,
                v.completed_at,
                v.created_at,

                a.scheduled_date,
                a.status AS assignment_status,

                t.target_name,
                t.address,
                t.city_id,
                t.latitude AS target_latitude,
                t.longitude AS target_longitude,

                ci.city_name,
                ci.state_name

             FROM target_visits v

             INNER JOIN target_assignments a
                ON a.id = v.assignment_id
               AND a.company_id = v.company_id

             INNER JOIN targets t
                ON t.id = v.target_id
               AND t.company_id = v.company_id

             LEFT JOIN cities ci
                ON ci.id = t.city_id
               AND ci.company_id = t.company_id

             WHERE a.campaign_id = $1
               AND v.company_id = $2
               ${statusCondition}

             ORDER BY v.created_at DESC

             LIMIT $${dataValues.length - 1}
             OFFSET $${dataValues.length}`,
            dataValues
        );

        // Fetch employee details
        const employeeIds = [
            ...new Set(
                result.rows
                    .map(row => row.employee_id)
                    .filter(Boolean)
            )
        ];

        let employeeMap = {};

        if (employeeIds.length > 0) {
            const employeeResult = await Userspool.query(
                `SELECT
                    id,
                    employee_code,
                    full_name,
                    email,
                    phone,
                    job_title
                 FROM users
                 WHERE id = ANY($1::uuid[])
                   AND company_id = $2`,
                [employeeIds, user.company_id]
            );

            employeeMap = Object.fromEntries(
                employeeResult.rows.map(employee => [
                    employee.id,
                    employee
                ])
            );
        }

        const data = result.rows.map(row => ({
            ...row,
            employee: employeeMap[row.employee_id] || null
        }));

        return res.status(200).json({
            success: true,
            message: "Campaign visits fetched successfully",

            campaign: campaignResult.rows[0],

            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                totalPages: Math.ceil(total / pageLimit),
                hasNextPage: currentPage < Math.ceil(total / pageLimit),
                hasPreviousPage: currentPage > 1
            },

            data
        });

    } catch (error) {
        console.error("GET CAMPAIGN VISITS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch campaign visits"
        });
    }
});

module.exports = router;