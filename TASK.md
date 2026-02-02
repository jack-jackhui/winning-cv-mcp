# WinningCV MCP Server - Build Task

Build an MCP (Model Context Protocol) server for WinningCV - an AI-powered job matching and CV generation tool.

## Project Overview
Create a TypeScript MCP server that can be used with Claude Desktop, Cursor, or any MCP-compatible client.

## Reference Implementation
The existing WinningCV backend is at ~/winning-cv (Python FastAPI). Study its structure for:
- Job scraping logic (job_sources/linkedin_job_scraper.py, seek_job_scraper.py)
- CV matching logic (job_processing/core.py)
- CV generation logic

## MCP Tools to Implement

1. **search_jobs** - Search for jobs
   - Parameters: keywords (string), location (string), sources (array: linkedin/seek), salary_min (optional number), days_old (optional number, default 14)
   - Returns: Array of job objects {title, company, location, url, salary, posted_date}

2. **match_jobs** - Score jobs against a CV
   - Parameters: cv_path (string - path to CV file), job_urls (array of strings), threshold (optional number, default 7)
   - Returns: Array of {job, score, strengths, gaps}

3. **analyze_job** - Deep analysis of a single job
   - Parameters: job_url (string), cv_path (string)
   - Returns: {score, strengths, gaps, red_flags, cover_letter_angle, recommendations}

4. **generate_cv** - Generate tailored CV
   - Parameters: job_url (string), cv_path (string), output_format (pdf/docx/markdown)
   - Returns: {output_path, highlights_added, sections_modified}

## Tech Stack
- TypeScript
- @modelcontextprotocol/sdk
- Node.js 20+
- Use OpenAI API for AI features (user provides key via env)

## Project Structure
```
winning-cv-mcp/
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts          # MCP server entry
│   ├── tools/
│   │   ├── search-jobs.ts
│   │   ├── match-jobs.ts
│   │   ├── analyze-job.ts
│   │   └── generate-cv.ts
│   ├── scrapers/
│   │   ├── linkedin.ts
│   │   └── seek.ts
│   ├── ai/
│   │   └── openai.ts
│   └── utils/
│       ├── cv-parser.ts
│       └── job-parser.ts
├── README.md
└── .env.example
```

## Requirements
1. Start with search_jobs and match_jobs tools
2. Use playwright for scraping (headless)
3. User must provide their own LinkedIn cookies via config
4. OpenAI API key via OPENAI_API_KEY env var
5. Make it installable via npm
6. Include clear README with setup instructions

Build this step by step. Start with project setup and the search_jobs tool.
