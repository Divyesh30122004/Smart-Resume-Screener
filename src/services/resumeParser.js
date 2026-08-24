const fs = require("fs");
const pdfParse = require("pdf-parse");

/**
 * A curated skills dictionary used for fast, deterministic keyword-based
 * extraction. This runs BEFORE the LLM call so that:
 *   1. We have a cheap fallback if the LLM/API key is not configured.
 *   2. We can cross-check / augment whatever the LLM extracts.
 * Feel free to extend this list for your domain.
 */
const SKILLS_DICTIONARY = [
  "javascript", "typescript", "node.js", "nodejs", "react", "angular", "vue",
  "next.js", "express", "python", "django", "flask", "fastapi", "java",
  "spring", "spring boot", "c++", "c#", ".net", "go", "golang", "rust",
  "ruby", "rails", "php", "laravel", "sql", "mysql", "postgresql", "mongodb",
  "redis", "sqlite", "graphql", "rest api", "docker", "kubernetes", "aws",
  "azure", "gcp", "terraform", "ci/cd", "jenkins", "git", "github actions",
  "machine learning", "deep learning", "nlp", "llm", "pytorch", "tensorflow",
  "scikit-learn", "pandas", "numpy", "data analysis", "data engineering",
  "spark", "hadoop", "kafka", "airflow", "html", "css", "tailwind",
  "bootstrap", "sass", "webpack", "vite", "jest", "mocha", "cypress",
  "selenium", "agile", "scrum", "jira", "figma", "linux", "bash",
  "microservices", "system design", "oop", "api design", "unit testing",
];

const DEGREE_KEYWORDS = [
  "b.tech", "btech", "b.e", "be ", "bachelor", "m.tech", "mtech", "master",
  "msc", "m.sc", "bsc", "b.sc", "phd", "ph.d", "mba", "bca", "mca",
  "associate degree", "diploma",
];

/** Extract raw text from a resume file (PDF or plain text buffer). */
async function extractText(filePath, mimeType) {
  const buffer = fs.readFileSync(filePath);
  if (mimeType === "application/pdf" || filePath.toLowerCase().endsWith(".pdf")) {
    const data = await pdfParse(buffer);
    return data.text;
  }
  // Treat everything else (.txt, .md, etc.) as UTF-8 text.
  return buffer.toString("utf-8");
}

/** Very light heuristic name guesser: first non-empty line that looks like a name. */
function guessCandidateName(text) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines.slice(0, 5)) {
    const words = line.split(/\s+/);
    const looksLikeName =
      words.length >= 2 &&
      words.length <= 4 &&
      words.every((w) => /^[A-Z][a-zA-Z.'-]*$/.test(w)) &&
      !/resume|curriculum|vitae|cv\b/i.test(line);
    if (looksLikeName) return line;
  }
  return null;
}

/** Keyword-based skill extraction against the dictionary. */
function extractSkills(text) {
  const lower = text.toLowerCase();
  const found = new Set();
  for (const skill of SKILLS_DICTIONARY) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
    if (re.test(lower)) found.add(skill);
  }
  return Array.from(found);
}

/** Extract education entries using degree keywords + surrounding line context. */
function extractEducation(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const results = [];
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (DEGREE_KEYWORDS.some((k) => lower.includes(k))) {
      const yearMatch = line.match(/(19|20)\d{2}/);
      results.push({
        raw: line,
        year: yearMatch ? yearMatch[0] : null,
      });
    }
  }
  return results.slice(0, 6);
}

/** Rough total-experience estimate: sum of "N years" mentions, deduped max. */
function estimateExperienceYears(text) {
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*\+?\s*years?/gi)];
  if (!matches.length) return null;
  const nums = matches.map((m) => parseFloat(m[1])).filter((n) => n < 50);
  if (!nums.length) return null;
  return Math.max(...nums);
}

/** Full heuristic parse — used as a fast baseline before/alongside the LLM pass. */
async function parseResume(filePath, mimeType) {
  const text = await extractText(filePath, mimeType);
  return {
    rawText: text,
    candidateName: guessCandidateName(text),
    skills: extractSkills(text),
    education: extractEducation(text),
    totalExperienceYears: estimateExperienceYears(text),
  };
}

module.exports = {
  extractText,
  parseResume,
  extractSkills,
  guessCandidateName,
  extractEducation,
  estimateExperienceYears,
  SKILLS_DICTIONARY,
};
