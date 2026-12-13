// routes/employee/employee.js

const express = require("express");
const router = express.Router();
const multer = require("multer");
const crypto = require("crypto");
const minioClient = require("../../DB/minio");
const { pool } = require("../../DB/psql");
const { veriftJWT } = require("../../auth/jwt");
// ============================================
// EMPLOYEE JWT AUTHENTICATION
// ============================================

async function employeeAuth(req, res, next) {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token required."
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = await veriftJWT(token);

        if (!decoded?.id || !decoded?.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid employee token."
            });
        }

        req.user = decoded;

        next();

    } catch (error) {
        console.error("Employee JWT Error:", error);

        return res.status(401).json({
            success: false,
            message: "Invalid or expired token."
        });
    }
}


// ============================================
// UUID VALIDATION
// ============================================

function isUUID(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}


// ============================================
// MINIO SIGNED IMAGE URL GENERATOR
// ============================================

async function addSignedImageUrls(images) {
    return Promise.all(
        images.map(async (image) => {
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
                console.error(
                    "MinIO Image URL Error:",
                    error.message
                );

                return {
                    ...image,
                    image_url: null
                };
            }
        })
    );
}
// ============================================
// AUTHENTICATION MIDDLEWARE
// ============================================
// ============================================
// VISIT PHOTO UPLOAD CONFIGURATION
// ============================================

const VISIT_BUCKET = "smarketing-visits";

const MAX_PHOTO_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_PHOTOS = 5;

const allowedImageTypes = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
};

const visitPhotoUpload = multer({
    storage: multer.memoryStorage(),

    limits: {
        fileSize: MAX_PHOTO_SIZE,
        files: MAX_PHOTOS
    },

    fileFilter: (req, file, cb) => {
        if (!allowedImageTypes[file.mimetype]) {
            return cb(
                new Error("Only JPEG, PNG and WEBP images are allowed.")
            );
        }

        cb(null, true);
    }
});

// Validate actual image file signatures.
function validateImageBuffer(buffer, mimetype) {
    if (!buffer || buffer.length < 12) return false;

    if (mimetype === "image/jpeg") {
        return (
            buffer[0] === 0xff &&
            buffer[1] === 0xd8 &&
            buffer[2] === 0xff
        );
    }

    if (mimetype === "image/png") {
        return buffer.subarray(0, 8).equals(
            Buffer.from([
                0x89, 0x50, 0x4e, 0x47,
                0x0d, 0x0a, 0x1a, 0x0a
            ])
        );
    }

    if (mimetype === "image/webp") {
        return (
            buffer.toString("ascii", 0, 4) === "RIFF" &&
            buffer.toString("ascii", 8, 12) === "WEBP"
        );
    }

    return false;
}

function handleVisitPhotoUpload(req, res, next) {
    visitPhotoUpload.array("photos", MAX_PHOTOS)(req, res, (error) => {
        if (error) {
            return res.status(400).json({
                success: false,
                message: error.message
            });
        }

        next();
    });
}
// ============================================
// UPLOAD VISIT PHOTOS
// POST /api/employee/visits/:visitId/images
// ============================================

router.post(
    "/visits/:visitId/images",
    handleVisitPhotoUpload,
    async (req, res) => {
        const client = await pool.connect();

        const uploadedObjects = [];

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
        const employeeId = decoded.id;

if (!employeeId) {
  return res.status(400).json({
    success: false,
    message: "employee_id is required"
  });
}
           const companyId = decoded.company_id;

            const visitId = req.params.visitId;

            const files = req.files || [];

            if (files.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: "Please select at least one photo."
                });
            }

            const allowedCategories = [
                "TARGET",
                "MEETING",
                "BROCHURE",
                "OTHER"
            ];

            const imageCategory = (
                req.body.image_category || "TARGET"
            ).toUpperCase();

            if (!allowedCategories.includes(imageCategory)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid image category."
                });
            }

            // Verify the actual file content.
            for (const file of files) {
                if (!validateImageBuffer(file.buffer, file.mimetype)) {
                    return res.status(400).json({
                        success: false,
                        message: `Invalid image file: ${file.originalname}`
                    });
                }
            }

            // Check bucket.
            const bucketExists = await minioClient.bucketExists(
                VISIT_BUCKET
            );

            if (!bucketExists) {
                await minioClient.makeBucket(
                    VISIT_BUCKET,
                    "us-east-1"
                );
            }

            await client.query("BEGIN");

            // Verify visit belongs to this employee and company.
            const visitResult = await client.query(
                `
                SELECT
                    id,
                    status,
                    visit_type
                FROM target_visits
                WHERE id = $1
                  AND company_id = $2
                  AND employee_id = $3
                FOR UPDATE
                `,
                [visitId, companyId, employeeId]
            );

            if (visitResult.rows.length === 0) {
                await client.query("ROLLBACK");

                return res.status(404).json({
                    success: false,
                    message: "Visit not found."
                });
            }

            const visit = visitResult.rows[0];

            if (
                visit.status === "CANCELLED" ||
                visit.status === "REJECTED"
            ) {
                await client.query("ROLLBACK");

                return res.status(400).json({
                    success: false,
                    message: "Photos cannot be uploaded for this visit."
                });
            }

            const savedImages = [];

            for (const file of files) {
                const extension = allowedImageTypes[file.mimetype];

                const objectKey =
                    `visits/${companyId}/${visitId}/${crypto.randomUUID()}.${extension}`;

                // Upload to MinIO.
                await minioClient.putObject(
                    VISIT_BUCKET,
                    objectKey,
                    file.buffer,
                    file.size,
                    {
                        "Content-Type": file.mimetype
                    }
                );

                uploadedObjects.push(objectKey);

                // Save image metadata in PostgreSQL.
                const imageResult = await client.query(
                    `
                    INSERT INTO target_visit_images (
                        visit_id,
                        object_key,
                        bucket_name,
                        original_filename,
                        content_type,
                        file_size,
                        image_category,
                        uploaded_by
                    )
                    VALUES (
                        $1, $2, $3, $4,
                        $5, $6, $7, $8
                    )
                    RETURNING
                        id,
                        visit_id,
                        object_key,
                        bucket_name,
                        original_filename,
                        content_type,
                        file_size,
                        image_category,
                        uploaded_at
                    `,
                    [
                        visitId,
                        objectKey,
                        VISIT_BUCKET,
                        file.originalname,
                        file.mimetype,
                        file.size,
                        imageCategory,
                        employeeId
                    ]
                );

                savedImages.push(imageResult.rows[0]);
            }

            await client.query("COMMIT");

            return res.status(201).json({
                success: true,
                message: "Visit photos uploaded successfully.",
                visit_id: visitId,
                uploaded_count: savedImages.length,
                images: savedImages
            });

        } catch (error) {
            try {
                await client.query("ROLLBACK");
            } catch (_) {}

            // Clean up MinIO files if database insertion fails.
            for (const objectKey of uploadedObjects) {
                try {
                    await minioClient.removeObject(
                        VISIT_BUCKET,
                        objectKey
                    );
                } catch (cleanupError) {
                    console.error(
                        "MinIO cleanup error:",
                        cleanupError.message
                    );
                }
            }

            console.error("Visit photo upload error:", error);

            return res.status(500).json({
                success: false,
                message: "Failed to upload visit photos."
            });

        } finally {
            client.release();
        }
    }
);
// ============================================
// GET VISIT PHOTOS
// GET /api/employee/visits/:visitId/images
// ============================================

router.get("/visits/:visitId/images", async (req, res) => {
    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;
        const visitId = req.params.visitId;

        // Verify ownership.
        const visitResult = await pool.query(
            `
            SELECT id
            FROM target_visits
            WHERE id = $1
              AND company_id = $2
              AND employee_id = $3
            `,
            [visitId, companyId, employeeId]
        );

        if (visitResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Visit not found."
            });
        }

        const imagesResult = await pool.query(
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
        );

        const images = await Promise.all(
            imagesResult.rows.map(async (image) => {
                const imageUrl = await minioClient.presignedGetObject(
                    image.bucket_name,
                    image.object_key,
                    15 * 60
                );

                return {
                    ...image,
                    image_url: imageUrl
                };
            })
        );

        return res.status(200).json({
            success: true,
            visit_id: visitId,
            total: images.length,
            images
        });

    } catch (error) {
        console.error("Get visit photos error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to retrieve visit photos."
        });
    }
});
async function employeeAuth(req, res, next) {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authorization token is required."
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = await veriftJWT(token);

        if (!decoded || !decoded.id || !decoded.company_id) {
            return res.status(401).json({
                success: false,
                message: "Invalid authentication token."
            });
        }

        req.user = decoded;
        next();

    } catch (error) {
        console.error("Employee authentication error:", error.message);

        return res.status(401).json({
            success: false,
            message: "Invalid or expired token."
        });
    }
}
// ============================================
// VISIT HELPERS
// ============================================

function isValidCoordinate(lat, lng) {
    return (
        Number.isFinite(Number(lat)) &&
        Number.isFinite(Number(lng)) &&
        Number(lat) >= -90 &&
        Number(lat) <= 90 &&
        Number(lng) >= -180 &&
        Number(lng) <= 180
    );
}

function calculateDistanceMeters(lat1, lon1, lat2, lon2) {
    const earthRadius = 6371000;

    const toRadians = value => value * Math.PI / 180;

    const dLat = toRadians(lat2 - lat1);
    const dLon = toRadians(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
        Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) ** 2;

    return earthRadius * 2 * Math.atan2(
        Math.sqrt(a),
        Math.sqrt(1 - a)
    );
}

const allowedInterestLevels = [
    "HIGHLY_INTERESTED",
    "INTERESTED",
    "MAYBE",
    "NOT_INTERESTED"
];

function validateVisitReport(report) {
    if (!report || typeof report !== "object" || Array.isArray(report)) {
        return "Visit report is required.";
    }

    if (!allowedInterestLevels.includes(report.interest_level)) {
        return "Invalid interest level.";
    }

    if (
        report.marketing_rating !== undefined &&
        report.marketing_rating !== null &&
        (
            !Number.isInteger(Number(report.marketing_rating)) ||
            Number(report.marketing_rating) < 1 ||
            Number(report.marketing_rating) > 5
        )
    ) {
        return "Marketing rating must be between 1 and 5.";
    }

    if (
        report.contact_person_met !== undefined &&
        report.contact_person_met !== null &&
        typeof report.contact_person_met !== "boolean"
    ) {
        return "contact_person_met must be true or false.";
    }

    if (
        report.demo_required !== undefined &&
        report.demo_required !== null &&
        typeof report.demo_required !== "boolean"
    ) {
        return "demo_required must be true or false.";
    }

    if (
        report.followup_required !== undefined &&
        report.followup_required !== null &&
        typeof report.followup_required !== "boolean"
    ) {
        return "followup_required must be true or false.";
    }

    if (
        report.followup_required === true &&
        !report.followup_date
    ) {
        return "Follow-up date is required when follow-up is needed.";
    }

    return null;
}

async function insertVisitReport(client, visitId, report) {
    await client.query(
        `
        INSERT INTO target_visit_reports (
            visit_id,
            interest_level,
            marketing_rating,
            contact_person_met,
            existing_solution,
            discussion_details,
            employee_remarks,
            demo_required,
            followup_required,
            followup_date,
            submitted_at
        )
        VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10, NOW()
        )
        `,
        [
            visitId,
            report.interest_level,
            report.marketing_rating ?? null,
            report.contact_person_met ?? null,
            report.existing_solution ?? null,
            report.discussion_details ?? null,
            report.employee_remarks ?? null,
            report.demo_required ?? false,
            report.followup_required ?? false,
            report.followup_required ? report.followup_date : null
        ]
    );
}
// Apply authentication to all employee routes.
router.use(employeeAuth);

// ============================================
// HELPER: GET TODAY'S DATE IN IST
// ============================================

function getTodayIST() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

// ============================================
// 1. EMPLOYEE DASHBOARD
// GET /api/employee/dashboard
// ============================================

router.get("/dashboard", async (req, res) => {
    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;
        const today = getTodayIST();

        const [summaryResult, recentResult] = await Promise.all([

            // Assignment summary
            pool.query(
                `
                SELECT
                    COUNT(*) FILTER (
                        WHERE scheduled_date = $3::date
                        AND status NOT IN ('CANCELLED', 'MISSED')
                    )::int AS today_assignments,

                    COUNT(*) FILTER (
                        WHERE scheduled_date = $3::date
                        AND status = 'COMPLETED'
                    )::int AS today_completed,

                    COUNT(*) FILTER (
                        WHERE scheduled_date = $3::date
                        AND status IN ('ASSIGNED', 'IN_PROGRESS')
                    )::int AS today_pending,

                    COUNT(*) FILTER (
                        WHERE scheduled_date > $3::date
                        AND status IN ('ASSIGNED', 'IN_PROGRESS')
                    )::int AS upcoming_assignments,

                    COUNT(*) FILTER (
                        WHERE status = 'COMPLETED'
                    )::int AS total_completed

                FROM target_assignments
                WHERE company_id = $1
                  AND employee_id = $2
                `,
                [companyId, employeeId, today]
            ),

            // Recent assignments
            pool.query(
                `
                SELECT
                    a.id AS assignment_id,
                    a.scheduled_date,
                    a.planned_start_time,
                    a.planned_end_time,
                    a.status,
                    a.instructions,

                    t.id AS target_id,
                    t.target_name,
                    t.address,

                    city.city_name,
                    city.state_name,

                    c.id AS campaign_id,
                    c.name AS campaign_name,

                    tc.category_name

                FROM target_assignments a

                JOIN targets t
                    ON t.id = a.target_id
                   AND t.company_id = a.company_id

                LEFT JOIN cities city
                    ON city.id = t.city_id

                JOIN campaigns c
                    ON c.id = a.campaign_id
                   AND c.company_id = a.company_id

                LEFT JOIN target_categories tc
                    ON tc.id = t.category_id

                WHERE a.company_id = $1
                  AND a.employee_id = $2

                ORDER BY
                    a.scheduled_date DESC,
                    a.planned_start_time ASC NULLS LAST

                LIMIT 5
                `,
                [companyId, employeeId]
            )
        ]);

        return res.status(200).json({
            success: true,
            date: today,
            summary: summaryResult.rows[0],
            recent_assignments: recentResult.rows
        });

    } catch (error) {
        console.error("Employee dashboard error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load employee dashboard."
        });
    }
});

// ============================================
// 2. GET MY ASSIGNMENTS
// GET /api/employee/assignments
//
// Optional query parameters:
// ?date=2026-12-11
// ?from_date=2026-12-01
// ?to_date=2026-12-31
// ?status=ASSIGNED
// ?page=1&limit=10
// ============================================

router.get("/assignments", async (req, res) => {
    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;

        const {
            date,
            from_date,
            to_date,
            status,
            page = 1,
            limit = 10
        } = req.query;

        const currentPage = Math.max(parseInt(page) || 1, 1);
        const pageLimit = Math.min(Math.max(parseInt(limit) || 10, 1), 100);
        const offset = (currentPage - 1) * pageLimit;

        const conditions = [
            "a.company_id = $1",
            "a.employee_id = $2"
        ];

        const values = [companyId, employeeId];

        if (date) {
            values.push(date);
            conditions.push(`a.scheduled_date = $${values.length}::date`);
        }

        if (from_date) {
            values.push(from_date);
            conditions.push(`a.scheduled_date >= $${values.length}::date`);
        }

        if (to_date) {
            values.push(to_date);
            conditions.push(`a.scheduled_date <= $${values.length}::date`);
        }

        const allowedStatuses = [
            "ASSIGNED",
            "IN_PROGRESS",
            "COMPLETED",
            "MISSED",
            "CANCELLED"
        ];

        if (status) {
            const normalizedStatus = status.toUpperCase();

            if (!allowedStatuses.includes(normalizedStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid assignment status."
                });
            }

            values.push(normalizedStatus);
            conditions.push(`a.status = $${values.length}`);
        }

        const whereClause = conditions.join(" AND ");

        const countResult = await pool.query(
            `
            SELECT COUNT(*)::int AS total
            FROM target_assignments a
            WHERE ${whereClause}
            `,
            values
        );

        const total = countResult.rows[0].total;

        const dataValues = [...values, pageLimit, offset];

        const assignmentsResult = await pool.query(
            `
            SELECT
                a.id AS assignment_id,
                a.campaign_id,
                a.target_id,
                a.team_id,
                a.scheduled_date,
                a.scheduled_order,
                a.planned_start_time,
                a.planned_end_time,
                a.status,
                a.instructions,
                a.created_at,

                t.target_name,
                t.address,
                t.latitude,
                t.longitude,
                t.allowed_radius,

                city.city_name,
                city.state_name,

                c.name AS campaign_name,
                c.product_name,

                tc.category_name

            FROM target_assignments a

            JOIN targets t
                ON t.id = a.target_id
               AND t.company_id = a.company_id

            LEFT JOIN cities city
                ON city.id = t.city_id

            JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = a.company_id

            LEFT JOIN target_categories tc
                ON tc.id = t.category_id

            WHERE ${whereClause}

            ORDER BY
                a.scheduled_date ASC,
                a.planned_start_time ASC NULLS LAST,
                a.scheduled_order ASC NULLS LAST

            LIMIT $${dataValues.length - 1}
            OFFSET $${dataValues.length}
            `,
            dataValues
        );

        return res.status(200).json({
            success: true,
            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                total_pages: Math.ceil(total / pageLimit)
            },
            assignments: assignmentsResult.rows
        });

    } catch (error) {
        console.error("Get employee assignments error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch assignments."
        });
    }
});

// ============================================
// 3. GET ASSIGNMENT DETAILS
// GET /api/employee/assignments/:id
// ============================================

router.get("/assignments/:id", async (req, res) => {
    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;
        const assignmentId = req.params.id;

        const assignmentResult = await pool.query(
            `
            SELECT
                a.id AS assignment_id,
                a.campaign_id,
                a.target_id,
                a.team_id,
                a.scheduled_date,
                a.scheduled_order,
                a.planned_start_time,
                a.planned_end_time,
                a.status,
                a.instructions,
                a.created_at,

                t.target_name,
                t.address,
                t.latitude,
                t.longitude,
                t.allowed_radius,

                t.approval_status AS target_approval_status,

                city.city_name,
                city.state_name,

                c.name AS campaign_name,
                c.description AS campaign_description,
                c.product_name,

                tc.category_name

            FROM target_assignments a

            JOIN targets t
                ON t.id = a.target_id
               AND t.company_id = a.company_id

            LEFT JOIN cities city
                ON city.id = t.city_id

            JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = a.company_id

            LEFT JOIN target_categories tc
                ON tc.id = t.category_id

            WHERE a.id = $1
              AND a.company_id = $2
              AND a.employee_id = $3

            LIMIT 1
            `,
            [assignmentId, companyId, employeeId]
        );

        if (assignmentResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Assignment not found."
            });
        }

        const assignment = assignmentResult.rows[0];

        const contactsResult = await pool.query(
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
            [assignment.target_id]
        );

        const visitsResult = await pool.query(
            `
            SELECT
                id,
                status,
                verification_status,
                started_at,
                completed_at,
                captured_latitude,
                captured_longitude,
                distance_from_target
            FROM target_visits
            WHERE assignment_id = $1
              AND company_id = $2
              AND employee_id = $3
            ORDER BY created_at DESC
            `,
            [assignmentId, companyId, employeeId]
        );

        return res.status(200).json({
            success: true,
            assignment: {
                ...assignment,
                contacts: contactsResult.rows,
                visits: visitsResult.rows
            }
        });

    } catch (error) {
        console.error("Assignment details error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch assignment details."
        });
    }
});

// ============================================
// 4. GET MY VISIT HISTORY
// GET /api/employee/visits
//
// Optional:
// ?status=COMPLETED
// ?from_date=2026-12-01
// ?to_date=2026-12-31
// ?page=1&limit=10
// ============================================

router.get("/visits", employeeAuth, async (req, res) => {
    try {

        const employeeId = req.user.id;
        const companyId = req.user.company_id;

        const {
            status,
            from_date,
            to_date,
            page = 1,
            limit = 10
        } = req.query;

        const currentPage = Math.max(
            parseInt(page) || 1,
            1
        );

        const pageLimit = Math.min(
            Math.max(parseInt(limit) || 10, 1),
            100
        );

        const offset = (currentPage - 1) * pageLimit;

        const conditions = [
            "v.company_id = $1",
            "v.employee_id = $2"
        ];

        const values = [companyId, employeeId];

        const allowedStatuses = [
            "STARTED",
            "COMPLETED",
            "PENDING_APPROVAL",
            "REJECTED",
            "CANCELLED"
        ];

        // STATUS FILTER
        if (status) {

            const normalizedStatus = status.toUpperCase();

            if (!allowedStatuses.includes(normalizedStatus)) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid visit status."
                });
            }

            values.push(normalizedStatus);

            conditions.push(
                `v.status = $${values.length}`
            );
        }

        // FROM DATE
        if (from_date) {

            values.push(from_date);

            conditions.push(
                `v.created_at >= $${values.length}::date`
            );
        }

        // TO DATE
        if (to_date) {

            values.push(to_date);

            conditions.push(
                `v.created_at < ($${values.length}::date + INTERVAL '1 day')`
            );
        }

        const whereClause = conditions.join(" AND ");

        // ========================================
        // TOTAL COUNT
        // ========================================

        const countResult = await pool.query(
            `
            SELECT COUNT(*)::int AS total

            FROM target_visits v

            WHERE ${whereClause}
            `,
            values
        );

        const total = countResult.rows[0].total;

        // ========================================
        // FETCH VISITS
        // ========================================

        const dataValues = [
            ...values,
            pageLimit,
            offset
        ];

        const visitsResult = await pool.query(
            `
            SELECT

                v.id AS visit_id,
                v.company_id,
                v.employee_id,
                v.assignment_id,
                v.target_id,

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
                t.category_id,
                t.city_id,
                t.latitude AS target_latitude,
                t.longitude AS target_longitude,
                t.allowed_radius,
                t.approval_status AS target_approval_status,

                city.city_name,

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

            LEFT JOIN cities city
                ON city.id = t.city_id

            LEFT JOIN target_assignments a
                ON a.id = v.assignment_id
               AND a.company_id = v.company_id

            LEFT JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = v.company_id

            LEFT JOIN target_visit_reports r
                ON r.visit_id = v.id

            WHERE ${whereClause}

            ORDER BY v.created_at DESC

            LIMIT $${dataValues.length - 1}
            OFFSET $${dataValues.length}
            `,
            dataValues
        );

        // ========================================
        // FETCH PHOTOS FOR ALL VISITS
        // ========================================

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

        // ========================================
        // GROUP PHOTOS BY VISIT
        // ========================================

        const imagesByVisit = new Map();

        for (const image of images) {

            if (!imagesByVisit.has(image.visit_id)) {
                imagesByVisit.set(image.visit_id, []);
            }

            imagesByVisit.get(image.visit_id).push(image);
        }

        const visits = visitsResult.rows.map(visit => ({
            ...visit,
            images: imagesByVisit.get(visit.visit_id) || [],
            image_count: (
                imagesByVisit.get(visit.visit_id) || []
            ).length
        }));

        // ========================================
        // RESPONSE
        // ========================================

        return res.status(200).json({

            success: true,

            pagination: {
                total,
                page: currentPage,
                limit: pageLimit,
                total_pages: Math.ceil(total / pageLimit)
            },

            visits

        });

    } catch (error) {

        console.error(
            "Employee visit history error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to fetch visit history.",
            error: error.message
        });
    }
});
// ============================================
// INDIVIDUAL VISIT DETAILS
// GET /api/employees/visits/:visitId
// ============================================

router.get("/visits/:visitId", employeeAuth, async (req, res) => {
    try {

        const employeeId = req.user.id;
        const companyId = req.user.company_id;
        const visitId = req.params.visitId;

        if (!isUUID(visitId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid visit ID."
            });
        }

        // ========================================
        // FETCH COMPLETE VISIT
        // ========================================

        const visitResult = await pool.query(
            `
            SELECT

                v.id AS visit_id,
                v.company_id,
                v.employee_id,
                v.assignment_id,
                v.target_id,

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
                t.category_id,
                t.city_id,
                t.latitude AS target_latitude,
                t.longitude AS target_longitude,
                t.allowed_radius,
                t.approval_status AS target_approval_status,

                city.city_name,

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

            LEFT JOIN cities city
                ON city.id = t.city_id

            LEFT JOIN target_assignments a
                ON a.id = v.assignment_id
               AND a.company_id = v.company_id

            LEFT JOIN campaigns c
                ON c.id = a.campaign_id
               AND c.company_id = v.company_id

            LEFT JOIN target_visit_reports r
                ON r.visit_id = v.id

            WHERE
                v.id = $1
                AND v.company_id = $2
                AND v.employee_id = $3

            LIMIT 1
            `,
            [
                visitId,
                companyId,
                employeeId
            ]
        );

        if (visitResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Visit not found."
            });
        }

        const visit = visitResult.rows[0];

        // ========================================
        // FETCH CONTACTS AND PHOTOS
        // ========================================

        const [
            contactsResult,
            imagesResult
        ] = await Promise.all([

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

                ORDER BY
                    is_primary DESC,
                    created_at DESC
                `,
                [visit.target_id]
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
            )

        ]);

        // ========================================
        // GENERATE MINIO IMAGE URLS
        // ========================================

        const images = await addSignedImageUrls(
            imagesResult.rows
        );

        // ========================================
        // RESPONSE
        // ========================================

        return res.status(200).json({

            success: true,

            visit,

            target_contacts: contactsResult.rows,

            images,

            image_count: images.length

        });

    } catch (error) {

        console.error(
            "Employee visit details error:",
            error
        );

        return res.status(500).json({
            success: false,
            message: "Failed to fetch visit details.",
            error: error.message
        });
    }
});
// ============================================
// COMPLETE ASSIGNED VISIT
// POST /api/employee/assignments/:id/complete-visit
// ============================================

router.post("/assignments/:id/complete-visit", async (req, res) => {
    const client = await pool.connect();

    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;
        const assignmentId = req.params.id;

        const {
            latitude,
            longitude,
            gps_accuracy_meters,
            report
        } = req.body;

        if (!isValidCoordinate(latitude, longitude)) {
            return res.status(400).json({
                success: false,
                message: "Valid GPS latitude and longitude are required."
            });
        }

        if (
            gps_accuracy_meters !== undefined &&
            gps_accuracy_meters !== null &&
            (
                !Number.isFinite(Number(gps_accuracy_meters)) ||
                Number(gps_accuracy_meters) < 0
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid GPS accuracy."
            });
        }

        const reportError = validateVisitReport(report);

        if (reportError) {
            return res.status(400).json({
                success: false,
                message: reportError
            });
        }

        await client.query("BEGIN");

        // Verify assignment belongs to this employee.
        const assignmentResult = await client.query(
            `
            SELECT
                a.id,
                a.target_id,
                a.status AS assignment_status,

                t.target_name,
                t.latitude AS target_latitude,
                t.longitude AS target_longitude,
                t.allowed_radius,
                t.approval_status

            FROM target_assignments a

            JOIN targets t
                ON t.id = a.target_id
               AND t.company_id = a.company_id

            WHERE a.id = $1
              AND a.company_id = $2
              AND a.employee_id = $3

            FOR UPDATE OF a
            `,
            [assignmentId, companyId, employeeId]
        );

        if (assignmentResult.rows.length === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                success: false,
                message: "Assignment not found."
            });
        }

        const assignment = assignmentResult.rows[0];

        if (assignment.assignment_status === "CANCELLED") {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "This assignment has been cancelled."
            });
        }

        if (assignment.assignment_status === "COMPLETED") {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "This assignment is already completed."
            });
        }

        if (assignment.approval_status !== "APPROVED") {
            await client.query("ROLLBACK");

            return res.status(400).json({
                success: false,
                message: "This target is not approved for visits."
            });
        }

        // Prevent duplicate submitted visits.
        const existingVisit = await client.query(
            `
            SELECT id
            FROM target_visits
            WHERE assignment_id = $1
              AND company_id = $2
              AND employee_id = $3
              AND status <> 'CANCELLED'
            LIMIT 1
            `,
            [assignmentId, companyId, employeeId]
        );

        if (existingVisit.rows.length > 0) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                success: false,
                message: "A visit has already been submitted for this assignment."
            });
        }

        // Calculate distance from registered target coordinates.
        let distance = null;
        let verificationStatus = "PENDING_APPROVAL";
        let visitStatus = "PENDING_APPROVAL";

        if (
            assignment.target_latitude !== null &&
            assignment.target_longitude !== null
        ) {
            distance = calculateDistanceMeters(
                Number(latitude),
                Number(longitude),
                Number(assignment.target_latitude),
                Number(assignment.target_longitude)
            );

            if (distance <= Number(assignment.allowed_radius)) {
                verificationStatus = "VERIFIED";
                visitStatus = "COMPLETED";
            } else {
                verificationStatus = "OUTSIDE_RADIUS";
                visitStatus = "PENDING_APPROVAL";
            }
        }

        const visitResult = await client.query(
            `
            INSERT INTO target_visits (
                company_id,
                assignment_id,
                target_id,
                employee_id,
                visit_type,
                status,
                verification_status,
                captured_latitude,
                captured_longitude,
                gps_accuracy_meters,
                distance_from_target_meters,
                location_captured_at,
                started_at,
                completed_at
            )
            VALUES (
                $1, $2, $3, $4,
                'ASSIGNED',
                $5, $6, $7, $8, $9,
                $10, NOW(), NOW(), NOW()
            )
            RETURNING *
            `,
            [
                companyId,
                assignmentId,
                assignment.target_id,
                employeeId,
                visitStatus,
                verificationStatus,
                Number(latitude),
                Number(longitude),
                gps_accuracy_meters ?? null,
                distance
            ]
        );

        const visit = visitResult.rows[0];

        await insertVisitReport(client, visit.id, report);

        // The employee has submitted the assigned visit.
        // GPS approval is tracked separately in target_visits.
        await client.query(
            `
            UPDATE target_assignments
            SET status = 'COMPLETED',
                updated_at = NOW()
            WHERE id = $1
              AND company_id = $2
              AND employee_id = $3
            `,
            [assignmentId, companyId, employeeId]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Visit submitted successfully.",
            visit: {
                id: visit.id,
                target_name: assignment.target_name,
                status: visit.status,
                verification_status: visit.verification_status,
                distance_from_target_meters: distance
            }
        });

    } catch (error) {
        await client.query("ROLLBACK");

        console.error("Complete assigned visit error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to submit visit."
        });

    } finally {
        client.release();
    }
});
// ============================================
// ADD UNLISTED TARGET + SUBMIT VISIT
// POST /api/employee/visits/unplanned
// ============================================


router.post("/visits/unplanned", async (req, res) => {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
        const employeeId = req.user.id;
        const companyId = req.user.company_id;

        const {
            target,
            campaign_id,
            latitude,
            longitude,
            gps_accuracy_meters,
            report
        } = req.body;

        // ----------------------------
        // Validate target details
        // ----------------------------

        if (
            !target ||
            typeof target !== "object" ||
            !target.target_name ||
            !target.category_id
        ) {
            return res.status(400).json({
                success: false,
                message: "Target name and category are required."
            });
        }

        if (!campaign_id) {
            return res.status(400).json({
                success: false,
                message: "Please select a campaign."
            });
        }

        const targetName = String(target.target_name).trim();

        if (!targetName || targetName.length > 250) {
            return res.status(400).json({
                success: false,
                message: "Target name must be between 1 and 250 characters."
            });
        }

        if (!isValidCoordinate(latitude, longitude)) {
            return res.status(400).json({
                success: false,
                message: "Valid GPS latitude and longitude are required."
            });
        }

        if (
            gps_accuracy_meters !== undefined &&
            gps_accuracy_meters !== null &&
            (
                !Number.isFinite(Number(gps_accuracy_meters)) ||
                Number(gps_accuracy_meters) < 0
            )
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid GPS accuracy."
            });
        }

        const reportError = validateVisitReport(report);

        if (reportError) {
            return res.status(400).json({
                success: false,
                message: reportError
            });
        }

        await client.query("BEGIN");
        transactionStarted = true;

        // ----------------------------
        // Verify selected campaign
        // ----------------------------

        const campaignResult = await client.query(
            `
            SELECT id
            FROM campaigns
            WHERE id = $1
              AND company_id = $2
            `,
            [campaign_id, companyId]
        );

        if (campaignResult.rows.length === 0) {
            throw Object.assign(
                new Error("Invalid campaign selected."),
                { statusCode: 400 }
            );
        }

        // ----------------------------
        // Verify category belongs to company
        // ----------------------------

        const categoryResult = await client.query(
            `
            SELECT id
            FROM target_categories
            WHERE id = $1
              AND company_id = $2
              AND is_active = TRUE
            `,
            [target.category_id, companyId]
        );

        if (categoryResult.rows.length === 0) {
            throw Object.assign(
                new Error("Invalid or inactive target category."),
                { statusCode: 400 }
            );
        }

        // ----------------------------
        // Validate optional city
        // ----------------------------

        if (target.city_id) {
            const cityResult = await client.query(
                `
                SELECT id
                FROM cities
                WHERE id = $1
                  AND company_id = $2
                `,
                [target.city_id, companyId]
            );

            if (cityResult.rows.length === 0) {
                throw Object.assign(
                    new Error("Invalid city."),
                    { statusCode: 400 }
                );
            }
        }

        // ----------------------------
        // Create employee-submitted target
        // ----------------------------

        const targetResult = await client.query(
            `
            INSERT INTO targets (
                company_id,
                category_id,
                city_id,
                target_name,
                address,
                latitude,
                longitude,
                approval_status,
                created_source,
                created_by
            )
            VALUES (
                $1, $2, $3, $4, $5,
                $6, $7,
                 'APPROVED',
                'EMPLOYEE',
                $8
            )
            RETURNING *
            `,
            [
                companyId,
                target.category_id,
                target.city_id || null,
                targetName,
                target.address || null,
                Number(latitude),
                Number(longitude),
                employeeId
            ]
        );

        const newTarget = targetResult.rows[0];

        // ----------------------------
        // Save optional contact details
        // ----------------------------

        if (
            target.contact &&
            typeof target.contact === "object" &&
            !Array.isArray(target.contact) &&
            (
                target.contact.contact_name ||
                target.contact.phone ||
                target.contact.email
            )
        ) {
            await client.query(
                `
                INSERT INTO target_contacts (
                    target_id,
                    contact_name,
                    designation,
                    phone,
                    email,
                    is_primary,
                    created_by
                )
                VALUES ($1, $2, $3, $4, $5, TRUE, $6)
                `,
                [
                    newTarget.id,
                    target.contact.contact_name || null,
                    target.contact.designation || null,
                    target.contact.phone || null,
                    target.contact.email || null,
                    employeeId
                ]
            );
        }

        // ----------------------------
        // Assign target to selected campaign
        // ----------------------------

        const assignmentResult = await client.query(
            `
            INSERT INTO target_assignments (
                company_id,
                campaign_id,
                target_id,
                team_id,
                employee_id,
                assigned_by,
                scheduled_date,
                scheduled_order,
                status,
                instructions
            )
            VALUES (
                $1, $2, $3, NULL, $4, $5,
                CURRENT_DATE, NULL,
                'ASSIGNED',
                $6
            )
            RETURNING *
            `,
            [
                companyId,
                campaign_id,
                newTarget.id,
                employeeId,
                employeeId,
                "Employee-submitted unplanned target"
            ]
        );

        const assignment = assignmentResult.rows[0];

        // ----------------------------
        // Create unplanned visit
        // ----------------------------

const visitResult = await client.query(
    `
    INSERT INTO target_visits (
        company_id,
        assignment_id,
        target_id,
        employee_id,
        visit_type,
        status,
        verification_status,
        captured_latitude,
        captured_longitude,
        gps_accuracy_meters,
        distance_from_target_meters,
        location_captured_at,
        started_at,
        completed_at
    )
    VALUES (
        $1, NULL, $2, $3,
        'UNPLANNED',
        'COMPLETED',
        'VERIFIED',
        $4, $5, $6,
        NULL, NOW(), NOW(), NOW()
    )
    RETURNING *
    `,
    [
        companyId,
        newTarget.id,
        employeeId,
        Number(latitude),
        Number(longitude),
        gps_accuracy_meters ?? null
    ]
);

const visit = visitResult.rows[0];


        // ----------------------------
        // Save visit report
        // ----------------------------

        await insertVisitReport(client, visit.id, report);

        // ----------------------------
        // Commit transaction
        // ----------------------------

        await client.query("COMMIT");
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: "Unlisted target assigned to campaign and visit submitted successfully. Awaiting management approval.",

            target: {
                id: newTarget.id,
                target_name: newTarget.target_name,
                approval_status: newTarget.approval_status,
                created_source: newTarget.created_source
            },

            assignment: {
                id: assignment.id,
                campaign_id: assignment.campaign_id,
                target_id: assignment.target_id,
                employee_id: assignment.employee_id,
                scheduled_date: assignment.scheduled_date,
                status: assignment.status
            },

            visit: {
                id: visit.id,
                assignment_id: visit.assignment_id,
                visit_type: visit.visit_type,
                status: visit.status,
                verification_status: visit.verification_status
            }
        });

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        console.error("Unplanned visit submission error:", error);

        return res.status(error.statusCode || 500).json({
            success: false,
            message: error.statusCode
                ? error.message
                : "Failed to submit unplanned visit."
        });

    } finally {
        client.release();
    }
});

module.exports = router;