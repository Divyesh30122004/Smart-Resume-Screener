const Anthropic = require("@anthropic-ai/sdk");

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

let client = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

function stripCodeFences(text) {
  return text.replace(/```json\s*|```/g, "").trim();
}

/**
 * PROMPT 1 — Structured extraction.
 * Asks the LLM to pull skills / experience / education out of raw resume
 * text into strict JSON. This augments the heuristic regex parser with
 * semantic understanding (e.g. skills phrased differently, seniority level).
 */
async function extractStructuredResume(rawText) {
  const anthropic = getClient();
  if (!anthropic) return null; // caller falls back to heuristic parser only

  const system = `You are a resume-parsing engine. Extract structured data from the resume text.
Respond with ONLY valid JSON, no markdown fences, no commentary, matching exactly this shape:
{
  "candidate_name": string | null,
  "skills": string[],
  "experience": [{ "title": string, "company": string | null, "duration": string | null }],
  "education": [{ "degree": string, "institution": string | null, "year": string | null }],
  "total_experience_years": number | null
}`;

  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1200,
    system,
    messages: [{ role: "user", content: `Resume text:\n"""\n${rawText.slice(0, 12000)}\n"""` }],
  });

  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  try {
    return JSON.parse(stripCodeFences(text));
  } catch (err) {
    console.error("Failed to parse structured resume JSON:", err.message);
    return null;
  }
}

/**
 * PROMPT 2 — Match scoring.
 * Core LLM usage for this project: compare a candidate resume against a job
 * description and produce a 1-10 fit score with justification, plus matched
 * and missing skills. This is the prompt referenced in the project README.
 */
async function scoreMatch({ resumeText, resumeSkills, jobTitle, jobDescription, requiredSkills }) {
  const anthropic = getClient();

  const promptBody = `Compare the following resume with this job description and rate fit on 1-10 with justification.

Job Title: ${jobTitle}

Job Description:
"""
${jobDescription}
"""
${requiredSkills?.length ? `\nRequired skills (explicit): ${requiredSkills.join(", ")}` : ""}

Candidate Resume:
"""
${resumeText.slice(0, 12000)}
"""
${resumeSkills?.length ? `\nSkills already detected via keyword scan: ${resumeSkills.join(", ")}` : ""}

Respond with ONLY valid JSON, no markdown fences, matching exactly this shape:
{
  "score": number,            // 1-10, one decimal allowed
  "justification": string,    // 2-4 sentences explaining the score
  "matched_skills": string[], // skills from the resume relevant to the job
  "missing_skills": string[], // important job skills the resume lacks
  "recommendation": "shortlist" | "consider" | "reject"
}`;

  if (!anthropic) {
    // Deterministic offline fallback so the app is runnable/demoable without
    // an API key. Uses simple skill-overlap scoring instead of the LLM.
    return offlineFallbackScore({ resumeSkills, requiredSkills, jobDescription });
  }

  const response = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 800,
    system: "You are an expert technical recruiter. Be precise, evidence-based, and concise.",
    messages: [{ role: "user", content: promptBody }],
  });

  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  let parsed;
  try {
    parsed = JSON.parse(stripCodeFences(text));
  } catch (err) {
    throw new Error(`LLM returned non-JSON response: ${text.slice(0, 200)}`);
  }

  return { ...parsed, rawResponse: text };
}

/** Offline heuristic fallback (no ANTHROPIC_API_KEY configured). */
function offlineFallbackScore({ resumeSkills = [], requiredSkills = [], jobDescription = "" }) {
  const jdLower = jobDescription.toLowerCase();
  const targetSkills = requiredSkills.length
    ? requiredSkills
    : resumeSkills.filter((s) => jdLower.includes(s.toLowerCase()));

  const matched = resumeSkills.filter((s) => jdLower.includes(s.toLowerCase()) || targetSkills.includes(s));
  const missing = targetSkills.filter((s) => !resumeSkills.includes(s));
  const ratio = targetSkills.length ? matched.length / targetSkills.length : matched.length / 5;
  const score = Math.max(1, Math.min(10, Math.round(ratio * 10 * 10) / 10));

  return {
    score,
    justification:
      `[Offline heuristic — no ANTHROPIC_API_KEY set] Matched ${matched.length} of ` +
      `${targetSkills.length || "an estimated set of"} relevant skills based on keyword overlap ` +
      `between the resume and job description.`,
    matched_skills: matched,
    missing_skills: missing,
    recommendation: score >= 7 ? "shortlist" : score >= 4 ? "consider" : "reject",
    rawResponse: "(offline fallback — set ANTHROPIC_API_KEY to enable live LLM scoring)",
  };
}

module.exports = { extractStructuredResume, scoreMatch };
