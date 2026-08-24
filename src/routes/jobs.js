const express = require("express");
const db = require("../db");

const router = express.Router();

// POST /api/jobs   { title, description, requiredSkills?: string[] }
router.post("/", (req, res) => {
  const { title, description, requiredSkills } = req.body || {};
  if (!title || !description) {
    return res.status(400).json({ error: "title and description are required" });
  }
  const stmt = db.prepare(`
    INSERT INTO jobs (title, description, required_skills) VALUES (?, ?, ?)
  `);
  const info = stmt.run(title, description, JSON.stringify(requiredSkills || []));
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(serializeJob(job));
});

// GET /api/jobs
router.get("/", (req, res) => {
  const rows = db.prepare("SELECT * FROM jobs ORDER BY created_at DESC").all();
  res.json(rows.map(serializeJob));
});

// GET /api/jobs/:id
router.get("/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Job not found" });
  res.json(serializeJob(row));
});

// DELETE /api/jobs/:id
router.delete("/:id", (req, res) => {
  const info = db.prepare("DELETE FROM jobs WHERE id = ?").run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: "Job not found" });
  res.status(204).send();
});

function serializeJob(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    requiredSkills: JSON.parse(row.required_skills || "[]"),
    createdAt: row.created_at,
  };
}

module.exports = router;
