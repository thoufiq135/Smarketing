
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

async function getTarget(targetId, companyId) {
    const result = await pool.query(
        `SELECT id
         FROM targets
         WHERE id = $1
           AND company_id = $2
           AND is_active = TRUE`,
        [targetId, companyId]
    );

    return result.rows[0] || null;
}

// POST: Add contact
router.post("/:id/contacts", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;
    const {
        contact_name = null,
        designation = null,
        phone = null,
        email = null,
        is_primary = false
    } = req.body;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target ID"
        });
    }

    if (
        contact_name !== null &&
        (typeof contact_name !== "string" || contact_name.length > 200)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid contact name"
        });
    }

    if (
        designation !== null &&
        (typeof designation !== "string" || designation.length > 100)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid designation"
        });
    }

    if (
        phone !== null &&
        (typeof phone !== "string" || phone.length > 30)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid phone number"
        });
    }

    if (
        email !== null &&
        (typeof email !== "string" || email.length > 200)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid email"
        });
    }

    if (typeof is_primary !== "boolean") {
        return res.status(400).json({
            success: false,
            message: "is_primary must be boolean"
        });
    }

    let client;

    try {
        const target = await getTarget(id, user.company_id);

        if (!target) {
            return res.status(404).json({
                success: false,
                message: "Active target not found"
            });
        }

        client = await pool.connect();
        await client.query("BEGIN");

        if (is_primary) {
            await client.query(
                `UPDATE target_contacts
                 SET is_primary = FALSE
                 WHERE target_id = $1`,
                [id]
            );
        }

        const result = await client.query(
            `INSERT INTO target_contacts (
                target_id,
                contact_name,
                designation,
                phone,
                email,
                is_primary,
                created_by
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING *`,
            [
                id,
                contact_name?.trim() || null,
                designation?.trim() || null,
                phone?.trim() || null,
                email?.trim() || null,
                is_primary,
                user.id
            ]
        );

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Contact added successfully",
            data: result.rows[0]
        });
    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("ADD CONTACT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to add contact"
        });
    } finally {
        if (client) client.release();
    }
});

// GET: List target contacts
router.get("/:id/contacts", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id } = req.params;

    if (!UUID.test(id)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target ID"
        });
    }

    try {
        const target = await getTarget(id, user.company_id);

        if (!target) {
            return res.status(404).json({
                success: false,
                message: "Active target not found"
            });
        }

        const result = await pool.query(
            `SELECT *
             FROM target_contacts
             WHERE target_id = $1
             ORDER BY is_primary DESC, created_at ASC`,
            [id]
        );

        return res.json({
            success: true,
            total: result.rows.length,
            data: result.rows
        });
    } catch (error) {
        console.error("GET CONTACTS:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to fetch contacts"
        });
    }
});

// PUT: Update contact
router.put("/:id/contacts/:contactId", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id, contactId } = req.params;
    const {
        contact_name,
        designation,
        phone,
        email,
        is_primary
    } = req.body;

    if (!UUID.test(id) || !UUID.test(contactId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target or contact ID"
        });
    }

    const fields = {
        contact_name,
        designation,
        phone,
        email,
        is_primary
    };

    const supplied = Object.keys(fields).filter(
        key => fields[key] !== undefined
    );

    if (!supplied.length) {
        return res.status(400).json({
            success: false,
            message: "Provide fields to update"
        });
    }

    if (
        contact_name !== undefined &&
        (typeof contact_name !== "string" || contact_name.length > 200)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid contact name"
        });
    }

    if (
        designation !== undefined &&
        (typeof designation !== "string" || designation.length > 100)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid designation"
        });
    }

    if (
        phone !== undefined &&
        (typeof phone !== "string" || phone.length > 30)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid phone number"
        });
    }

    if (
        email !== undefined &&
        (typeof email !== "string" || email.length > 200)
    ) {
        return res.status(400).json({
            success: false,
            message: "Invalid email"
        });
    }

    if (
        is_primary !== undefined &&
        typeof is_primary !== "boolean"
    ) {
        return res.status(400).json({
            success: false,
            message: "is_primary must be boolean"
        });
    }

    let client;

    try {
        const target = await getTarget(id, user.company_id);

        if (!target) {
            return res.status(404).json({
                success: false,
                message: "Active target not found"
            });
        }

        client = await pool.connect();
        await client.query("BEGIN");

        const existing = await client.query(
            `SELECT *
             FROM target_contacts
             WHERE id = $1 AND target_id = $2
             FOR UPDATE`,
            [contactId, id]
        );

        if (!existing.rows.length) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Contact not found"
            });
        }

        if (is_primary === true) {
            await client.query(
                `UPDATE target_contacts
                 SET is_primary = FALSE
                 WHERE target_id = $1`,
                [id]
            );
        }

        const values = [];
        const sets = [];

        for (const field of supplied) {
            values.push(
                typeof fields[field] === "string"
                    ? fields[field].trim() || null
                    : fields[field]
            );
            sets.push(`${field} = $${values.length}`);
        }

        values.push(contactId, id);

        const result = await client.query(
            `UPDATE target_contacts
             SET ${sets.join(", ")}
             WHERE id = $${values.length - 1}
               AND target_id = $${values.length}
             RETURNING *`,
            values
        );

        await client.query("COMMIT");

        return res.json({
            success: true,
            message: "Contact updated successfully",
            data: result.rows[0]
        });
    } catch (error) {
        if (client) await client.query("ROLLBACK");

        console.error("UPDATE CONTACT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update contact"
        });
    } finally {
        if (client) client.release();
    }
});

// DELETE: Delete contact record
router.delete("/:id/contacts/:contactId", async (req, res) => {
    const user = await auth(req, res);
    if (!user) return;

    const { id, contactId } = req.params;

    if (!UUID.test(id) || !UUID.test(contactId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid target or contact ID"
        });
    }

    try {
        const target = await getTarget(id, user.company_id);

        if (!target) {
            return res.status(404).json({
                success: false,
                message: "Active target not found"
            });
        }

        const result = await pool.query(
            `DELETE FROM target_contacts
             WHERE id = $1
               AND target_id = $2
             RETURNING *`,
            [contactId, id]
        );

        if (!result.rows.length) {
            return res.status(404).json({
                success: false,
                message: "Contact not found"
            });
        }

        return res.json({
            success: true,
            message: "Contact deleted successfully",
            data: result.rows[0]
        });
    } catch (error) {
        console.error("DELETE CONTACT:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to delete contact"
        });
    }
});

module.exports = router;
