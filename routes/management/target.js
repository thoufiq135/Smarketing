
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const APPROVAL_STATUSES = [
    "PENDING",
    "APPROVED",
    "REJECTED"
];

// ========================================
// AUTHENTICATION
// ========================================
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
        const user = await veriftJWT(authHeader.split(" ")[1]);

        if (!user?.id || !user?.company_id) {
            res.status(401).json({
                success: false,
                message: "Invalid authentication token"
            });
            return null;
        }

        return user;
    } catch {
        res.status(401).json({
            success: false,
            message: "Invalid or expired token"
        });
        return null;
    }
}

// ========================================
// VALIDATE CATEGORY AND CITY
// ========================================
async function validateCategoryAndCity(
    categoryId,
    cityId,
    companyId
) {
    const category = await pool.query(
        `SELECT id
         FROM target_categories
         WHERE id = $1
           AND company_id = $2
           AND is_active = TRUE`,
        [categoryId, companyId]
    );

    if (category.rows.length === 0) {
        return {
            valid: false,
            message: "Target category not found or inactive"
        };
    }

    if (cityId) {
        const city = await pool.query(
            `SELECT id
             FROM cities
             WHERE id = $1
               AND company_id = $2`,
            [cityId, companyId]
        );

        if (city.rows.length === 0) {
            return {
                valid: false,
                message: "City not found in your company"
            };
        }
    }

    return { valid: true };
}

// ========================================
// VALIDATE GPS COORDINATES
// ========================================
function validateCoordinates(latitude, longitude) {
    if (latitude === null && longitude === null) {
        return true;
    }

    if (latitude === undefined || longitude === undefined) {
        return false;
    }

    return (
        typeof latitude === "number" &&
        typeof longitude === "number" &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude >= -180 &&
        longitude <= 180
    );
}

// ========================================
// GET: LIST TARGETS
// ========================================
router.get("/", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    try {
        const {
            search,
            city_id,
            category_id,
            approval_status,
            is_active = "true",
            page = 1,
            limit = 20
        } = req.query;

        const currentPage = Math.max(
            parseInt(page, 10) || 1,
            1
        );

        const pageLimit = Math.min(
            Math.max(parseInt(limit, 10) || 20, 1),
            100
        );

        const offset = (currentPage - 1) * pageLimit;

        if (!["true", "false", "all"].includes(is_active)) {
            return res.status(400).json({
                success: false,
                message: "is_active must be true, false, or all"
            });
        }

        if (
            city_id &&
            !UUID_REGEX.test(city_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid city ID"
            });
        }

        if (
            category_id &&
            !UUID_REGEX.test(category_id)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid category ID"
            });
        }

        if (
            approval_status &&
            !APPROVAL_STATUSES.includes(approval_status)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid approval status"
            });
        }

        const conditions = ["t.company_id = $1"];
        const values = [user.company_id];

        if (search?.trim()) {
            values.push(`%${search.trim()}%`);
            conditions.push(
                `(t.target_name ILIKE $${values.length}
                  OR t.address ILIKE $${values.length})`
            );
        }

        if (city_id) {
            values.push(city_id);
            conditions.push(`t.city_id = $${values.length}`);
        }

        if (category_id) {
            values.push(category_id);
            conditions.push(`t.category_id = $${values.length}`);
        }

        if (approval_status) {
            values.push(approval_status);
            conditions.push(
                `t.approval_status = $${values.length}`
            );
        }

        if (is_active !== "all") {
            values.push(is_active === "true");
            conditions.push(`t.is_active = $${values.length}`);
        }

        const whereClause = conditions.join(" AND ");

        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM targets t
             WHERE ${whereClause}`,
            values
        );

        const total = countResult.rows[0].total;

        const dataValues = [
            ...values,
            pageLimit,
            offset
        ];

        const result = await pool.query(
            `SELECT
                t.id,
                t.company_id,
                t.category_id,
                tc.category_name,
                t.city_id,
                ci.city_name,
                ci.state_name,
                t.target_name,
                t.address,
                t.latitude,
                t.longitude,
                t.allowed_radius,
                t.approval_status,
                t.created_source,
                t.created_by,
                t.approved_by,
                t.approved_at,
                t.is_active,
                t.created_at,
                t.updated_at,

                (
                    SELECT COUNT(*)::int
                    FROM target_contacts con
                    WHERE con.target_id = t.id
                ) AS contact_count

             FROM targets t

             JOIN target_categories tc
                ON tc.id = t.category_id
               AND tc.company_id = t.company_id

             LEFT JOIN cities ci
                ON ci.id = t.city_id
               AND ci.company_id = t.company_id

             WHERE ${whereClause}

             ORDER BY t.created_at DESC

             LIMIT $${dataValues.length - 1}
             OFFSET $${dataValues.length}`,
            dataValues
        );

        return res.status(200).json({
            success: true,
            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                totalPages: Math.ceil(total / pageLimit),
                hasNextPage:
                    currentPage < Math.ceil(total / pageLimit),
                hasPreviousPage: currentPage > 1
            },
            data: result.rows
        });

    } catch (error) {
        console.error("GET TARGETS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch targets"
        });
    }
});

// ========================================
// GET: SINGLE TARGET WITH CONTACTS
// ========================================
router.get("/:targetId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { targetId } = req.params;

    if (!UUID_REGEX.test(targetId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target ID"
        });
    }

    try {
        const targetResult = await pool.query(
            `SELECT
                t.*,
                tc.category_name,
                ci.city_name,
                ci.state_name
             FROM targets t
             JOIN target_categories tc
                ON tc.id = t.category_id
               AND tc.company_id = t.company_id
             LEFT JOIN cities ci
                ON ci.id = t.city_id
               AND ci.company_id = t.company_id
             WHERE t.id = $1
               AND t.company_id = $2`,
            [targetId, user.company_id]
        );

        if (targetResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Target not found"
            });
        }

        const contactsResult = await pool.query(
            `SELECT *
             FROM target_contacts
             WHERE target_id = $1
             ORDER BY is_primary DESC, created_at ASC`,
            [targetId]
        );

        return res.status(200).json({
            success: true,
            data: {
                ...targetResult.rows[0],
                contacts: contactsResult.rows
            }
        });

    } catch (error) {
        console.error("GET TARGET ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch target"
        });
    }
});

// ========================================
// POST: CREATE TARGET
// ========================================
router.post("/", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const {
        target_name,
        category_id,
        city_id = null,
        address = null,
        latitude = null,
        longitude = null,
        allowed_radius = 100
    } = req.body;

    if (
        typeof target_name !== "string" ||
        !target_name.trim() ||
        target_name.trim().length > 250
    ) {
        return res.status(400).json({
            success: false,
            message: "Target name is required (maximum 250 characters)"
        });
    }

    if (!UUID_REGEX.test(category_id || "")) {
        return res.status(400).json({
            success: false,
            message: "Valid category_id is required"
        });
    }

    if (
        city_id !== null &&
        !UUID_REGEX.test(city_id)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid city ID"
        });
    }

    if (!validateCoordinates(latitude, longitude)) {
        return res.status(400).json({
            success: false,
            message: "Latitude and longitude must both be valid numbers or both be null"
        });
    }

    if (
        !Number.isInteger(allowed_radius) ||
        allowed_radius <= 0
    ) {
        return res.status(400).json({
            success: false,
            message: "allowed_radius must be a positive integer"
        });
    }

    try {
        const validation = await validateCategoryAndCity(
            category_id,
            city_id,
            user.company_id
        );

        if (!validation.valid) {
            return res.status(400).json({
                success: false,
                message: validation.message
            });
        }

        const result = await pool.query(
            `INSERT INTO targets (
                company_id,
                category_id,
                city_id,
                target_name,
                address,
                latitude,
                longitude,
                allowed_radius,
                approval_status,
                created_source,
                created_by,
                approved_by,
                approved_at
            )
            VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, 'APPROVED', 'MANAGEMENT',
                $9, $9, NOW()
            )
            RETURNING *`,
            [
                user.company_id,
                category_id,
                city_id,
                target_name.trim(),
                address,
                latitude,
                longitude,
                allowed_radius,
                user.id
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Target created successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("CREATE TARGET ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create target"
        });
    }
});

// ========================================
// PUT: UPDATE TARGET
// ========================================
router.put("/:targetId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { targetId } = req.params;

    if (!UUID_REGEX.test(targetId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target ID"
        });
    }

    const allowedFields = [
        "target_name",
        "category_id",
        "city_id",
        "address",
        "latitude",
        "longitude",
        "allowed_radius",
        "approval_status"
    ];

    const suppliedFields = allowedFields.filter(
        field => Object.prototype.hasOwnProperty.call(req.body, field)
    );

    if (suppliedFields.length === 0) {
        return res.status(400).json({
            success: false,
            message: "No valid fields provided for update"
        });
    }

    let client;

    try {
        client = await pool.connect();
        await client.query("BEGIN");

        const existingResult = await client.query(
            `SELECT *
             FROM targets
             WHERE id = $1
               AND company_id = $2
             FOR UPDATE`,
            [targetId, user.company_id]
        );

        if (existingResult.rows.length === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Target not found"
            });
        }

        const existing = existingResult.rows[0];

        if (!existing.is_active) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Cannot update an inactive target"
            });
        }

        const newName = req.body.target_name !== undefined
            ? req.body.target_name
            : existing.target_name;

        const newCategory = req.body.category_id !== undefined
            ? req.body.category_id
            : existing.category_id;

        const newCity = req.body.city_id !== undefined
            ? req.body.city_id
            : existing.city_id;

        const newLatitude = req.body.latitude !== undefined
            ? req.body.latitude
            : existing.latitude;

        const newLongitude = req.body.longitude !== undefined
            ? req.body.longitude
            : existing.longitude;

        const newRadius = req.body.allowed_radius !== undefined
            ? req.body.allowed_radius
            : existing.allowed_radius;

        const newApproval = req.body.approval_status !== undefined
            ? req.body.approval_status
            : existing.approval_status;

        if (
            typeof newName !== "string" ||
            !newName.trim() ||
            newName.trim().length > 250
        ) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Invalid target name"
            });
        }

        if (!UUID_REGEX.test(newCategory || "")) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Invalid category ID"
            });
        }

        if (
            newCity !== null &&
            !UUID_REGEX.test(newCity || "")
        ) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Invalid city ID"
            });
        }

        if (!validateCoordinates(newLatitude, newLongitude)) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Latitude and longitude must both be valid numbers or both be null"
            });
        }

        if (
            !Number.isInteger(newRadius) ||
            newRadius <= 0
        ) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "allowed_radius must be a positive integer"
            });
        }

        if (!APPROVAL_STATUSES.includes(newApproval)) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "Invalid approval status"
            });
        }

        const validation = await validateCategoryAndCity(
            newCategory,
            newCity,
            user.company_id
        );

        if (!validation.valid) {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: validation.message
            });
        }

        const values = [];
        const setClauses = [];

        const updateValues = {
            target_name: newName.trim(),
            category_id: newCategory,
            city_id: newCity,
            address: req.body.address !== undefined
                ? req.body.address
                : existing.address,
            latitude: newLatitude,
            longitude: newLongitude,
            allowed_radius: newRadius,
            approval_status: newApproval
        };

        for (const field of suppliedFields) {
            values.push(updateValues[field]);
            setClauses.push(
                `${field} = $${values.length}`
            );
        }

        if (suppliedFields.includes("approval_status")) {
            values.push(
                newApproval === "PENDING" ? null : user.id
            );
            setClauses.push(
                `approved_by = $${values.length}`
            );

            setClauses.push(
                newApproval === "PENDING"
                    ? "approved_at = NULL"
                    : "approved_at = NOW()"
            );
        }

        setClauses.push("updated_at = NOW()");

        values.push(targetId, user.company_id);

        const updated = await client.query(
            `UPDATE targets
             SET ${setClauses.join(", ")}
             WHERE id = $${values.length - 1}
               AND company_id = $${values.length}
             RETURNING *`,
            values
        );

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Target updated successfully",
            data: updated.rows[0]
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("UPDATE TARGET ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update target"
        });
    } finally {
        if (client) client.release();
    }
});

// ========================================
// DELETE: DEACTIVATE TARGET
// ========================================
router.delete("/:targetId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { targetId } = req.params;

    if (!UUID_REGEX.test(targetId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target ID"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE targets
             SET is_active = FALSE,
                 updated_at = NOW()
             WHERE id = $1
               AND company_id = $2
               AND is_active = TRUE
             RETURNING id, target_name, is_active, updated_at`,
            [targetId, user.company_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Active target not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Target deactivated successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("DEACTIVATE TARGET ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to deactivate target"
        });
    }
});

module.exports = router;
