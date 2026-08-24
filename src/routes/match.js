const express = require("express");
const db = require("../db");
const { scoreMatch } = require("../services/llmService");

const router = express.Router();

// POST /api/match  { resumeId, jobId, shortlistThreshold?: number (default 7) }
router.post("/", async (req, res) => {
  const { resumeId, jobId, shortlistThreshold = 7 } = req.body || {};
  if (!resumeId || !jobId) return res.status(400).json({ error: "resumeId and jobId are required" });

  const resume = db.prepare("SELECT * FROM resumes WHERE id = ?").get(resumeId);
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId);
  if (!resume) return res.status(404).json({ error: "Resume not found" });
  if (!job) return res.status(404).json({ error: "Job not found" });

  try {
    const result = await scoreMatch({
      resumeText: resume.raw_text,
      resumeSkills: JSON.parse(resume.skills || "[]"),
      jobTitle: job.title,
      jobDescription: job.description,
      requiredSkills: JSON.parse(job.required_skills || "[]"),
    });

    const shortlisted = result.score >= shortlistThreshold ? 1 : 0;

    db.prepare(`
      INSERT INTO matches (resume_id, job_id, score, justification, matched_skills, missing_skills, shortlisted, raw_llm_response)
      VALUES (@resume_id, @job_id, @score, @justification, @matched_skills, @missing_skills, @shortlisted, @raw_llm_response)
      ON CONFLICT(resume_id, job_id) DO UPDATE SET
        score = excluded.score,
        justification = excluded.justification,
        matched_skills = excluded.matched_skills,
        missing_skills = excluded.missing_skills,
        shortlisted = excluded.shortlisted,
        raw_llm_response = excluded.raw_llm_response,
        created_at = datetime('now')
    `).run({
      resume_id: resumeId,
      job_id: jobId,
      score: result.score,
      justification: result.justification,
      matched_skills: JSON.stringify(result.matched_skills || []),
      missing_skills: JSON.stringify(result.missing_skills || []),
      shortlisted,
      raw_llm_response: result.rawResponse || null,
    });

    const saved = db.prepare("SELECT * FROM matches WHERE resume_id = ? AND job_id = ?").get(resumeId, jobId);
    res.status(201).json(serializeMatch(saved, resume, job));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to score match", detail: err.message });
  }
});

// POST /api/match/batch  { jobId, resumeIds?: number[] (defaults to ALL resumes) }
router.post("/batch", async (req, res) => {
  const { jobId, resumeIds, shortlistThreshold = 7 } = req.body || {};
  if (!jobId) return res.status(400).json({ error: "jobId is required" });

  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(jobId);
  if (!job) return res.status(404).json({ error: "Job not found" });

  const resumes = resumeIds?.length
    ? resumeIds.map((id) => db.prepare("SELECT * FROM resumes WHERE id = ?").get(id)).filter(Boolean)
    : db.prepare("SELECT * FROM resumes").all();

  const results = [];
  for (const resume of resumes) {
    try {
      const result = await scoreMatch({
        resumeText: resume.raw_text,
        resumeSkills: JSON.parse(resume.skills || "[]"),
        jobTitle: job.title,
        jobDescription: job.description,
        requiredSkills: JSON.parse(job.required_skills || "[]"),
      });
      const shortlisted = result.score >= shortlistThreshold ? 1 : 0;

      db.prepare(`
        INSERT INTO matches (resume_id, job_id, score, justification, matched_skills, missing_skills, shortlisted, raw_llm_response)
        VALUES (@resume_id, @job_id, @score, @justification, @matched_skills, @missing_skills, @shortlisted, @raw_llm_response)
        ON CONFLICT(resume_id, job_id) DO UPDATE SET
          score = excluded.score, justification = excluded.justification,
          matched_skills = excluded.matched_skills, missing_skills = excluded.missing_skills,
          shortlisted = excluded.shortlisted, raw_llm_response = excluded.raw_llm_response,
          created_at = datetime('now')
      `).run({
        resume_id: resume.id, job_id: jobId, score: result.score,
        justification: result.justification,
        matched_skills: JSON.stringify(result.matched_skills || []),
        missing_skills: JSON.stringify(result.missing_skills || []),
        shortlisted, raw_llm_response: result.rawResponse || null,
      });

      results.push({ resumeId: resume.id, candidateName: resume.candidate_name, score: result.score, shortlisted: !!shortlisted });
    } catch (err) {
      results.push({ resumeId: resume.id, candidateName: resume.candidate_name, error: err.message });
    }
  }

  res.json({ jobId: Number(jobId), processed: results.length, results });
});

// GET /api/match/shortlist/:jobId  -> ranked candidates with justification
router.get("/shortlist/:jobId", (req, res) => {
  const job = db.prepare("SELECT * FROM jobs WHERE id = ?").get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Job not found" });

  const rows = db.prepare(`
    SELECT m.*, r.candidate_name, r.file_name, r.skills AS resume_skills
    FROM matches m
    JOIN resumes r ON r.id = m.resume_id
    WHERE m.job_id = ?
    ORDER BY m.score DESC
  `).all(req.params.jobId);

  res.json({
    job: { id: job.id, title: job.title },
    candidates: rows.map((row) => ({
      resumeId: row.resume_id,
      candidateName: row.candidate_name,
      fileName: row.file_name,
      score: row.score,
      shortlisted: !!row.shortlisted,
      justification: row.justification,
      matchedSkills: JSON.parse(row.matched_skills || "[]"),
      missingSkills: JSON.parse(row.missing_skills || "[]"),
      evaluatedAt: row.created_at,
    })),
  });
});

function serializeMatch(row, resume, job) {
  return {
    id: row.id,
    resumeId: row.resume_id,
    jobId: row.job_id,
    candidateName: resume?.candidate_name,
    jobTitle: job?.title,
    score: row.score,
    shortlisted: !!row.shortlisted,
    justification: row.justification,
    matchedSkills: JSON.parse(row.matched_skills || "[]"),
    missingSkills: JSON.parse(row.missing_skills || "[]"),
    createdAt: row.created_at,
  };
}

module.exports = router;
