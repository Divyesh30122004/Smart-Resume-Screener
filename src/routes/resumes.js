const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const db = require("../db");
const { parseResume } = require("../services/resumeParser");
const { extractStructuredResume } = require("../services/llmService");

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, "..", "..", "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  dest: UPLOAD_DIR,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const ok = ["application/pdf", "text/plain"].includes(file.mimetype) ||
      /\.(pdf|txt|md)$/i.test(file.originalname);
    cb(ok ? null : new Error("Only PDF or plain text resumes are supported"), ok);
  },
});

// POST /api/resumes/upload  (multipart/form-data, field name "resume")
router.post("/upload", upload.single("resume"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded (field name must be 'resume')" });

  try {
    const heuristic = await parseResume(req.file.path, req.file.mimetype);

    // Try LLM-based structured extraction; fall back gracefully.
    let llmExtracted = null;
    try {
      llmExtracted = await extractStructuredResume(heuristic.rawText);
    } catch (err) {
      console.warn("LLM extraction failed, using heuristic-only parse:", err.message);
    }

    const skills = Array.from(new Set([...(heuristic.skills || []), ...(llmExtracted?.skills || [])]));
    const candidateName = llmExtracted?.candidate_name || heuristic.candidateName || req.file.originalname;
    const experience = llmExtracted?.experience || [];
    const education = llmExtracted?.education?.length ? llmExtracted.education : heuristic.education;
    const totalExperienceYears = llmExtracted?.total_experience_years ?? heuristic.totalExperienceYears;

    const stmt = db.prepare(`
      INSERT INTO resumes (candidate_name, file_name, raw_text, skills, experience, education, total_experience_years)
      VALUES (@candidate_name, @file_name, @raw_text, @skills, @experience, @education, @total_experience_years)
    `);
    const info = stmt.run({
      candidate_name: candidateName,
      file_name: req.file.originalname,
      raw_text: heuristic.rawText,
      skills: JSON.stringify(skills),
      experience: JSON.stringify(experience),
      education: JSON.stringify(education),
      total_experience_years: totalExperienceYears,
    });

    // Clean up uploaded file from disk (we've stored text in DB).
    fs.unlink(req.file.path, () => {});

    const resume = db.prepare("SELECT * FROM resumes WHERE id = ?").get(info.lastInsertRowid);
    res.status(201).json(serializeResume(resume));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to process resume", detail: err.message });
  }
});

// GET /api/resumes
router.get("/", (req, res) => {
  const rows = db.prepare("SELECT * FROM resumes ORDER BY created_at DESC").all();
  res.json(rows.map(serializeResume));
});

// GET /api/resumes/:id
router.get("/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM resumes WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Resume not found" });
  res.json(serializeResume(row));
});

// DELETE /api/resumes/:id
router.delete("/:id", (req, res) => {
  const info = db.prepare("DELETE FROM resumes WHERE id = ?").run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: "Resume not found" });
  res.status(204).send();
});

function serializeResume(row) {
  return {
    id: row.id,
    candidateName: row.candidate_name,
    fileName: row.file_name,
    skills: JSON.parse(row.skills || "[]"),
    experience: JSON.parse(row.experience || "[]"),
    education: JSON.parse(row.education || "[]"),
    totalExperienceYears: row.total_experience_years,
    createdAt: row.created_at,
    // rawText intentionally omitted from list responses; use /:id/full if needed
  };
}

router.get("/:id/full", (req, res) => {
  const row = db.prepare("SELECT * FROM resumes WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Resume not found" });
  res.json({ ...serializeResume(row), rawText: row.raw_text });
});

module.exports = router;
