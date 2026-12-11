
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { Userspool } = require("../../DB/usersDB");

// ==========================================
// GET ALL HRM EMPLOYEES
// GET /api/hrm/employees
// ==========================================

router.get("/", async (req, res) => {
    try {
        // 1. Verify JWT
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

        // 2. Query parameters
        const {
            search,
            department_id,
            job_title,
            is_active = "true",
            page = 1,
            limit = 20,
            sort_by = "full_name",
            sort_order = "ASC"
        } = req.query;

        // 3. Pagination
        const currentPage = Math.max(parseInt(page, 10) || 1, 1);
        const pageLimit = Math.min(
            Math.max(parseInt(limit, 10) || 20, 1),
            100
        );

        const offset = (currentPage - 1) * pageLimit;

        // 4. Validate active filter
        if (!["true", "false", "all"].includes(is_active)) {
            return res.status(400).json({
                success: false,
                message: "is_active must be true, false or all"
            });
        }

        // 5. Allowed sorting
        const allowedSortColumns = [
            "full_name",
            "employee_code",
            "created_at",
            "job_title"
        ];

        const sortColumn = allowedSortColumns.includes(sort_by)
            ? sort_by
            : "full_name";

        const sortDirection =
            String(sort_order).toUpperCase() === "DESC"
                ? "DESC"
                : "ASC";

        // 6. Build filters
        const conditions = [];
        const values = [];

        const addFilter = (condition, value) => {
            values.push(value);
            conditions.push(
                condition.replace("?", `$${values.length}`)
            );
        };

        // Company isolation
        addFilter("u.company_id = ?", user.company_id);

        // Exclude deleted employees
        conditions.push("u.deleted_at IS NULL");

        // Search name, email, employee code, phone
        if (search?.trim()) {
            values.push(`%${search.trim()}%`);

            const index = values.length;

            conditions.push(`
                (
                    u.full_name ILIKE $${index}
                    OR u.email ILIKE $${index}
                    OR u.employee_code ILIKE $${index}
                    OR u.phone ILIKE $${index}
                )
            `);
        }

        // Department filter
        if (department_id) {
            addFilter(
                "u.department_id = ?::uuid",
                department_id
            );
        }

        // Designation filter
        if (job_title?.trim()) {
            addFilter(
                "u.job_title ILIKE ?",
                `%${job_title.trim()}%`
            );
        }

        // Active status filter
        if (is_active !== "all") {
            addFilter(
                "u.is_active = ?",
                is_active === "true"
            );
        }

        const whereClause = conditions.join(" AND ");

        // 7. Total count
        const countResult = await Userspool.query(
            `SELECT COUNT(*)::int AS total
             FROM users u
             WHERE ${whereClause}`,
            values
        );

        const total = countResult.rows[0].total;

        // 8. Get employees
        const dataValues = [...values, pageLimit, offset];

        const result = await Userspool.query(
            `SELECT
                u.id,
                u.employee_code,
                u.full_name,
                u.email,
                u.phone,
                u.profile_image,
                u.job_title,
                u.department_id,
                d.name AS department_name,
                u.is_active,
                u.created_at

             FROM users u

             LEFT JOIN departments d
                ON d.id = u.department_id
                AND d.company_id = u.company_id

             WHERE ${whereClause}

             ORDER BY u.${sortColumn} ${sortDirection} NULLS LAST, u.id ASC

             LIMIT $${dataValues.length - 1}
             OFFSET $${dataValues.length}`,
            dataValues
        );

        // 9. Response
        return res.status(200).json({
            success: true,
            message: "Employees fetched successfully",

            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                totalPages: Math.ceil(total / pageLimit),
                hasNextPage: currentPage < Math.ceil(total / pageLimit),
                hasPreviousPage: currentPage > 1
            },

            data: result.rows
        });

    } catch (error) {
        console.error("GET EMPLOYEES ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch employees"
        });
    }
});

module.exports = router;
