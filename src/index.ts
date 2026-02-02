#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { searchJobs, searchJobsSchema } from "./tools/search-jobs.js";
import { matchJobs, matchJobsSchema } from "./tools/match-jobs.js";
import { analyzeJob, analyzeJobSchema } from "./tools/analyze-job.js";
import { generateCV, generateCVSchema } from "./tools/generate-cv.js";

const server = new Server(
  {
    name: "winning-cv-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "search_jobs",
        description:
          "Search for jobs on LinkedIn and/or Seek. Returns job listings matching the search criteria.",
        inputSchema: searchJobsSchema,
      },
      {
        name: "match_jobs",
        description:
          "Match a CV against job postings and score compatibility. Fetches job descriptions from URLs, parses the CV file, and uses AI to score each job (1-10). Returns jobs meeting the threshold with strengths and gaps analysis.",
        inputSchema: matchJobsSchema,
      },
      {
        name: "analyze_job",
        description:
          "Deep-dive analysis of a specific job against your CV. Provides detailed fit assessment, strengths analysis, gaps/concerns with severity ratings, red flags, cover letter angle suggestions, and key requirements matching. Input can be a job URL or job details directly.",
        inputSchema: analyzeJobSchema,
      },
      {
        name: "generate_cv",
        description:
          "Generate a tailored CV optimized for a specific job. Takes your base CV and job details (URL or direct input), then creates a customized version emphasizing relevant skills and experience. Supports markdown, plain text, or structured output formats with professional, creative, technical, or executive tones.",
        inputSchema: generateCVSchema,
      },
    ],
  };
});

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "search_jobs":
      return await searchJobs(args);

    case "match_jobs":
      return await matchJobs(args);

    case "analyze_job":
      return await analyzeJob(args);

    case "generate_cv":
      return await generateCV(args);

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
});

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("WinningCV MCP server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
