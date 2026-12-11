
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function auth(req, res) {
    try {
        const header = req.headers.authorization;
        if (!header?.startsWith("Bearer ")) {
            res.status(401).json({ success: false, message: "Token required" });
            return null;
        }

        const user = await veriftJWT(header.split(" ")[1]);
        if (!user?.id || !user?.company_id) {
            res.status(401).json({ success: false, message: "Invalid token" });
            return null;
        }

        return user;
    } catch {
        res.status(401).json({ success: false, message: "Invalid token" });
        return null;
    }
}

// POST: Create category
router.post("/", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { category_name, description = null } = req.body;

    if (
        typeof category_name !== "string" ||
        !category_name.trim() ||
        category_name.trim().length > 100
    ) {
        return res.status(400).json({
            success: false,
            message: "Category name is required (maximum 100 characters)"
        });
    }

    try {
        const result = await pool.query(
            `INSERT INTO target_categories
                (company_id, category_name, description, created_by)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [user.company_id, category_name.trim(), description, user.id]
        );

        return res.status(201).json({
            success: true,
            message: "Category created successfully",
            data: result.rows[0]
        });
    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "Category already exists"
            });
        }

        console.error("CREATE CATEGORY:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to create category"
        });
    }
});

// GET: List categories
router.get("/", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { search, is_active = "true" } = req.query;

    if (!["true", "false", "all"].includes(is_active)) {
        return res.status(400).json({
            success: false,
            message: "is_active must be true, false or all"
        });
    }

    try {
        const values = [user.company_id];
        const conditions = ["tc.company_id = $1"];

        if (is_active !== "all") {
            values.push(is_active === "true");
            conditions.push(`tc.is_active = $${values.length}`);
        }

        if (search?.trim()) {
            values.push(`%${search.trim()}%`);
            conditions.push(`tc.category_name ILIKE $${values.length}`);
        }

        const result = await pool.query(
            `SELECT
                tc.*,
                COUNT(t.id)::int AS target_count
             FROM target_categories tc
             LEFT JOIN targets t
                ON t.category_id = tc.id
               AND t.company_id = tc.company_id
               AND t.is_active = TRUE
             WHERE ${conditions.join(" AND ")}
             GROUP BY tc.id
             ORDER BY tc.category_name ASC`,
            values
        );

        return res.json({
            success: true,
            total: result.rows.length,
            data: result.rows
        });
    } catch (error) {
        console.error("GET CATEGORIES:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch categories"
        });
    }
});

// PUT: Update category
router.put("/:id", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;
    const { category_name, description, is_active } = req.body;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid category ID"
        });
    }

    if (
        category_name === undefined &&
        description === undefined &&
        is_active === undefined
    ) {
        return res.status(400).json({
            success: false,
            message: "Provide fields to update"
        });
    }

    if (
        category_name !== undefined &&
        (typeof category_name !== "string" ||
         !category_name.trim() ||
         category_name.trim().length > 100)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid category name"
        });
    }

    if (is_active !== undefined && typeof is_active !== "boolean") {
        return res.status(400).json({
            success: false,
            message: "is_active must be boolean"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE target_categories
             SET category_name = COALESCE($1, category_name),
                 description = CASE WHEN $2::boolean THEN $3 ELSE description END,
                 is_active = COALESCE($4, is_active)
             WHERE id = $5 AND company_id = $6
             RETURNING *`,
            [
                category_name !== undefined ? category_name.trim() : null,
                description !== undefined,
                description ?? null,
                is_active ?? null,
                id,
                user.company_id
            ]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Category not found"
            });
        }

        return res.json({
            success: true,
            message: "Category updated successfully",
            data: result.rows[0]
        });
    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "Category name already exists"
            });
        }

        console.error("UPDATE CATEGORY:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update category"
        });
    }
});

// DELETE: Deactivate category
router.delete("/:id", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid category ID"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE target_categories
             SET is_active = FALSE
             WHERE id = $1
               AND company_id = $2
               AND is_active = TRUE
             RETURNING *`,
            [id, user.company_id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Active category not found"
            });
        }

        return res.json({
            success: true,
            message: "Category deactivated successfully",
            data: result.rows[0]
        });
    } catch (error) {
        console.error("DELETE CATEGORY:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to deactivate category"
        });
    }
});

module.exports = router;
