const express = require("express");
const router = express.Router();

const { veriftJWT } = require("../../auth/jwt");
const { pool } = require("../../DB/psql");
const { Userspool } = require("../../DB/hrm");

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    } catch {
        res.status(401).json({
            success: false,
            message: "Invalid or expired token"
        });
        return null;
    }
}

// ========================================
// VERIFY EMPLOYEES FROM HRM
// ========================================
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

// ========================================
// GET COMPANY TEAM
// ========================================
async function getCompanyTeam(teamId, companyId) {
    const result = await pool.query(
        `SELECT *
         FROM marketing_teams
         WHERE id = $1
           AND company_id = $2`,
        [teamId, companyId]
    );

    return result.rows[0] || null;
}

// ========================================
// POST: CREATE TEAM
// ========================================
router.post("/", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { team_name, team_leader_id = null } = req.body;

    if (!team_name || !team_name.trim()) {
        return res.status(400).json({
            success: false,
            message: "Team name is required"
        });
    }

    if (team_name.trim().length > 150) {
        return res.status(400).json({
            success: false,
            message: "Team name cannot exceed 150 characters"
        });
    }

    if (
        team_leader_id !== null &&
        !UUID_REGEX.test(team_leader_id)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid team leader ID"
        });
    }

    let client;

    try {
        if (team_leader_id) {
            const employees = await getValidEmployees(
                [team_leader_id],
                user.company_id
            );

            if (employees.rows.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Team leader not found or inactive in HRM"
                });
            }
        }

        client = await pool.connect();
        await client.query("BEGIN");

        const teamResult = await client.query(
            `INSERT INTO marketing_teams (
                company_id,
                team_name,
                team_leader_id,
                created_by
            )
            VALUES ($1, $2, $3, $4)
            RETURNING *`,
            [
                user.company_id,
                team_name.trim(),
                team_leader_id,
                user.id
            ]
        );

        const team = teamResult.rows[0];

        // Automatically add the team leader as a member.
        if (team_leader_id) {
            await client.query(
                `INSERT INTO team_members (
                    team_id,
                    employee_id,
                    added_by
                )
                VALUES ($1, $2, $3)`,
                [team.id, team_leader_id, user.id]
            );
        }

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Marketing team created successfully",
            data: team
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("CREATE TEAM ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create marketing team"
        });
    } finally {
        if (client) client.release();
    }
});

// ========================================
// GET: LIST ALL TEAMS
// ========================================
router.get("/", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { search, include_inactive = "false" } = req.query;

    if (!["true", "false"].includes(include_inactive)) {
        return res.status(400).json({
            success: false,
            message: "include_inactive must be true or false"
        });
    }

    try {
        const values = [user.company_id];
        const conditions = ["t.company_id = $1"];

        if (include_inactive !== "true") {
            conditions.push("t.is_active = TRUE");
        }

        if (search?.trim()) {
            values.push(`%${search.trim()}%`);
            conditions.push(`t.team_name ILIKE $${values.length}`);
        }

        const result = await pool.query(
            `SELECT
                t.id,
                t.company_id,
                t.team_name,
                t.team_leader_id,
                t.is_active,
                t.created_by,
                t.created_at,
                COUNT(tm.id) FILTER (
                    WHERE tm.status = 'ACTIVE'
                )::int AS member_count
             FROM marketing_teams t
             LEFT JOIN team_members tm
                ON tm.team_id = t.id
             WHERE ${conditions.join(" AND ")}
             GROUP BY t.id
             ORDER BY t.created_at DESC`,
            values
        );

        const leaderIds = [
            ...new Set(
                result.rows
                    .map(team => team.team_leader_id)
                    .filter(Boolean)
            )
        ];

        let leaderMap = {};

        if (leaderIds.length > 0) {
            const leaders = await Userspool.query(
                `SELECT
                    id,
                    full_name,
                    email,
                    employee_code,
                    job_title
                 FROM users
                 WHERE id = ANY($1::uuid[])
                   AND company_id = $2
                   AND deleted_at IS NULL`,
                [leaderIds, user.company_id]
            );

            leaderMap = Object.fromEntries(
                leaders.rows.map(employee => [
                    employee.id,
                    employee
                ])
            );
        }

        const teams = result.rows.map(team => ({
            ...team,
            team_leader: team.team_leader_id
                ? leaderMap[team.team_leader_id] || null
                : null
        }));

        return res.status(200).json({
            success: true,
            total: teams.length,
            data: teams
        });

    } catch (error) {
        console.error("GET TEAMS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch teams"
        });
    }
});

// ========================================
// GET: TEAM DETAILS WITH MEMBERS
// ========================================
router.get("/:teamId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { teamId } = req.params;
    const { status = "ACTIVE" } = req.query;

    if (!UUID_REGEX.test(teamId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid team ID"
        });
    }

    if (!["ACTIVE", "REMOVED", "ALL"].includes(status)) {
        return res.status(400).json({
            success: false,
            message: "status must be ACTIVE, REMOVED, or ALL"
        });
    }

    try {
        const team = await getCompanyTeam(teamId, user.company_id);

        if (!team) {
            return res.status(404).json({
                success: false,
                message: "Team not found"
            });
        }

        const values = [teamId];
        let statusCondition = "";

        if (status !== "ALL") {
            values.push(status);
            statusCondition = "AND status = $2";
        }

        const membersResult = await pool.query(
            `SELECT
                id AS membership_id,
                employee_id,
                status,
                added_by,
                joined_at,
                removed_by,
                removed_at
             FROM team_members
             WHERE team_id = $1
             ${statusCondition}
             ORDER BY joined_at DESC`,
            values
        );

        const employeeIds = [
            ...new Set(
                membersResult.rows.map(member => member.employee_id)
            )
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
                   AND u.company_id = $2
                   AND u.deleted_at IS NULL`,
                [employeeIds, user.company_id]
            );

            employeeMap = Object.fromEntries(
                employees.rows.map(employee => [
                    employee.id,
                    employee
                ])
            );
        }

        const members = membersResult.rows.map(member => ({
            ...member,
            employee: employeeMap[member.employee_id] || null
        }));

        const leader = team.team_leader_id
            ? await Userspool.query(
                `SELECT
                    id,
                    employee_code,
                    full_name,
                    email,
                    job_title
                 FROM users
                 WHERE id = $1
                   AND company_id = $2
                   AND deleted_at IS NULL`,
                [team.team_leader_id, user.company_id]
            )
            : { rows: [] };

        return res.status(200).json({
            success: true,
            data: {
                ...team,
                team_leader: leader.rows[0] || null,
                member_count: members.filter(
                    member => member.status === "ACTIVE"
                ).length,
                members
            }
        });

    } catch (error) {
        console.error("GET TEAM DETAILS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch team details"
        });
    }
});

// ========================================
// PUT: UPDATE TEAM NAME / TEAM LEADER
// ========================================
router.put("/:teamId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { teamId } = req.params;
    const { team_name, team_leader_id } = req.body;

    if (!UUID_REGEX.test(teamId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid team ID"
        });
    }

    if (team_name === undefined && team_leader_id === undefined) {
        return res.status(400).json({
            success: false,
            message: "Provide team_name or team_leader_id to update"
        });
    }

    if (
        team_name !== undefined &&
        (
            typeof team_name !== "string" ||
            !team_name.trim() ||
            team_name.trim().length > 150
        )
    ) {
        return res.status(400).json({
            success: false,
            message: "Team name must contain 1-150 characters"
        });
    }

    if (
        team_leader_id !== undefined &&
        team_leader_id !== null &&
        !UUID_REGEX.test(team_leader_id)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid team leader ID"
        });
    }

    let client;

    try {
        const team = await getCompanyTeam(teamId, user.company_id);

        if (!team) {
            return res.status(404).json({
                success: false,
                message: "Team not found"
            });
        }

        if (!team.is_active) {
            return res.status(400).json({
                success: false,
                message: "Cannot update a deactivated team"
            });
        }

        if (team_leader_id) {
            const employees = await getValidEmployees(
                [team_leader_id],
                user.company_id
            );

            if (employees.rows.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Team leader not found or inactive in HRM"
                });
            }
        }

        client = await pool.connect();
        await client.query("BEGIN");

        const updated = await client.query(
            `UPDATE marketing_teams
             SET team_name = COALESCE($1, team_name),
                 team_leader_id = CASE
                    WHEN $2::boolean THEN $3::uuid
                    ELSE team_leader_id
                 END
             WHERE id = $4
               AND company_id = $5
             RETURNING *`,
            [
                team_name !== undefined ? team_name.trim() : null,
                team_leader_id !== undefined,
                team_leader_id ?? null,
                teamId,
                user.company_id
            ]
        );

        // A new team leader automatically becomes a member.
        if (team_leader_id) {
            await client.query(
                `INSERT INTO team_members (
                    team_id,
                    employee_id,
                    added_by
                )
                VALUES ($1, $2, $3)
                ON CONFLICT (team_id, employee_id)
                WHERE status = 'ACTIVE'
                DO NOTHING`,
                [teamId, team_leader_id, user.id]
            );
        }

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Team updated successfully",
            data: updated.rows[0]
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("UPDATE TEAM ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update team"
        });
    } finally {
        if (client) client.release();
    }
});

// ========================================
// DELETE: DEACTIVATE TEAM
// ========================================
router.delete("/:teamId", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { teamId } = req.params;

    if (!UUID_REGEX.test(teamId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid team ID"
        });
    }

    try {
        const result = await pool.query(
            `UPDATE marketing_teams
             SET is_active = FALSE
             WHERE id = $1
               AND company_id = $2
               AND is_active = TRUE
             RETURNING *`,
            [teamId, user.company_id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Active team not found"
            });
        }

        return res.status(200).json({
            success: true,
            message: "Team deactivated successfully",
            data: result.rows[0]
        });

    } catch (error) {
        console.error("DEACTIVATE TEAM ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to deactivate team"
        });
    }
});

// ========================================
// POST: ADD MULTIPLE TEAM MEMBERS
// ========================================
router.post("/:teamId/members", async (req, res) => {
    const user = await authenticate(req, res);
    if (!user) return;

    const { teamId } = req.params;
    const { employee_ids } = req.body;

    if (!UUID_REGEX.test(teamId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid team ID"
        });
    }

    if (
        !Array.isArray(employee_ids) ||
        employee_ids.length === 0 ||
        employee_ids.length > 100 ||
        employee_ids.some(
            id => typeof id !== "string" || !UUID_REGEX.test(id)
        )
    ) {
        return res.status(400).json({
            success: false,
            message: "Provide a valid employee_ids array (maximum 100)"
        });
    }

    const uniqueIds = [...new Set(employee_ids)];

    let client;

    try {
        const team = await getCompanyTeam(teamId, user.company_id);

        if (!team) {
            return res.status(404).json({
                success: false,
                message: "Team not found"
            });
        }

        if (!team.is_active) {
            return res.status(400).json({
                success: false,
                message: "Cannot add members to a deactivated team"
            });
        }

        const employees = await getValidEmployees(
            uniqueIds,
            user.company_id
        );

        const validIds = new Set(
            employees.rows.map(employee => employee.id)
        );

        const invalidIds = uniqueIds.filter(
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

        for (const employeeId of uniqueIds) {
            const result = await client.query(
                `INSERT INTO team_members (
                    team_id,
                    employee_id,
                    added_by
                )
                VALUES ($1, $2, $3)
                ON CONFLICT (team_id, employee_id)
                WHERE status = 'ACTIVE'
                DO NOTHING
                RETURNING *`,
                [teamId, employeeId, user.id]
            );

            if (result.rows.length > 0) {
                inserted.push(result.rows[0]);
            }
        }

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Team members added successfully",
            added_count: inserted.length,
            already_member_count: uniqueIds.length - inserted.length,
            data: inserted
        });

    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("ADD TEAM MEMBERS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to add team members"
        });
    } finally {
        if (client) client.release();
    }
});

// ========================================
// DELETE: REMOVE TEAM MEMBER
// ========================================
router.delete(
    "/:teamId/members/:employeeId",
    async (req, res) => {
        const user = await authenticate(req, res);
        if (!user) return;

        const { teamId, employeeId } = req.params;

        if (
            !UUID_REGEX.test(teamId) ||
            !UUID_REGEX.test(employeeId)
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid team or employee ID"
            });
        }

        try {
            const team = await getCompanyTeam(
                teamId,
                user.company_id
            );

            if (!team) {
                return res.status(404).json({
                    success: false,
                    message: "Team not found"
                });
            }

            if (team.team_leader_id === employeeId) {
                return res.status(400).json({
                    success: false,
                    message: "Cannot remove the team leader. Assign a different team leader first."
                });
            }

            const result = await pool.query(
                `UPDATE team_members
                 SET status = 'REMOVED',
                     removed_by = $1,
                     removed_at = NOW()
                 WHERE team_id = $2
                   AND employee_id = $3
                   AND status = 'ACTIVE'
                 RETURNING *`,
                [user.id, teamId, employeeId]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Active team membership not found"
                });
            }

            return res.status(200).json({
                success: true,
                message: "Employee removed from team successfully",
                data: result.rows[0]
            });

        } catch (error) {
            console.error("REMOVE TEAM MEMBER ERROR:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to remove team member"
            });
        }
    }
);

module.exports = router;