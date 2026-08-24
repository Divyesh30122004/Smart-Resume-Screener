require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");

require("./db"); // initializes schema on startup

const resumesRouter = require("./routes/resumes");
const jobsRouter = require("./routes/jobs");
const matchRouter = require("./routes/match");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "5mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    llmConfigured: Boolean(process.env.ANTHROPIC_API_KEY),
    time: new Date().toISOString(),
  });
});

app.use("/api/resumes", resumesRouter);
app.use("/api/jobs", jobsRouter);
app.use("/api/match", matchRouter);

// 404 handler for unknown API routes
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));

// Generic error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`Smart Resume Screener API listening on http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("ANTHROPIC_API_KEY not set — running with offline heuristic matching only.");
  }
});

module.exports = app;
