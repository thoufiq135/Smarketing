
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");
const { Userspool } = require("../../DB/usersDB");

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

// Validate campaign, target, city and campaign-city relationship
async function validateTargetForCampaign(campaignId, targetId, companyId) {
    const result = await pool.query(
        `SELECT
            c.id AS campaign_id,
            c.name AS campaign_name,
            c.status AS campaign_status,
            t.id AS target_id,
            t.target_name,
            t.city_id,
            t.approval_status,
            cc.id AS campaign_city_id
         FROM campaigns c
         JOIN targets t
            ON t.id = $2
           AND t.company_id = c.company_id
         JOIN campaign_cities cc
            ON cc.campaign_id = c.id
           AND cc.city_id = t.city_id
         WHERE c.id = $1
           AND c.company_id = $3
           AND t.is_active = TRUE`,
        [campaignId, targetId, companyId]
    );

    if (!result.rows.length) {
        return {
            valid: false,
            message: "Campaign or target not found, or target city is not included in this campaign"
        };
    }

    const row = result.rows[0];

    if (row.approval_status !== "APPROVED") {
        return {
            valid: false,
            message: "Only approved targets can be assigned"
        };
    }

    if (["CANCELLED", "COMPLETED"].includes(row.campaign_status)) {
        return {
            valid: false,
            message: "Cannot assign targets to a cancelled or completed campaign"
        };
    }

    return { valid: true, data: row };
}

// Validate active employee and campaign city membership
async function validateEmployee(employeeId, companyId, campaignCityId) {
    const employee = await Userspool.query(
        `SELECT id, full_name, email, employee_code, job_title
         FROM users
         WHERE id = $1
           AND company_id = $2
           AND is_active = TRUE
           AND deleted_at IS NULL`,
        [employeeId, companyId]
    );

    if (!employee.rows.length) {
        return {
            valid: false,
            message: "Employee not found or inactive in HRM"
        };
    }

    const membership = await pool.query(
        `SELECT id
         FROM campaign_city_employees
         WHERE campaign_city_id = $1
           AND employee_id = $2
           AND status = 'ACTIVE'
         LIMIT 1`,
        [campaignCityId, employeeId]
    );

    if (!membership.rows.length) {
        return {
            valid: false,
            message: "Employee is not assigned to this campaign city"
        };
    }

    return {
        valid: true,
        employee: employee.rows[0]
    };
}

// Validate optional team
async function validateTeam(teamId, companyId) {
    if (!teamId) return { valid: true };

    const result = await pool.query(
        `SELECT id
         FROM marketing_teams
         WHERE id = $1
           AND company_id = $2
           AND is_active = TRUE`,
        [teamId, companyId]
    );

    return result.rows.length
        ? { valid: true }
        : { valid: false, message: "Team not found or inactive" };
}

// POST: Assign target to employee
router.post("/", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const {
        campaign_id,
        target_id,
        employee_id,
        team_id = null,
        scheduled_date,
        scheduled_order = null,
        planned_start_time = null,
        planned_end_time = null,
        instructions = null
    } = req.body;

    if (
        !UUID.test(campaign_id || "") ||
        !UUID.test(target_id || "") ||
        !UUID.test(employee_id || "") ||
        (team_id !== null && !UUID.test(team_id))
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid campaign, target, employee or team ID"
        });
    }

    if (
        typeof scheduled_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(scheduled_date) ||
        !Number.isFinite(Date.parse(`${scheduled_date}T00:00:00Z`)) ||
        new Date(`${scheduled_date}T00:00:00Z`).toISOString().slice(0, 10) !== scheduled_date
    ) {
        return res.status(400).json({
            success: false,
            message: "Valid scheduled_date in YYYY-MM-DD format is required"
        });
    }

    if (
        scheduled_order !== null &&
        (!Number.isInteger(scheduled_order) || scheduled_order < 1)
    ) {
        return res.status(400).json({
            success: false,
            message: "scheduled_order must be a positive integer or null"
        });
    }

    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

    if (
        (planned_start_time !== null && !timeRegex.test(planned_start_time)) ||
        (planned_end_time !== null && !timeRegex.test(planned_end_time))
    ) {
        return res.status(400).json({
            success: false,
            message: "Times must use HH:MM or HH:MM:SS format"
        });
    }

    if (
        planned_start_time &&
        planned_end_time &&
        planned_start_time >= planned_end_time
    ) {
        return res.status(400).json({
            success: false,
            message: "planned_end_time must be after planned_start_time"
        });
    }

    try {
        const validation = await validateTargetForCampaign(
            campaign_id,
            target_id,
            user.company_id
        );

        if (!validation.valid) {
            return res.status(400).json({
                success: false,
                message: validation.message
            });
        }

        const employeeValidation = await validateEmployee(
            employee_id,
            user.company_id,
            validation.data.campaign_city_id
        );

        if (!employeeValidation.valid) {
            return res.status(400).json({
                success: false,
                message: employeeValidation.message
            });
        }

        const teamValidation = await validateTeam(
            team_id,
            user.company_id
        );

        if (!teamValidation.valid) {
            return res.status(400).json({
                success: false,
                message: teamValidation.message
            });
        }

        const result = await pool.query(
            `INSERT INTO target_assignments (
                company_id,
                campaign_id,
                target_id,
                team_id,
                employee_id,
                assigned_by,
                scheduled_date,
                scheduled_order,
                planned_start_time,
                planned_end_time,
                instructions
             )
             VALUES (
                $1, $2, $3, $4, $5, $6,
                $7, $8, $9, $10, $11
             )
             RETURNING *`,
            [
                user.company_id,
                campaign_id,
                target_id,
                team_id,
                employee_id,
                user.id,
                scheduled_date,
                scheduled_order,
                planned_start_time,
                planned_end_time,
                instructions
            ]
        );

        return res.status(201).json({
            success: true,
            message: "Target assigned successfully",
            employee: employeeValidation.employee,
            data: result.rows[0]
        });

    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "This target is already assigned in this campaign on this date"
            });
        }

        console.error("CREATE TARGET ASSIGNMENT:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to assign target"
        });
    }
});

// GET: List assignments with filters
router.get("/", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const {
        campaign_id,
        target_id,
        employee_id,
        team_id,
        scheduled_date,
        status,
        page = 1,
        limit = 20
    } = req.query;

    for (const [name, value] of Object.entries({
        campaign_id,
        target_id,
        employee_id,
        team_id
    })) {
        if (value && !UUID.test(value)) {
            return res.status(400).json({
                success: false,
                message: `Invalid ${name}`
            });
        }
    }

    const allowedStatuses = [
        "ASSIGNED",
        "IN_PROGRESS",
        "COMPLETED",
        "MISSED",
        "CANCELLED"
    ];

    if (status && !allowedStatuses.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid assignment status"
        });
    }

    if (
        scheduled_date &&
        !/^\d{4}-\d{2}-\d{2}$/.test(scheduled_date)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid scheduled_date"
        });
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const pageLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const offset = (currentPage - 1) * pageLimit;

    try {
        const conditions = ["a.company_id = $1"];
        const values = [user.company_id];

        const filters = {
            campaign_id: "a.campaign_id",
            target_id: "a.target_id",
            employee_id: "a.employee_id",
            team_id: "a.team_id",
            scheduled_date: "a.scheduled_date",
            status: "a.status"
        };

        for (const [key, column] of Object.entries(filters)) {
            if (req.query[key] !== undefined) {
                values.push(req.query[key]);
                conditions.push(`${column} = $${values.length}`);
            }
        }

        const where = conditions.join(" AND ");

        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS total
             FROM target_assignments a
             JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = a.company_id
             WHERE ${where}`,
            values
        );

        const total = countResult.rows[0].total;

        const dataValues = [...values, pageLimit, offset];

        const result = await pool.query(
            `SELECT
                a.*,
                c.name AS campaign_name,
                t.target_name,
                t.city_id,
                ci.city_name,
                ci.state_name,
                mt.team_name
             FROM target_assignments a
             JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = a.company_id
             JOIN targets t
                ON t.id = a.target_id
               AND t.company_id = a.company_id
             LEFT JOIN cities ci
                ON ci.id = t.city_id
               AND ci.company_id = t.company_id
             LEFT JOIN marketing_teams mt
                ON mt.id = a.team_id
               AND mt.company_id = a.company_id
             WHERE ${where}
             ORDER BY a.scheduled_date DESC, a.created_at DESC
             LIMIT $${dataValues.length - 1}
             OFFSET $${dataValues.length}`,
            dataValues
        );

        const employeeIds = [
            ...new Set(result.rows.map(row => row.employee_id))
        ];

        let employeeMap = {};

        if (employeeIds.length) {
            const employees = await Userspool.query(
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
                employees.rows.map(employee => [employee.id, employee])
            );
        }

        const data = result.rows.map(row => ({
            ...row,
            employee: employeeMap[row.employee_id] || null
        }));

        return res.json({
            success: true,
            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                totalPages: Math.ceil(total / pageLimit)
            },
            data
        });

    } catch (error) {
        console.error("GET TARGET ASSIGNMENTS:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch assignments"
        });
    }
});

// GET: One assignment
router.get("/:id", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid assignment ID"
        });
    }

    try {
        const result = await pool.query(
            `SELECT
                a.*,
                c.name AS campaign_name,
                t.target_name,
                t.address,
                t.latitude,
                t.longitude,
                ci.city_name,
                ci.state_name,
                mt.team_name
             FROM target_assignments a
             JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = a.company_id
             JOIN targets t
                ON t.id = a.target_id
               AND t.company_id = a.company_id
             LEFT JOIN cities ci
                ON ci.id = t.city_id
               AND ci.company_id = t.company_id
             LEFT JOIN marketing_teams mt
                ON mt.id = a.team_id
               AND mt.company_id = a.company_id
             WHERE a.id = $1
               AND a.company_id = $2`,
            [id, user.company_id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Assignment not found"
            });
        }

        const assignment = result.rows[0];

        const employee = await Userspool.query(
            `SELECT
                id,
                employee_code,
                full_name,
                email,
                phone,
                job_title,
                department_id
             FROM users
             WHERE id = $1 AND company_id = $2`,
            [assignment.employee_id, user.company_id]
        );

        return res.json({
            success: true,
            data: {
                ...assignment,
                employee: employee.rows[0] || null
            }
        });

    } catch (error) {
        console.error("GET ASSIGNMENT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch assignment"
        });
    }
});

// PUT: Update assignment
router.put("/:id", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid assignment ID"
        });
    }

    const allowedFields = [
        "employee_id",
        "team_id",
        "scheduled_date",
        "scheduled_order",
        "planned_start_time",
        "planned_end_time",
        "instructions"
    ];

    const supplied = allowedFields.filter(
        field => Object.prototype.hasOwnProperty.call(req.body, field)
    );

    if (!supplied.length) {
        return res.status(400).json({
            success: false,
            message: "No valid fields supplied"
        });
    }

    let client;

    try {
        client = await pool.connect();
        await client.query("BEGIN");

        const existingResult = await client.query(
            `SELECT *
             FROM target_assignments
             WHERE id = $1 AND company_id = $2
             FOR UPDATE`,
            [id, user.company_id]
        );

        if (!existingResult.rows.length) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Assignment not found"
            });
        }

        const existing = existingResult.rows[0];

        if (["COMPLETED", "CANCELLED"].includes(existing.status)) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Completed or cancelled assignments cannot be edited"
            });
        }

        const nextEmployee = req.body.employee_id ?? existing.employee_id;
        const nextTeam = req.body.team_id !== undefined
            ? req.body.team_id
            : existing.team_id;

        if (!UUID.test(nextEmployee || "")) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Invalid employee ID"
            });
        }

        if (nextTeam !== null && !UUID.test(nextTeam || "")) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Invalid team ID"
            });
        }

        const targetValidation = await validateTargetForCampaign(
            existing.campaign_id,
            existing.target_id,
            user.company_id
        );

        if (!targetValidation.valid) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: targetValidation.message
            });
        }

        const employeeValidation = await validateEmployee(
            nextEmployee,
            user.company_id,
            targetValidation.data.campaign_city_id
        );

        if (!employeeValidation.valid) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: employeeValidation.message
            });
        }

        const teamValidation = await validateTeam(
            nextTeam,
            user.company_id
        );

        if (!teamValidation.valid) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: teamValidation.message
            });
        }

        const nextDate = req.body.scheduled_date ?? existing.scheduled_date;

        if (
            typeof nextDate !== "string" &&
            !(nextDate instanceof Date)
        ) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Invalid scheduled date"
            });
        }

        const dateString = nextDate instanceof Date
            ? nextDate.toISOString().slice(0, 10)
            : nextDate;

        if (
            typeof dateString !== "string" ||
            !/^\d{4}-\d{2}-\d{2}$/.test(dateString) ||
            !Number.isFinite(Date.parse(`${dateString}T00:00:00Z`)) ||
            new Date(`${dateString}T00:00:00Z`).toISOString().slice(0, 10) !== dateString
        ) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Invalid scheduled date"
            });
        }

        const nextStart = req.body.planned_start_time !== undefined
            ? req.body.planned_start_time
            : existing.planned_start_time;

        const nextEnd = req.body.planned_end_time !== undefined
            ? req.body.planned_end_time
            : existing.planned_end_time;

        const timeRegex = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

        if (
            (nextStart !== null && !timeRegex.test(nextStart)) ||
            (nextEnd !== null && !timeRegex.test(nextEnd))
        ) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Invalid planned time"
            });
        }

        if (nextStart && nextEnd && nextStart >= nextEnd) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "End time must be after start time"
            });
        }

        const values = [];
        const sets = [];

        const updateValues = {
            employee_id: nextEmployee,
            team_id: nextTeam,
            scheduled_date: dateString,
            scheduled_order: req.body.scheduled_order !== undefined
                ? req.body.scheduled_order
                : existing.scheduled_order,
            planned_start_time: nextStart,
            planned_end_time: nextEnd,
            instructions: req.body.instructions !== undefined
                ? req.body.instructions
                : existing.instructions
        };

        if (
            updateValues.scheduled_order !== null &&
            (!Number.isInteger(updateValues.scheduled_order) ||
             updateValues.scheduled_order < 1)
        ) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "scheduled_order must be a positive integer or null"
            });
        }

        for (const field of supplied) {
            values.push(updateValues[field]);
            sets.push(`${field} = $${values.length}`);
        }

        sets.push("updated_at = NOW()");
        values.push(id, user.company_id);

        const result = await client.query(
            `UPDATE target_assignments
             SET ${sets.join(", ")}
             WHERE id = $${values.length - 1}
               AND company_id = $${values.length}
             RETURNING *`,
            values
        );

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Assignment updated successfully",
            data: result.rows[0]
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "This target is already assigned on that date in this campaign"
            });
        }

        console.error("UPDATE ASSIGNMENT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update assignment"
        });
    } finally {
        if (client) client.release();
    }
});

// DELETE: Cancel assignment, preserve history
router.delete("/:id", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid assignment ID"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE target_assignments
             SET status = 'CANCELLED',
                 updated_at = NOW()
             WHERE id = $1
               AND company_id = $2
               AND status IN ('ASSIGNED', 'IN_PROGRESS')
             RETURNING *`,
            [id, user.company_id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Active assignment not found or cannot be cancelled"
            });
        }

        return res.json({
            success: true,
            message: "Assignment cancelled successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("CANCEL ASSIGNMENT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to cancel assignment"
        });
    }
});

module.exports = router;
