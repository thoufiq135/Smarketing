
const express = require("express");
const router = express.Router();

const { pool } = require("../../DB/psql");
const { Userspool } = require("../../DB/usersDB");
const { veriftJWT } = require("../../auth/jwt");
const minioClient = require("../../DB/minio");

const VISIT_BUCKET = "smarketing-visits";

// ============================================
// AUTHENTICATION - INSIDE THIS SAME FILE
// ============================================

async function managementAuth(req, res, next) {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required."
            });
        }

        const decoded = await veriftJWT(authHeader.split(" ")[1]);

        if (!decoded?.id || !decoded?.company_id || !decoded?.role) {
            return res.status(401).json({
                success: false,
                message: "Invalid authentication token."
            });
        }

        const allowedRoles = (
            "SUPER_ADMIN" || ""
        )
            .split(",")
            .map(role => role.trim().toLowerCase())
            .filter(Boolean);

        if (
            allowedRoles.length === 0 ||
            !allowedRoles.includes(String(decoded.role).toLowerCase())
        ) {
            return res.status(403).json({
                success: false,
                message: "Management access required."
            });
        }

        req.user = decoded;
        next();

    } catch (error) {
        console.error("Management authentication:", error.message);

        return res.status(401).json({
            success: false,
            message: "Invalid or expired token."
        });
    }
}
// ============================================
// INDIVIDUAL EMPLOYEE DASHBOARD
// GET /api/management/dashboard/employees/:employeeId
//
// EMPLOYEE: Can access only their own dashboard.
// SUPER_ADMIN: Can access any employee in their company.
// Authentication is handled inside this route.
// ============================================



router.get("/employees/:employeeId", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;

if (!authHeader || !authHeader.startsWith('Bearer ')) {
  return res.status(401).json({
    success: false,
    message: 'Authorization token missing'
  });
}

const token = authHeader.split(' ')[1];

const decoded = await veriftJWT(token);
      


           const companyId = decoded.company_id;
        const employeeId = req.params.employeeId;

        if (!isUUID(employeeId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid employee ID."
            });
        }

        // --------------------------------
        // Employee profile
        // --------------------------------

        const profile = await getEmployeeProfile(
            employeeId,
            companyId
        );

        if (!profile) {
            return res.status(404).json({
                success: false,
                message: "Employee not found."
            });
        }

        // --------------------------------
        // Fetch employee information
        // --------------------------------

        const [
            assignmentStatsResult,
            visitStatsResult,
            reportStatsResult,
            photoStatsResult,
            assignmentsResult,
            visitsResult,
            campaignsResult
        ] = await Promise.all([

            // Assignment statistics
            pool.query(
                `
                SELECT
                    COUNT(*) FILTER (
                        WHERE status <> 'CANCELLED'
                    )::int AS total_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'ASSIGNED'
                    )::int AS pending_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'MISSED'
                    )::int AS missed_assignments,

                    COUNT(DISTINCT campaign_id)::int AS campaigns_worked

                FROM target_assignments

                WHERE company_id = $1
                  AND employee_id = $2
                `,
                [companyId, employeeId]
            ),

            // Visit statistics
            pool.query(
                `
                SELECT
                    COUNT(*)::int AS total_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'PENDING_APPROVAL'
                    )::int AS pending_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'REJECTED'
                    )::int AS rejected_visits,

                    COUNT(*) FILTER (
                        WHERE visit_type = 'UNPLANNED'
                    )::int AS unplanned_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'VERIFIED'
                    )::int AS gps_verified_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'OUTSIDE_RADIUS'
                    )::int AS outside_radius_visits

                FROM target_visits

                WHERE company_id = $1
                  AND employee_id = $2
                `,
                [companyId, employeeId]
            ),

            // Report statistics
            pool.query(
                `
                SELECT
                    COUNT(r.visit_id)::int AS total_reports,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'HIGHLY_INTERESTED'
                    )::int AS highly_interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'INTERESTED'
                    )::int AS interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'MAYBE'
                    )::int AS maybe_interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'NOT_INTERESTED'
                    )::int AS not_interested,

                    COUNT(*) FILTER (
                        WHERE r.followup_required = TRUE
                    )::int AS followups_required,

                    COUNT(*) FILTER (
                        WHERE r.demo_required = TRUE
                    )::int AS demos_required

                FROM target_visits v

                JOIN target_visit_reports r
                    ON r.visit_id = v.id

                WHERE v.company_id = $1
                  AND v.employee_id = $2
                `,
                [companyId, employeeId]
            ),

            // Photo statistics
            pool.query(
                `
                SELECT COUNT(img.id)::int AS photos_uploaded

                FROM target_visits v

                LEFT JOIN target_visit_images img
                    ON img.visit_id = v.id

                WHERE v.company_id = $1
                  AND v.employee_id = $2
                `,
                [companyId, employeeId]
            ),

            // --------------------------------
            // Employee assignments and targets
            // --------------------------------

            pool.query(
                `
                SELECT
                    a.id AS assignment_id,
                    a.scheduled_date,
                    a.planned_start_time,
                    a.planned_end_time,
                    a.scheduled_order,
                    a.status AS assignment_status,
                    a.instructions,
                    a.created_at AS assigned_at,

                    t.id AS target_id,
                    t.target_name,
                    t.address,
                    t.latitude,
                    t.longitude,
                    t.approval_status AS target_approval_status,
                    t.created_source,

                    c.id AS campaign_id,
                    c.name AS campaign_name,
                    c.product_name,

                    city.city_name,

                    COALESCE(
                        (
                            SELECT json_agg(
                                json_build_object(
                                    'id', tc.id,
                                    'contact_name', tc.contact_name,
                                    'designation', tc.designation,
                                    'phone', tc.phone,
                                    'email', tc.email,
                                    'is_primary', tc.is_primary
                                )
                            )
                            FROM target_contacts tc
                            WHERE tc.target_id = t.id
                        ),
                        '[]'::json
                    ) AS contacts

                FROM target_assignments a

                JOIN targets t
                    ON t.id = a.target_id
                   AND t.company_id = a.company_id

                JOIN campaigns c
                    ON c.id = a.campaign_id
                   AND c.company_id = a.company_id

                LEFT JOIN cities city
                    ON city.id = t.city_id

                WHERE a.company_id = $1
                  AND a.employee_id = $2

                ORDER BY
                    a.scheduled_date DESC,
                    a.created_at DESC

                LIMIT 200
                `,
                [companyId, employeeId]
            ),

            // --------------------------------
            // Employee visits and reports
            // --------------------------------

            pool.query(
                `
                SELECT
                    v.id AS visit_id,
                    v.assignment_id,
                    v.target_id,
                    v.employee_id,

                    v.visit_type,
                    v.status AS visit_status,
                    v.verification_status,

                    v.captured_latitude,
                    v.captured_longitude,
                    v.gps_accuracy_meters,
                    v.distance_from_target_meters,

                    v.location_captured_at,
                    v.started_at,
                    v.completed_at,
                    v.created_at,

                    t.target_name,
                    t.address,
                    t.latitude AS target_latitude,
                    t.longitude AS target_longitude,
                    t.approval_status AS target_approval_status,
                    t.created_source,

                    city.city_name,

                    c.id AS campaign_id,
                    c.name AS campaign_name,
                    c.product_name,

                    r.interest_level,
                    r.marketing_rating,
                    r.contact_person_met,
                    r.existing_solution,
                    r.discussion_details,
                    r.employee_remarks,
                    r.demo_required,
                    r.followup_required,
                    r.followup_date,
                    r.submitted_at AS report_submitted_at,

                    COALESCE(
                        (
                            SELECT json_agg(
                                json_build_object(
                                    'id', tc.id,
                                    'contact_name', tc.contact_name,
                                    'designation', tc.designation,
                                    'phone', tc.phone,
                                    'email', tc.email,
                                    'is_primary', tc.is_primary
                                )
                            )
                            FROM target_contacts tc
                            WHERE tc.target_id = t.id
                        ),
                        '[]'::json
                    ) AS contacts

                FROM target_visits v

                JOIN targets t
                    ON t.id = v.target_id
                   AND t.company_id = v.company_id

                LEFT JOIN cities city
                    ON city.id = t.city_id

                LEFT JOIN target_assignments actual_assignment
                    ON actual_assignment.id = v.assignment_id
                   AND actual_assignment.company_id = v.company_id

                -- Important:
                -- Unplanned visits have assignment_id NULL.
                -- Find their campaign through target_id + employee_id.

                LEFT JOIN LATERAL (
                    SELECT ta.campaign_id
                    FROM target_assignments ta

                    WHERE ta.company_id = v.company_id
                      AND ta.target_id = v.target_id
                      AND ta.employee_id = v.employee_id

                    ORDER BY ta.created_at DESC

                    LIMIT 1
                ) unplanned_assignment ON TRUE

                LEFT JOIN campaigns c
                    ON c.id = COALESCE(
                        actual_assignment.campaign_id,
                        unplanned_assignment.campaign_id
                    )
                   AND c.company_id = v.company_id

                LEFT JOIN target_visit_reports r
                    ON r.visit_id = v.id

                WHERE v.company_id = $1
                  AND v.employee_id = $2

                ORDER BY v.created_at DESC

                LIMIT 200
                `,
                [companyId, employeeId]
            ),

            // --------------------------------
            // Employee campaigns
            // --------------------------------

            pool.query(
                `
                SELECT
                    c.id,
                    c.name,
                    c.product_name,
                    c.status,
                    c.start_date,
                    c.end_date,

                    COUNT(DISTINCT a.id)::int AS total_assignments,

                    COUNT(DISTINCT a.id) FILTER (
                        WHERE a.status = 'COMPLETED'
                    )::int AS completed_assignments

                FROM target_assignments a

                JOIN campaigns c
                    ON c.id = a.campaign_id
                   AND c.company_id = a.company_id

                WHERE a.company_id = $1
                  AND a.employee_id = $2

                GROUP BY c.id

                ORDER BY c.created_at DESC
                `,
                [companyId, employeeId]
            )
        ]);

        // --------------------------------
        // Fetch visit photos
        // --------------------------------

        const visitIds = visitsResult.rows.map(
            visit => visit.visit_id
        );

        let images = [];

        if (visitIds.length > 0) {
            const imageResult = await pool.query(
                `
                SELECT
                    id,
                    visit_id,
                    object_key,
                    bucket_name,
                    original_filename,
                    content_type,
                    file_size,
                    image_category,
                    uploaded_at

                FROM target_visit_images

                WHERE visit_id = ANY($1::uuid[])

                ORDER BY uploaded_at DESC
                `,
                [visitIds]
            );

            images = await addSignedImageUrls(
                imageResult.rows
            );
        }

        // --------------------------------
        // Group photos by visit
        // --------------------------------

        const imagesByVisit = new Map();

        for (const image of images) {
            if (!imagesByVisit.has(image.visit_id)) {
                imagesByVisit.set(image.visit_id, []);
            }

            imagesByVisit.get(image.visit_id).push(image);
        }

        const visits = visitsResult.rows.map(visit => ({
            ...visit,
            images: imagesByVisit.get(visit.visit_id) || []
        }));

        // --------------------------------
        // Performance calculations
        // --------------------------------

        const assignment = assignmentStatsResult.rows[0];

        const completionPercentage =
            assignment.total_assignments > 0
                ? Number(
                    (
                        assignment.completed_assignments /
                        assignment.total_assignments *
                        100
                    ).toFixed(2)
                )
                : 0;

        return res.status(200).json({
            success: true,

            employee: profile,

            performance: {
                ...assignment,
                ...visitStatsResult.rows[0],
                ...reportStatsResult.rows[0],
                ...photoStatsResult.rows[0],

                assignment_completion_percentage:
                    completionPercentage
            },

            campaigns: campaignsResult.rows,

            assignments: assignmentsResult.rows,

            visits,

            total_photos: images.length
        });

    } catch (error) {
        console.error(
            "Individual employee details error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to fetch employee details."
        });
    }
});


router.use(managementAuth);

// ============================================
// HELPERS
// ============================================

function isUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getEmployeeProfile(employeeId, companyId) {
    const result = await Userspool.query(
        `
        SELECT
            u.id,
            u.full_name,
            u.employee_code,
            u.email,
            u.phone,
            u.profile_image,
            u.job_title,
            u.is_active,
            d.name AS department_name

        FROM users u

        LEFT JOIN departments d
            ON d.id = u.department_id
           AND d.company_id = u.company_id

        WHERE u.id = $1
          AND u.company_id = $2
          AND u.deleted_at IS NULL

        LIMIT 1
        `,
        [employeeId, companyId]
    );

    return result.rows[0] || null;
}

async function addSignedImageUrls(images) {
    return Promise.all(
        images.map(async image => {
            try {
                const imageUrl = await minioClient.presignedGetObject(
                    image.bucket_name || VISIT_BUCKET,
                    image.object_key,
                    15 * 60
                );

                return {
                    ...image,
                    image_url: imageUrl
                };

            } catch (error) {
                console.error("Image URL error:", error.message);

                return {
                    ...image,
                    image_url: null
                };
            }
        })
    );
}

// ============================================
// 1. MANAGEMENT DASHBOARD OVERVIEW
// GET /api/management/dashboard/overview
// ============================================


router.get("/overview", async (req, res) => {
    try {
        const companyId = req.user.company_id;

        const [
            campaignResult,
            assignmentResult,
            visitResult,
            employeeResult,
            targetResult
        ] = await Promise.all([

            // Campaign statistics
            pool.query(
                `
                SELECT
                    COUNT(*)::int AS total_campaigns,

                    COUNT(*) FILTER (
                        WHERE status = 'ACTIVE'
                    )::int AS active_campaigns,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_campaigns,

                    COUNT(*) FILTER (
                        WHERE status = 'PAUSED'
                    )::int AS paused_campaigns

                FROM campaigns
                WHERE company_id = $1
                `,
                [companyId]
            ),

            // Assignment statistics
            pool.query(
                `
                SELECT
                    COUNT(*) FILTER (
                        WHERE status <> 'CANCELLED'
                    )::int AS total_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'ASSIGNED'
                    )::int AS assigned,

                    COUNT(*) FILTER (
                        WHERE status = 'IN_PROGRESS'
                    )::int AS in_progress,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed,

                    COUNT(*) FILTER (
                        WHERE status = 'MISSED'
                    )::int AS missed,

                    COUNT(*) FILTER (
                        WHERE status = 'CANCELLED'
                    )::int AS cancelled

                FROM target_assignments
                WHERE company_id = $1
                `,
                [companyId]
            ),

            // Visit statistics
            pool.query(
                `
                SELECT
                    COUNT(*)::int AS total_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'PENDING_APPROVAL'
                    )::int AS pending_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'REJECTED'
                    )::int AS rejected_visits,

                    COUNT(*) FILTER (
                        WHERE visit_type = 'UNPLANNED'
                    )::int AS unplanned_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'VERIFIED'
                    )::int AS gps_verified_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'OUTSIDE_RADIUS'
                    )::int AS outside_radius_visits

                FROM target_visits
                WHERE company_id = $1
                `,
                [companyId]
            ),

            // Employee statistics
            // Includes campaign city allocations,
            // target assignments and actual visits.
            pool.query(
                `
                SELECT
                    COUNT(DISTINCT employee_id)::int AS total_employees
                FROM (

                    SELECT cce.employee_id
                    FROM campaign_city_employees cce

                    JOIN campaign_cities cc
                        ON cc.id = cce.campaign_city_id

                    JOIN campaigns c
                        ON c.id = cc.campaign_id

                    WHERE c.company_id = $1
                      AND cce.status = 'ACTIVE'

                    UNION

                    SELECT employee_id
                    FROM target_assignments
                    WHERE company_id = $1

                    UNION

                    SELECT employee_id
                    FROM target_visits
                    WHERE company_id = $1

                ) employees
                `,
                [companyId]
            ),

            // Active target statistics
            pool.query(
                `
                SELECT
                    COUNT(*)::int AS total_targets
                FROM targets
                WHERE company_id = $1
                  AND is_active = TRUE
                `,
                [companyId]
            )
        ]);

        // Campaign-wise statistics
        const campaignsResult = await pool.query(
            `
            SELECT
                c.id,
                c.name,
                c.product_name,
                c.start_date,
                c.end_date,
                c.status,

                COUNT(DISTINCT a.id) FILTER (
                    WHERE a.status <> 'CANCELLED'
                )::int AS total_assignments,

                COUNT(DISTINCT a.id) FILTER (
                    WHERE a.status = 'COMPLETED'
                )::int AS completed_assignments,

                COUNT(DISTINCT v.id)::int AS total_visits,

                COUNT(DISTINCT v.id) FILTER (
                    WHERE v.status = 'COMPLETED'
                )::int AS completed_visits

            FROM campaigns c

            LEFT JOIN target_assignments a
                ON a.campaign_id = c.id
               AND a.company_id = c.company_id

            LEFT JOIN target_visits v
                ON v.assignment_id = a.id
               AND v.company_id = c.company_id

            WHERE c.company_id = $1

            GROUP BY c.id

            ORDER BY c.created_at DESC
            `,
            [companyId]
        );

        return res.status(200).json({
            success: true,

            overview: {
                total_employees: employeeResult.rows[0].total_employees,
                total_targets: targetResult.rows[0].total_targets,
                campaigns: campaignResult.rows[0],
                assignments: assignmentResult.rows[0],
                visits: visitResult.rows[0]
            },

            campaigns: campaignsResult.rows
        });

    } catch (error) {
        console.error("Dashboard overview error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load dashboard."
        });
    }
});


// ============================================
// 2. ALL EMPLOYEES PERFORMANCE
// GET /api/management/dashboard/employees
// ============================================


router.get("/employees", async (req, res) => {
    try {
        const companyId = req.user.company_id;

        const page = Math.max(parseInt(req.query.page) || 1, 1);
        const limit = Math.min(
            Math.max(parseInt(req.query.limit) || 20, 1),
            100
        );

        const offset = (page - 1) * limit;

        const performanceResult = await pool.query(
            `
            WITH employee_list AS (

                -- Employees allocated to campaign cities
                SELECT cce.employee_id
                FROM campaign_city_employees cce

                JOIN campaign_cities cc
                    ON cc.id = cce.campaign_city_id

                JOIN campaigns c
                    ON c.id = cc.campaign_id

                WHERE c.company_id = $1
                  AND cce.status = 'ACTIVE'

                UNION

                -- Employees with target assignments
                SELECT employee_id
                FROM target_assignments
                WHERE company_id = $1

                UNION

                -- Employees with actual visits
                SELECT employee_id
                FROM target_visits
                WHERE company_id = $1
            ),

            assignment_stats AS (
                SELECT
                    employee_id,

                    COUNT(*) FILTER (
                        WHERE status <> 'CANCELLED'
                    )::int AS total_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'MISSED'
                    )::int AS missed_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'ASSIGNED'
                    )::int AS pending_assignments

                FROM target_assignments
                WHERE company_id = $1
                GROUP BY employee_id
            ),

            visit_stats AS (
                SELECT
                    employee_id,

                    COUNT(*)::int AS total_visits,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS completed_visits,

                    COUNT(*) FILTER (
                        WHERE visit_type = 'UNPLANNED'
                    )::int AS unplanned_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'VERIFIED'
                    )::int AS gps_verified_visits,

                    COUNT(*) FILTER (
                        WHERE verification_status = 'OUTSIDE_RADIUS'
                    )::int AS outside_radius_visits

                FROM target_visits
                WHERE company_id = $1
                GROUP BY employee_id
            ),

            report_stats AS (
                SELECT
                    v.employee_id,

                    COUNT(r.visit_id)::int AS reports_submitted,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'HIGHLY_INTERESTED'
                    )::int AS highly_interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'INTERESTED'
                    )::int AS interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'MAYBE'
                    )::int AS maybe_interested,

                    COUNT(*) FILTER (
                        WHERE r.interest_level = 'NOT_INTERESTED'
                    )::int AS not_interested,

                    COUNT(*) FILTER (
                        WHERE r.followup_required = TRUE
                    )::int AS followups_required,

                    COUNT(*) FILTER (
                        WHERE r.demo_required = TRUE
                    )::int AS demos_required

                FROM target_visits v

                JOIN target_visit_reports r
                    ON r.visit_id = v.id

                WHERE v.company_id = $1

                GROUP BY v.employee_id
            ),

            photo_stats AS (
                SELECT
                    v.employee_id,
                    COUNT(img.id)::int AS photos_uploaded

                FROM target_visits v

                LEFT JOIN target_visit_images img
                    ON img.visit_id = v.id

                WHERE v.company_id = $1

                GROUP BY v.employee_id
            )

            SELECT
                e.employee_id,

                COALESCE(a.total_assignments, 0)::int AS total_assignments,
                COALESCE(a.completed_assignments, 0)::int AS completed_assignments,
                COALESCE(a.missed_assignments, 0)::int AS missed_assignments,
                COALESCE(a.pending_assignments, 0)::int AS pending_assignments,

                COALESCE(v.total_visits, 0)::int AS total_visits,
                COALESCE(v.completed_visits, 0)::int AS completed_visits,
                COALESCE(v.unplanned_visits, 0)::int AS unplanned_visits,
                COALESCE(v.gps_verified_visits, 0)::int AS gps_verified_visits,
                COALESCE(v.outside_radius_visits, 0)::int AS outside_radius_visits,

                COALESCE(r.reports_submitted, 0)::int AS reports_submitted,
                COALESCE(r.highly_interested, 0)::int AS highly_interested,
                COALESCE(r.interested, 0)::int AS interested,
                COALESCE(r.maybe_interested, 0)::int AS maybe_interested,
                COALESCE(r.not_interested, 0)::int AS not_interested,
                COALESCE(r.followups_required, 0)::int AS followups_required,
                COALESCE(r.demos_required, 0)::int AS demos_required,

                COALESCE(p.photos_uploaded, 0)::int AS photos_uploaded,

                CASE
                    WHEN COALESCE(a.total_assignments, 0) = 0 THEN 0
                    ELSE ROUND(
                        (
                            COALESCE(a.completed_assignments, 0)::numeric /
                            a.total_assignments
                        ) * 100,
                        2
                    )
                END AS assignment_completion_percentage

            FROM employee_list e

            LEFT JOIN assignment_stats a
                ON a.employee_id = e.employee_id

            LEFT JOIN visit_stats v
                ON v.employee_id = e.employee_id

            LEFT JOIN report_stats r
                ON r.employee_id = e.employee_id

            LEFT JOIN photo_stats p
                ON p.employee_id = e.employee_id

            ORDER BY completed_visits DESC, total_visits DESC

            LIMIT $2 OFFSET $3
            `,
            [companyId, limit, offset]
        );

        // Extract employee IDs
        const employeeIds = performanceResult.rows.map(
            item => item.employee_id
        );

        let profiles = [];

        // Fetch employee profiles from HRM database
        if (employeeIds.length > 0) {
            const profileResult = await Userspool.query(
                `
                SELECT
                    u.id,
                    u.full_name,
                    u.employee_code,
                    u.email,
                    u.phone,
                    u.profile_image,
                    u.job_title,
                    u.is_active,
                    d.name AS department_name

                FROM users u

                LEFT JOIN departments d
                    ON d.id = u.department_id
                   AND d.company_id = u.company_id

                WHERE u.company_id = $1
                  AND u.id = ANY($2::uuid[])
                  AND u.deleted_at IS NULL
                `,
                [companyId, employeeIds]
            );

            profiles = profileResult.rows;
        }

        // Map HRM profiles
        const profileMap = new Map(
            profiles.map(profile => [profile.id, profile])
        );

        // Combine profile and performance data
        const employees = performanceResult.rows.map(performance => ({
            employee: profileMap.get(performance.employee_id) || {
                id: performance.employee_id,
                full_name: "Employee record unavailable"
            },
            performance
        }));

        // Correct total count for pagination
        const countResult = await pool.query(
            `
            SELECT COUNT(*)::int AS total
            FROM (

                SELECT cce.employee_id
                FROM campaign_city_employees cce

                JOIN campaign_cities cc
                    ON cc.id = cce.campaign_city_id

                JOIN campaigns c
                    ON c.id = cc.campaign_id

                WHERE c.company_id = $1
                  AND cce.status = 'ACTIVE'

                UNION

                SELECT employee_id
                FROM target_assignments
                WHERE company_id = $1

                UNION

                SELECT employee_id
                FROM target_visits
                WHERE company_id = $1

            ) employees
            `,
            [companyId]
        );

        const total = countResult.rows[0].total;

        return res.status(200).json({
            success: true,

            pagination: {
                total,
                page,
                limit,
                total_pages: Math.ceil(total / limit)
            },

            employees
        });

    } catch (error) {
        console.error("Employee performance error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch employee performance."
        });
    }
});





// ============================================
// 4. INDIVIDUAL VISIT DETAILS WITH PHOTOS
// GET /api/management/dashboard/visits/:visitId
// ============================================

router.get("/visits/:visitId", async (req, res) => {
    try {
        const companyId = req.user.company_id;
        const visitId = req.params.visitId;

        if (!isUUID(visitId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid visit ID."
            });
        }

        const visitResult = await pool.query(
            `
            SELECT
                v.id AS visit_id,
                v.company_id,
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

                t.target_name,
                t.address,
                t.latitude AS target_latitude,
                t.longitude AS target_longitude,
                t.allowed_radius,
                t.approval_status AS target_approval_status,

                c.id AS campaign_id,
                c.name AS campaign_name,

                r.interest_level,
                r.marketing_rating,
                r.contact_person_met,
                r.existing_solution,
                r.discussion_details,
                r.employee_remarks,
                r.demo_required,
                r.followup_required,
                r.followup_date,
                r.submitted_at AS report_submitted_at

            FROM target_visits v

            JOIN targets t
                ON t.id = v.target_id
               AND t.company_id = v.company_id

            LEFT JOIN target_assignments a
                ON a.id = v.assignment_id
               AND a.company_id = v.company_id

            LEFT JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = v.company_id

            LEFT JOIN target_visit_reports r
                ON r.visit_id = v.id

            WHERE v.id = $1
              AND v.company_id = $2

            LIMIT 1
            `,
            [visitId, companyId]
        );

        if (visitResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Visit not found."
            });
        }

        const visit = visitResult.rows[0];

        const [employee, imagesResult, contactsResult] =
            await Promise.all([

                getEmployeeProfile(
                    visit.employee_id,
                    companyId
                ),

                pool.query(
                    `
                    SELECT
                        id,
                        visit_id,
                        object_key,
                        bucket_name,
                        original_filename,
                        content_type,
                        file_size,
                        image_category,
                        uploaded_at

                    FROM target_visit_images

                    WHERE visit_id = $1

                    ORDER BY uploaded_at DESC
                    `,
                    [visitId]
                ),

                pool.query(
                    `
                    SELECT
                        id,
                        contact_name,
                        designation,
                        phone,
                        email,
                        is_primary

                    FROM target_contacts

                    WHERE target_id = $1

                    ORDER BY is_primary DESC, created_at DESC
                    `,
                    [visit.target_id]
                )
            ]);

        const images = await addSignedImageUrls(
            imagesResult.rows
        );

        return res.status(200).json({
            success: true,

            visit,

            employee,

            target_contacts: contactsResult.rows,

            images,

            image_count: images.length
        });

    } catch (error) {
        console.error("Visit details error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch visit details."
        });
    }
});

module.exports = router;
