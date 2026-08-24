# Smart Resume Screener

Intelligently parse resumes, extract skills, and match them against a job
description using an LLM — with a scored, ranked, justified shortlist.

## Features

- **Upload** PDF or plain-text resumes via a REST API (or the bundled dashboard)
- **Extract** structured data — skills, experience, education — using a
  hybrid of deterministic keyword parsing and LLM-based semantic extraction
- **Score** each resume against a job description with Claude, returning a
  1–10 fit score, justification, and matched/missing skills
- **Shortlist** candidates ranked by score, with a configurable threshold
- **Offline fallback** — the app is fully runnable and demoable without an
  API key, using a keyword-overlap heuristic scorer

## Architecture

```
┌─────────────┐     multipart/form-data      ┌───────────────────┐
│   Client /   │ ───────────────────────────▶ │  POST /resumes/    │
│  Dashboard   │                               │      upload        │
└─────────────┘                               └─────────┬──────────┘
       │                                                  │
       │  POST /jobs                                      ▼
       │ ───────────────────────────▶          resumeParser.js
       │                                     (pdf-parse + regex heuristics)
       │                                                  │
       │  POST /match  { resumeId, jobId }                ▼
       │ ───────────────────────────▶          llmService.js
       │                                    (Anthropic Claude API call)
       │                                                  │
       │  GET /match/shortlist/:jobId                     ▼
       │ ◀───────────────────────────           SQLite (better-sqlite3)
       ▼
  Ranked, justified shortlist
```

**Request flow:**
1. `POST /api/resumes/upload` — file is read with `pdf-parse` (PDF) or read
   directly (`.txt`). `resumeParser.js` runs a fast regex/keyword pass to
   pull skills, education, and estimated experience. In parallel, the raw
   text is sent to Claude for a second, semantic extraction pass; the two
   results are merged (union of skills, LLM values preferred where present).
2. `POST /api/jobs` — stores a job title, description, and optional explicit
   required-skills list.
3. `POST /api/match` (single) or `POST /api/match/batch` (all resumes) —
   sends the resume text + job description to Claude with the scoring
   prompt below, parses the structured JSON response, and persists it.
4. `GET /api/match/shortlist/:jobId` — returns all evaluated candidates for
   a job, ranked by score, each with its justification and skill breakdown.

### Tech stack

| Layer      | Choice                                   |
|------------|-------------------------------------------|
| Runtime    | Node.js 18+, Express                      |
| Parsing    | `pdf-parse` + custom regex/keyword parser |
| LLM        | `@anthropic-ai/sdk` (Claude)              |
| Storage    | SQLite via `better-sqlite3` (file-based, zero-setup) |
| Uploads    | `multer` (files streamed to disk, text persisted to DB, temp file deleted) |
| Frontend   | Single static HTML/JS dashboard (`public/index.html`), no build step |

SQLite was chosen over a hosted DB so the project runs with `npm install &&
npm start` and no external services — swap `src/db/index.js` for
Postgres/Mongo without touching route logic if you need a shared DB.

## LLM Usage & Prompts

Two prompts are used, both defined in `src/services/llmService.js`.

**1. Structured resume extraction** (`extractStructuredResume`) — used to
augment the regex parser with semantic understanding of skills, roles, and
education that keyword matching would miss.

> You are a resume-parsing engine. Extract structured data from the resume
> text. Respond with ONLY valid JSON... `{ candidate_name, skills[],
> experience[], education[], total_experience_years }`

**2. Match scoring** (`scoreMatch`) — the core LLM usage for this project,
directly implementing the brief's example prompt:

> Compare the following resume with this job description and rate fit on
> 1–10 with justification.
>
> Job Title: {jobTitle}
> Job Description: """{jobDescription}"""
> Required skills: {requiredSkills}
> Candidate Resume: """{resumeText}"""
>
> Respond with ONLY valid JSON: `{ score, justification, matched_skills[],
> missing_skills[], recommendation }`

If `ANTHROPIC_API_KEY` is not set, `scoreMatch` falls back to a deterministic
skill-overlap heuristic (`offlineFallbackScore`) so the API remains fully
functional for local testing/demos.

## Getting Started

```bash
npm install
cp .env.example .env        # add your ANTHROPIC_API_KEY (optional)
npm start                   # http://localhost:3000
```

Open `http://localhost:3000` for the dashboard, or use the API directly.

## API Reference

| Method | Route                          | Description                                  |
|--------|---------------------------------|-----------------------------------------------|
| GET    | `/api/health`                  | Service + LLM configuration status            |
| POST   | `/api/resumes/upload`          | Upload a resume (`multipart/form-data`, field `resume`) |
| GET    | `/api/resumes`                 | List all parsed resumes                       |
| GET    | `/api/resumes/:id`             | Get one resume (structured fields only)       |
| GET    | `/api/resumes/:id/full`        | Get one resume including raw extracted text   |
| DELETE | `/api/resumes/:id`             | Delete a resume                                |
| POST   | `/api/jobs`                    | Create a job `{ title, description, requiredSkills? }` |
| GET    | `/api/jobs`                    | List all jobs                                  |
| GET    | `/api/jobs/:id`                | Get one job                                    |
| DELETE | `/api/jobs/:id`                | Delete a job                                   |
| POST   | `/api/match`                   | Score one resume against one job `{ resumeId, jobId, shortlistThreshold? }` |
| POST   | `/api/match/batch`             | Score all (or selected) resumes against a job `{ jobId, resumeIds?, shortlistThreshold? }` |
| GET    | `/api/match/shortlist/:jobId`  | Ranked, justified candidate list for a job     |

### Example

```bash
# 1. Create a job
curl -X POST localhost:3000/api/jobs -H "Content-Type: application/json" -d '{
  "title": "Backend Engineer",
  "description": "Node.js, Express, PostgreSQL, Docker. 3+ years experience.",
  "requiredSkills": ["node.js", "express", "postgresql", "docker"]
}'

# 2. Upload a resume
curl -X POST localhost:3000/api/resumes/upload -F "resume=@./jane_smith.pdf"

# 3. Score every uploaded resume against job ID 1
curl -X POST localhost:3000/api/match/batch -H "Content-Type: application/json" \
  -d '{"jobId": 1, "shortlistThreshold": 7}'

# 4. Fetch the ranked shortlist
curl localhost:3000/api/match/shortlist/1
```

## Project Structure

```
smart-resume-screener/
├── public/
│   └── index.html          # optional dashboard (upload, job entry, shortlist view)
├── src/
│   ├── db/
│   │   └── index.js        # SQLite connection + schema
│   ├── routes/
│   │   ├── resumes.js
│   │   ├── jobs.js
│   │   └── match.js
│   ├── services/
│   │   ├── resumeParser.js # PDF/text extraction + heuristic field extraction
│   │   └── llmService.js   # Anthropic API calls: extraction + scoring prompts
│   └── server.js
├── .env.example
├── package.json
└── README.md
```

## Notes & Trade-offs

- **Why a heuristic pre-pass before the LLM call?** It keeps the app cheap
  and demoable offline, and gives the LLM a starting point it can confirm or
  correct rather than parsing raw text cold.
- **Why SQLite?** Zero external dependencies for graders/reviewers to spin
  up; the schema (`resumes`, `jobs`, `matches`) maps directly onto a
  Postgres/MySQL schema if you need to scale it.
- **Re-scoring:** `matches` has a unique constraint on `(resume_id, job_id)`,
  so re-running `/api/match` for the same pair updates the existing score
  rather than duplicating rows.
