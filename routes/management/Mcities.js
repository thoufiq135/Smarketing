
const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");
const { Userspool } = require("../../DB/usersDB");

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ------------------------------------
// AUTHENTICATION
// ------------------------------------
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
                message: "Invalid authentication token"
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

// ------------------------------------
// VERIFY CAMPAIGN CITY
// ------------------------------------
async function verifyCampaignCity(campaignId, cityId, companyId) {
    const result = await pool.query(
        `SELECT
            cc.id AS campaign_city_id,
            cc.campaign_id,
            cc.city_id,
            c.name AS campaign_name,
            ci.city_name,
            ci.state_name
         FROM campaign_cities cc
         JOIN campaigns c
            ON c.id = cc.campaign_id
         JOIN cities ci
            ON ci.id = cc.city_id
         WHERE cc.campaign_id = $1
           AND cc.city_id = $2
           AND c.company_id = $3
           AND ci.company_id = $3
         LIMIT 1`,
        [campaignId, cityId, companyId]
    );

    return result.rows[0] || null;
}

// ------------------------------------
// VERIFY HRM EMPLOYEES
// ------------------------------------
async function getValidEmployees(employeeIds, companyId) {
    return Userspool.query(
        `SELECT
            id,
            employee_code,
            full_name,
            email,
            phone,
            profile_image,
            job_title,
            department_id,
            is_active
         FROM users
         WHERE id = ANY($1::uuid[])
           AND company_id = $2
           AND deleted_at IS NULL
           AND is_active = TRUE`,
        [employeeIds, companyId]
    );
}

// ====================================
// POST: ASSIGN EMPLOYEES TO CITY
// ====================================
router.post(
    "/campaigns/:campaignId/cities/:cityId/employees",
    async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;

        const { campaignId, cityId } = req.params;
        const { employee_ids } = req.body;

        if (!UUID_REGEX.test(campaignId) || !UUID_REGEX.test(cityId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID or city ID"
            });
        }

        if (
            !Array.isArray(employee_ids) ||
            employee_ids.length === 0
        ) {
            return res.status(400).json({
                success: false,
                message: "employee_ids must be a non-empty array"
            });
        }

        if (
            employee_ids.length > 100 ||
            employee_ids.some(id => typeof id !== "string" || !UUID_REGEX.test(id))
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid employee IDs or maximum limit exceeded"
            });
        }

        const uniqueEmployeeIds = [...new Set(employee_ids)];

        let client;

        try {
            const campaignCity = await verifyCampaignCity(
                campaignId,
                cityId,
                user.company_id
            );

            if (!campaignCity) {
                return res.status(404).json({
                    success: false,
                    message: "Campaign city not found"
                });
            }

            const employees = await getValidEmployees(
                uniqueEmployeeIds,
                user.company_id
            );

            const validIds = new Set(
                employees.rows.map(employee => employee.id)
            );

            const invalidIds = uniqueEmployeeIds.filter(
                id => !validIds.has(id)
            );

            if (invalidIds.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: "Some employees are invalid, inactive, or belong to another company",
                    invalid_employee_ids: invalidIds
                });
            }

            client = await pool.connect();
            await client.query("BEGIN");

            const inserted = [];

            for (const employeeId of uniqueEmployeeIds) {
                const result = await client.query(
                    `INSERT INTO campaign_city_employees (
                        campaign_city_id,
                        employee_id,
                        assigned_by
                    )
                    VALUES ($1, $2, $3)
                    ON CONFLICT (campaign_city_id, employee_id)
                    WHERE status = 'ACTIVE'
                    DO NOTHING
                    RETURNING *`,
                    [
                        campaignCity.campaign_city_id,
                        employeeId,
                        user.id
                    ]
                );

                if (result.rows.length > 0) {
                    inserted.push(result.rows[0]);
                }
            }

            await client.query("COMMIT");

            return res.status(201).json({
                success: true,
                message: "Employees assigned successfully",
                campaign: campaignCity.campaign_name,
                city: campaignCity.city_name,
                assigned_count: inserted.length,
                already_assigned_count:
                    uniqueEmployeeIds.length - inserted.length,
                data: inserted
            });

        } catch (error) {
            if (client) await client.query("ROLLBACK");

            console.error("ASSIGN CITY EMPLOYEES ERROR:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to assign employees"
            });
        } finally {
            if (client) client.release();
        }
    }
);

// ====================================
// GET: GET EMPLOYEES ASSIGNED TO CITY
// ====================================
router.get(
    "/campaigns/:campaignId/cities/:cityId/employees",
    async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;

        const { campaignId, cityId } = req.params;
        const { status = "ACTIVE" } = req.query;

        if (!UUID_REGEX.test(campaignId) || !UUID_REGEX.test(cityId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign ID or city ID"
            });
        }

        if (!["ACTIVE", "REMOVED", "ALL"].includes(status)) {
            return res.status(400).json({
                success: false,
                message: "status must be ACTIVE, REMOVED, or ALL"
            });
        }

        try {
            const campaignCity = await verifyCampaignCity(
                campaignId,
                cityId,
                user.company_id
            );

            if (!campaignCity) {
                return res.status(404).json({
                    success: false,
                    message: "Campaign city not found"
                });
            }

            const values = [campaignCity.campaign_city_id];
            let statusCondition = "";

            if (status !== "ALL") {
                values.push(status);
                statusCondition = "AND status = $2";
            }

            const assignments = await pool.query(
                `SELECT
                    id AS assignment_id,
                    employee_id,
                    status,
                    assigned_by,
                    removed_by,
                    removed_at,
                    created_at,
                    updated_at
                 FROM campaign_city_employees
                 WHERE campaign_city_id = $1
                 ${statusCondition}
                 ORDER BY created_at DESC`,
                values
            );

            const employeeIds = [
                ...new Set(assignments.rows.map(row => row.employee_id))
            ];

            let employeeMap = {};

            if (employeeIds.length > 0) {
                const employees = await Userspool.query(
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
                        u.is_active
                     FROM users u
                     LEFT JOIN departments d
                        ON d.id = u.department_id
                       AND d.company_id = u.company_id
                     WHERE u.id = ANY($1::uuid[])
                       AND u.company_id = $2`,
                    [employeeIds, user.company_id]
                );

                employeeMap = Object.fromEntries(
                    employees.rows.map(employee => [
                        employee.id,
                        employee
                    ])
                );
            }

            const data = assignments.rows.map(assignment => ({
                ...assignment,
                employee: employeeMap[assignment.employee_id] || null
            }));

            return res.status(200).json({
                success: true,
                campaign: campaignCity.campaign_name,
                city: campaignCity.city_name,
                total: data.length,
                data
            });

        } catch (error) {
            console.error("GET CITY EMPLOYEES ERROR:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to fetch assigned employees"
            });
        }
    }
);

// ====================================
// PUT: REASSIGN EMPLOYEE
// ====================================
router.put(
    "/campaigns/:campaignId/cities/:cityId/employees/:assignmentId",
    async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;

        const { campaignId, cityId, assignmentId } = req.params;
        const { employee_id } = req.body;

        if (
            !UUID_REGEX.test(campaignId) ||
            !UUID_REGEX.test(cityId) ||
            !UUID_REGEX.test(assignmentId) ||
            !UUID_REGEX.test(employee_id || "")
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign, city, assignment, or employee ID"
            });
        }

        let client;

        try {
            const campaignCity = await verifyCampaignCity(
                campaignId,
                cityId,
                user.company_id
            );

            if (!campaignCity) {
                return res.status(404).json({
                    success: false,
                    message: "Campaign city not found"
                });
            }

            const employees = await getValidEmployees(
                [employee_id],
                user.company_id
            );

            if (employees.rows.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Employee not found, inactive, or belongs to another company"
                });
            }

            client = await pool.connect();
            await client.query("BEGIN");

            const oldAssignment = await client.query(
                `SELECT *
                 FROM campaign_city_employees
                 WHERE id = $1
                   AND campaign_city_id = $2
                   AND status = 'ACTIVE'
                 FOR UPDATE`,
                [assignmentId, campaignCity.campaign_city_id]
            );

            if (oldAssignment.rows.length === 0) {
                await client.query("ROLLBACK");

                return res.status(404).json({
                    success: false,
                    message: "Active employee assignment not found"
                });
            }

            if (oldAssignment.rows[0].employee_id === employee_id) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: "This employee is already assigned"
                });
            }

            const existing = await client.query(
                `SELECT id
                 FROM campaign_city_employees
                 WHERE campaign_city_id = $1
                   AND employee_id = $2
                   AND status = 'ACTIVE'`,
                [campaignCity.campaign_city_id, employee_id]
            );

            if (existing.rows.length > 0) {
                await client.query("ROLLBACK");

                return res.status(409).json({
                    success: false,
                    message: "This employee is already assigned to this campaign city"
                });
            }

            await client.query(
                `UPDATE campaign_city_employees
                 SET status = 'REMOVED',
                     removed_by = $1,
                     removed_at = NOW(),
                     updated_at = NOW()
                 WHERE id = $2`,
                [user.id, assignmentId]
            );

            const replacement = await client.query(
                `INSERT INTO campaign_city_employees (
                    campaign_city_id,
                    employee_id,
                    assigned_by
                 )
                 VALUES ($1, $2, $3)
                 RETURNING *`,
                [
                    campaignCity.campaign_city_id,
                    employee_id,
                    user.id
                ]
            );

            await client.query("COMMIT");

            return res.status(200).json({
                success: true,
                message: "Employee reassigned successfully",
                previous_assignment: assignmentId,
                data: replacement.rows[0]
            });

        } catch (error) {
            if (client) await client.query("ROLLBACK");

            console.error("REASSIGN EMPLOYEE ERROR:", error);

            return res.status(error.code === "23505" ? 409 : 500).json({
                success: false,
                message: error.code === "23505"
                    ? "Employee is already assigned"
                    : "Failed to reassign employee"
            });
        } finally {
            if (client) client.release();
        }
    }
);

// ====================================
// DELETE: REMOVE EMPLOYEE ASSIGNMENT
// ====================================
router.delete(
    "/campaigns/:campaignId/cities/:cityId/employees/:assignmentId",
    async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;

        const { campaignId, cityId, assignmentId } = req.params;

        if (
            !UUID_REGEX.test(campaignId) ||
            !UUID_REGEX.test(cityId) ||
            !UUID_REGEX.test(assignmentId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid campaign, city, or assignment ID"
            });
        }

        try {
            const campaignCity = await verifyCampaignCity(
                campaignId,
                cityId,
                user.company_id
            );

            if (!campaignCity) {
                return res.status(404).json({
                    success: false,
                    message: "Campaign city not found"
                });
            }

            const result = await pool.query(
                `UPDATE campaign_city_employees
                 SET status = 'REMOVED',
                     removed_by = $1,
                     removed_at = NOW(),
                     updated_at = NOW()
                 WHERE id = $2
                   AND campaign_city_id = $3
                   AND status = 'ACTIVE'
                 RETURNING *`,
                [
                    user.id,
                    assignmentId,
                    campaignCity.campaign_city_id
                ]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Active employee assignment not found"
                });
            }

            return res.status(200).json({
                success: true,
                message: "Employee removed from campaign city successfully",
                data: result.rows[0]
            });

        } catch (error) {
            console.error("REMOVE CITY EMPLOYEE ERROR:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to remove employee"
            });
        }
    }
);

module.exports = router;
