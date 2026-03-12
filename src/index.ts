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
import {
  indexCV,
  indexCVSchema,
  searchKnowledgeBase,
  searchKnowledgeBaseSchema,
  getUnifiedExperience,
  getUnifiedExperienceSchema,
  generateSmartCV,
  generateSmartCVSchema,
} from "./tools/knowledge-base.js";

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
      {
        name: "index_cv",
        description:
          "Index a CV version into the knowledge base for intelligent CV generation. Extracts sections (summary, experience, skills, education) and stores them with full-text search capability. Required before using generate_smart_cv.",
        inputSchema: indexCVSchema,
      },
      {
        name: "search_knowledge_base",
        description:
          "Search across all indexed CV content using full-text search. Find relevant experience, skills, and achievements from your CV history. Useful for discovering content to include in applications.",
        inputSchema: searchKnowledgeBaseSchema,
      },
      {
        name: "get_unified_experience",
        description:
          "Get a consolidated view of all experience from all indexed CV versions. Merges and deduplicates experience bullets, summaries, and skills. Optionally filter by specific skills.",
        inputSchema: getUnifiedExperienceSchema,
      },
      {
        name: "generate_smart_cv",
        description:
          "Generate an optimal CV using ALL indexed CV versions from the knowledge base. Intelligently selects the best content from your CV history to create a tailored CV for the job description. More powerful than generate_cv as it draws from multiple CV versions.",
        inputSchema: generateSmartCVSchema,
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

    case "index_cv":
      return await indexCV(args);

    case "search_knowledge_base":
      return await searchKnowledgeBase(args);

    case "get_unified_experience":
      return await getUnifiedExperience(args);

    case "generate_smart_cv":
      return await generateSmartCV(args);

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
