import OpenAI from "openai";

/**
 * Result of job-CV matching analysis
 */
export interface MatchResult {
  score: number; // 1-10 scale
  strengths: string[]; // Key matching factors
  gaps: string[]; // Areas where CV doesn't match or could improve
}

/**
 * Job information for matching
 */
export interface JobInfo {
  title: string;
  company: string;
  description: string;
  url: string;
  location?: string;
}

// Initialize OpenAI client (uses OPENAI_API_KEY env var by default)
let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "OPENAI_API_KEY environment variable is not set. Please set it to use job matching features."
      );
    }
    openaiClient = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL || undefined });
  }
  return openaiClient;
}

/**
 * Score how well a CV matches a job description using OpenAI
 */
export async function scoreJobMatch(
  cvText: string,
  job: JobInfo
): Promise<MatchResult> {
  const client = getOpenAIClient();

  const systemPrompt = `You are an expert recruiter and career advisor. Analyze the match between a CV/resume and a job description.

Your task is to evaluate how well the candidate's background matches the job requirements.

Consider these factors:
- Skills alignment (technical and soft skills)
- Experience relevance and level
- Industry/domain knowledge
- Qualifications and certifications
- Cultural fit indicators

Provide a response in valid JSON format with these exact keys:
{
  "score": <number between 1-10>,
  "strengths": ["strength 1", "strength 2", ...],
  "gaps": ["gap 1", "gap 2", ...]
}

Scoring guide:
- 9-10: Excellent match - candidate exceeds requirements
- 7-8: Strong match - candidate meets most requirements well
- 5-6: Moderate match - candidate meets some requirements
- 3-4: Weak match - significant gaps in requirements
- 1-2: Poor match - candidate unlikely to be suitable

IMPORTANT:
- Be objective and specific in your analysis
- List 2-5 concrete strengths
- List 2-5 specific gaps or areas for improvement
- Your response MUST be valid JSON only, no markdown or extra text`;

  const userPrompt = `## Job Details
**Title:** ${job.title}
**Company:** ${job.company}
${job.location ? `**Location:** ${job.location}` : ""}

**Description:**
${job.description}

---

## Candidate's CV/Resume
${cvText}

---

Analyze the match and provide your JSON response:`;

  try {
    const response = await client.chat.completions.create({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.3, // Lower temperature for more consistent scoring
      max_tokens: 1000,
      response_format: { type: "json_object" },
    });

    const content = response.choices[0]?.message?.content;
    if (!content) {
      throw new Error("Empty response from OpenAI");
    }

    return parseMatchResponse(content);
  } catch (error) {
    console.error(`OpenAI API error: ${error}`);
    throw new Error(
      `Failed to score job match: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Parse and validate the OpenAI response
 */
function parseMatchResponse(responseText: string): MatchResult {
  try {
    // Try direct JSON parse first
    const parsed = JSON.parse(responseText);
    return validateAndNormalizeResult(parsed);
  } catch {
    // Try to extract JSON from markdown code blocks
    const jsonMatch = responseText.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[1]);
      return validateAndNormalizeResult(parsed);
    }

    // Try to find raw JSON object
    const rawJsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (rawJsonMatch) {
      const parsed = JSON.parse(rawJsonMatch[0]);
      return validateAndNormalizeResult(parsed);
    }

    throw new Error("Could not parse JSON from response");
  }
}

/**
 * Validate and normalize the parsed result
 */
function validateAndNormalizeResult(parsed: unknown): MatchResult {
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Response is not an object");
  }

  const obj = parsed as Record<string, unknown>;

  // Validate and clamp score
  let score = Number(obj.score);
  if (isNaN(score)) {
    throw new Error("Invalid score value");
  }
  score = Math.min(10, Math.max(1, score));

  // Validate strengths
  const strengths = Array.isArray(obj.strengths)
    ? obj.strengths.filter((s): s is string => typeof s === "string")
    : [];

  // Validate gaps (might be called "gaps" or "improvement_suggestions")
  let gaps: string[] = [];
  if (Array.isArray(obj.gaps)) {
    gaps = obj.gaps.filter((g): g is string => typeof g === "string");
  } else if (Array.isArray(obj.improvement_suggestions)) {
    gaps = obj.improvement_suggestions.filter(
      (g): g is string => typeof g === "string"
    );
  }

  return {
    score: Math.round(score * 10) / 10, // Round to 1 decimal place
    strengths,
    gaps,
  };
}

/**
 * Batch score multiple jobs against a CV (with rate limiting)
 */
export async function scoreMultipleJobs(
  cvText: string,
  jobs: JobInfo[],
  delayMs: number = 500
): Promise<Map<string, MatchResult>> {
  const results = new Map<string, MatchResult>();

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    try {
      console.error(`Scoring job ${i + 1}/${jobs.length}: ${job.title}`);
      const result = await scoreJobMatch(cvText, job);
      results.set(job.url, result);

      // Rate limiting delay (skip for last item)
      if (i < jobs.length - 1 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    } catch (error) {
      console.error(
        `Failed to score job "${job.title}": ${error instanceof Error ? error.message : String(error)}`
      );
      // Continue with other jobs even if one fails
    }
  }

  return results;
}
