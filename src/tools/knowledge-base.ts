/**
 * Knowledge Base Tools for CV content indexing and intelligent CV generation.
 *
 * These tools interact with the WinningCV FastAPI backend's knowledge base endpoints
 * to index CV content, search across all CV versions, and generate optimal CVs.
 */

// API base URL - configurable via environment variable
const API_BASE_URL = process.env.WINNINGCV_API_URL || "http://localhost:8000";

/**
 * Helper function to make authenticated API calls
 */
async function apiCall(
  endpoint: string,
  options: {
    method?: string;
    body?: unknown;
    params?: Record<string, string>;
  } = {}
): Promise<unknown> {
  const { method = "GET", body, params } = options;

  let url = `${API_BASE_URL}/api/v1${endpoint}`;
  if (params) {
    const searchParams = new URLSearchParams(params);
    url += `?${searchParams.toString()}`;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  // Add auth token if available
  const authToken = process.env.WINNINGCV_AUTH_TOKEN;
  if (authToken) {
    headers["Authorization"] = `Bearer ${authToken}`;
  }

  const response = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`API error (${response.status}): ${errorText}`);
  }

  return response.json();
}

// =============================================================================
// Index CV Tool
// =============================================================================

export const indexCVSchema = {
  type: "object" as const,
  properties: {
    cv_version_id: {
      type: "string",
      description:
        "The Airtable CV version record ID to index into the knowledge base",
    },
    user_email: {
      type: "string",
      description: "User's email address for authentication context",
    },
  },
  required: ["cv_version_id", "user_email"],
};

interface IndexCVArgs {
  cv_version_id: string;
  user_email: string;
}

interface IndexCVResponse {
  status: string;
  cv_version_id: string;
  sections_count?: number;
  bullets_count?: number;
  reason?: string;
}

export async function indexCV(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const { cv_version_id, user_email } = args as IndexCVArgs;

  if (!cv_version_id) {
    return errorResponse("cv_version_id is required");
  }

  if (!user_email) {
    return errorResponse("user_email is required");
  }

  console.error(`Indexing CV version: ${cv_version_id}`);

  try {
    const result = (await apiCall("/knowledge-base/index", {
      method: "POST",
      body: { cv_version_id },
    })) as IndexCVResponse;

    const response = {
      success: result.status === "indexed",
      cv_version_id: result.cv_version_id,
      sections_indexed: result.sections_count || 0,
      bullets_indexed: result.bullets_count || 0,
      message:
        result.status === "indexed"
          ? `Successfully indexed CV with ${result.sections_count} sections and ${result.bullets_count} experience bullets`
          : result.reason === "already_indexed"
            ? "CV already indexed with same content (skipped)"
            : `Indexing status: ${result.status}`,
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    return errorResponse(
      `Failed to index CV: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

// =============================================================================
// Search Knowledge Base Tool
// =============================================================================

export const searchKnowledgeBaseSchema = {
  type: "object" as const,
  properties: {
    query: {
      type: "string",
      description:
        "Search query to find relevant CV content (uses full-text search)",
    },
    user_email: {
      type: "string",
      description: "User's email address to search their CV content",
    },
    section_types: {
      type: "array",
      items: { type: "string" },
      description:
        "Optional filter by section types: 'summary', 'experience', 'skills', 'education', 'projects', 'certifications'",
    },
    limit: {
      type: "number",
      description: "Maximum number of results to return (default: 20, max: 100)",
      default: 20,
    },
  },
  required: ["query", "user_email"],
};

interface SearchKnowledgeBaseArgs {
  query: string;
  user_email: string;
  section_types?: string[];
  limit?: number;
}

interface SearchResult {
  cv_version_id: string;
  version_name: string | null;
  section_type: string;
  section_title: string | null;
  content: string;
  relevance_score: number;
}

interface SearchResponse {
  results: SearchResult[];
  total: number;
}

export async function searchKnowledgeBase(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const {
    query,
    user_email,
    section_types,
    limit = 20,
  } = args as SearchKnowledgeBaseArgs;

  if (!query || query.length < 2) {
    return errorResponse("query must be at least 2 characters");
  }

  if (!user_email) {
    return errorResponse("user_email is required");
  }

  console.error(`Searching knowledge base for: "${query}"`);

  try {
    const result = (await apiCall("/knowledge-base/search", {
      method: "POST",
      body: {
        query,
        section_types: section_types || null,
        limit: Math.min(limit, 100),
      },
    })) as SearchResponse;

    const response = {
      query,
      total_results: result.total,
      results: result.results.map((r) => ({
        cv_version: r.version_name || r.cv_version_id,
        section_type: r.section_type,
        section_title: r.section_title,
        relevance_score: Math.round(r.relevance_score * 100) / 100,
        content_preview:
          r.content.length > 300 ? r.content.substring(0, 300) + "..." : r.content,
      })),
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    return errorResponse(
      `Search failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

// =============================================================================
// Get Unified Experience Tool
// =============================================================================

export const getUnifiedExperienceSchema = {
  type: "object" as const,
  properties: {
    user_email: {
      type: "string",
      description: "User's email address to get their unified experience",
    },
    skills_filter: {
      type: "array",
      items: { type: "string" },
      description:
        "Optional list of skills to filter experience bullets by (e.g., ['python', 'leadership', 'aws'])",
    },
    limit: {
      type: "number",
      description: "Maximum number of experience bullets to return (default: 100)",
      default: 100,
    },
  },
  required: ["user_email"],
};

interface GetUnifiedExperienceArgs {
  user_email: string;
  skills_filter?: string[];
  limit?: number;
}

interface ExperienceBullet {
  cv_version_id: string;
  version_name: string | null;
  bullet_text: string;
  company_name: string | null;
  job_title: string | null;
  skills_mentioned: string[];
}

interface Summary {
  cv_version_id: string;
  version_name: string | null;
  content: string;
}

interface UnifiedExperienceResponse {
  experience_bullets: ExperienceBullet[];
  summaries: Summary[];
  skills_sections: Array<{ cv_version_id: string; content: string }>;
  total_bullets: number;
  total_summaries: number;
}

export async function getUnifiedExperience(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const {
    user_email,
    skills_filter,
    limit = 100,
  } = args as GetUnifiedExperienceArgs;

  if (!user_email) {
    return errorResponse("user_email is required");
  }

  console.error(`Getting unified experience for: ${user_email}`);

  try {
    const params: Record<string, string> = {
      limit: String(limit),
    };
    if (skills_filter && skills_filter.length > 0) {
      params.skills = skills_filter.join(",");
    }

    const result = (await apiCall("/knowledge-base/unified-experience", {
      method: "GET",
      params,
    })) as UnifiedExperienceResponse;

    const response = {
      summary: {
        total_experience_bullets: result.total_bullets,
        total_summaries: result.total_summaries,
        skills_filter: skills_filter || "none",
      },
      professional_summaries: result.summaries.map((s) => ({
        version: s.version_name || s.cv_version_id,
        content: s.content,
      })),
      experience_highlights: result.experience_bullets.slice(0, 20).map((b) => ({
        bullet: b.bullet_text,
        job_title: b.job_title,
        company: b.company_name,
        skills: b.skills_mentioned,
        source_cv: b.version_name || b.cv_version_id,
      })),
      consolidated_skills:
        result.skills_sections.length > 0
          ? result.skills_sections[0].content
          : "No skills sections found",
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    return errorResponse(
      `Failed to get unified experience: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

// =============================================================================
// Generate Smart CV Tool
// =============================================================================

export const generateSmartCVSchema = {
  type: "object" as const,
  properties: {
    user_email: {
      type: "string",
      description: "User's email address to access their CV knowledge base",
    },
    job_description: {
      type: "string",
      description:
        "The full job description to tailor the CV for (minimum 50 characters)",
    },
    instructions: {
      type: "string",
      description:
        "Optional additional instructions for CV generation (e.g., 'emphasize leadership experience', 'focus on technical skills')",
    },
    base_cv_version_id: {
      type: "string",
      description:
        "Optional CV version ID to use as the template structure. If not provided, generates from scratch using all knowledge base content.",
    },
  },
  required: ["user_email", "job_description"],
};

interface GenerateSmartCVArgs {
  user_email: string;
  job_description: string;
  instructions?: string;
  base_cv_version_id?: string;
}

interface GenerateSmartCVResponse {
  cv_content: string;
  sources_used: number;
  generation_method: string;
}

export async function generateSmartCV(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const {
    user_email,
    job_description,
    instructions,
    base_cv_version_id,
  } = args as GenerateSmartCVArgs;

  if (!user_email) {
    return errorResponse("user_email is required");
  }

  if (!job_description || job_description.length < 50) {
    return errorResponse("job_description must be at least 50 characters");
  }

  console.error(
    `Generating smart CV using knowledge base for: ${user_email}`
  );
  console.error(
    `Job description length: ${job_description.length} characters`
  );
  if (base_cv_version_id) {
    console.error(`Using base CV template: ${base_cv_version_id}`);
  }

  try {
    const result = (await apiCall("/knowledge-base/cv/generate-smart", {
      method: "POST",
      body: {
        job_description,
        instructions: instructions || null,
        base_cv_version_id: base_cv_version_id || null,
      },
    })) as GenerateSmartCVResponse;

    const response = {
      success: true,
      generation_method: result.generation_method,
      cv_sources_used: result.sources_used,
      message: `Generated optimal CV using content from ${result.sources_used} indexed CV version(s)`,
      tailored_cv: result.cv_content,
    };

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(response, null, 2),
        },
      ],
    };
  } catch (error) {
    return errorResponse(
      `Smart CV generation failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

// =============================================================================
// Helper Functions
// =============================================================================

/**
 * Create a standardized error response
 */
function errorResponse(
  message: string
): { content: Array<{ type: string; text: string }> } {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            error: true,
            message,
          },
          null,
          2
        ),
      },
    ],
  };
}
