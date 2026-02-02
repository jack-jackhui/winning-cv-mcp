import { parseCV } from "../utils/cv-parser.js";
import { JobFetcher, FetchedJob } from "../utils/job-fetcher.js";
import OpenAI from "openai";

export const analyzeJobSchema = {
  type: "object" as const,
  properties: {
    job_url: {
      type: "string",
      description:
        "URL of the job posting to analyze (LinkedIn, Seek, Indeed, etc.)",
    },
    job_details: {
      type: "object",
      properties: {
        title: { type: "string", description: "Job title" },
        company: { type: "string", description: "Company name" },
        description: { type: "string", description: "Full job description" },
        location: { type: "string", description: "Job location (optional)" },
        salary: { type: "string", description: "Salary information (optional)" },
      },
      description:
        "Alternatively, provide job details directly instead of a URL",
    },
    cv_path: {
      type: "string",
      description:
        "Path to the CV file for fit assessment (supports PDF, DOCX, TXT, or MD formats)",
    },
  },
  required: ["cv_path"],
  oneOf: [
    { required: ["job_url"] },
    { required: ["job_details"] },
  ],
};

interface JobDetails {
  title?: string;
  company?: string;
  description?: string;
  location?: string;
  salary?: string;
}

interface AnalyzeJobArgs {
  job_url?: string;
  job_details?: JobDetails;
  cv_path: string;
}

/**
 * Detailed job analysis result
 */
interface JobAnalysis {
  job: {
    title: string;
    company: string;
    location: string;
    url?: string;
    salary?: string;
  };
  fit_assessment: {
    overall_score: number; // 1-10 scale
    summary: string;
    recommendation: "strong_apply" | "apply" | "consider" | "skip";
  };
  strengths: {
    category: string;
    details: string;
  }[];
  gaps: {
    category: string;
    details: string;
    severity: "critical" | "moderate" | "minor";
    mitigation?: string;
  }[];
  red_flags: {
    flag: string;
    explanation: string;
  }[];
  cover_letter_angles: {
    angle: string;
    talking_points: string[];
  }[];
  key_requirements: {
    requirement: string;
    met: boolean;
    evidence?: string;
  }[];
}

interface AnalyzeJobResponse {
  analysis: JobAnalysis;
  cv_file: string;
  errors?: string[];
}

// Initialize OpenAI client
let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "OPENAI_API_KEY environment variable is not set. Please set it to use job analysis features."
      );
    }
    openaiClient = new OpenAI({ apiKey });
  }
  return openaiClient;
}

export async function analyzeJob(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const { job_url, job_details, cv_path } = args as AnalyzeJobArgs;

  const errors: string[] = [];

  // Validate inputs
  if (!cv_path) {
    return errorResponse("cv_path is required");
  }

  if (!job_url && !job_details) {
    return errorResponse("Either job_url or job_details must be provided");
  }

  if (job_details && !job_details.description) {
    return errorResponse(
      "job_details.description is required when providing job_details directly"
    );
  }

  // Step 1: Parse the CV
  console.error(`Parsing CV from: ${cv_path}`);
  let cvText: string;
  let cvFilename: string;

  try {
    const parsedCV = await parseCV(cv_path);
    cvText = parsedCV.text;
    cvFilename = parsedCV.filename;
    console.error(
      `Successfully parsed CV (${parsedCV.format}): ${cvFilename} (${cvText.length} characters)`
    );
  } catch (error) {
    return errorResponse(
      `Failed to parse CV: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  // Step 2: Get job details (fetch from URL or use provided)
  let job: FetchedJob;

  if (job_url) {
    console.error(`Fetching job details from: ${job_url}`);
    const jobFetcher = new JobFetcher({ headless: true });

    try {
      job = await jobFetcher.fetchJob(job_url);
    } finally {
      await jobFetcher.close();
    }

    if (job.error) {
      return errorResponse(`Failed to fetch job: ${job.error}`);
    }

    if (!job.description || job.description.trim().length < 50) {
      return errorResponse(
        "Job description too short or missing. Try providing job_details directly."
      );
    }
  } else {
    // Use provided job details
    job = {
      url: "",
      title: job_details!.title || "Unknown Position",
      company: job_details!.company || "Unknown Company",
      location: job_details!.location || "",
      description: job_details!.description!,
      salary: job_details!.salary,
    };
  }

  console.error(`Analyzing job: ${job.title} at ${job.company}`);

  // Step 3: Perform deep analysis using OpenAI
  try {
    const analysis = await performDeepAnalysis(cvText, job);

    const response: AnalyzeJobResponse = {
      analysis,
      cv_file: cvFilename,
      errors: errors.length > 0 ? errors : undefined,
    };

    console.error(`Analysis complete for: ${job.title}`);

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
      `Analysis failed: ${error instanceof Error ? error.message : String(error)}`,
      errors
    );
  }
}

/**
 * Perform deep analysis of job fit using OpenAI
 */
async function performDeepAnalysis(
  cvText: string,
  job: FetchedJob
): Promise<JobAnalysis> {
  const client = getOpenAIClient();

  const systemPrompt = `You are an expert career advisor and recruiter with deep experience in job matching and application strategy.
Perform a comprehensive analysis of a candidate's fit for a specific job.

Your analysis must be thorough, actionable, and honest. Consider:
- Technical skill alignment
- Experience level and relevance
- Industry/domain expertise
- Soft skills and cultural fit
- Career trajectory fit
- Potential concerns from the employer's perspective

Provide your response as valid JSON with this exact structure:
{
  "fit_assessment": {
    "overall_score": <number 1-10>,
    "summary": "<2-3 sentence assessment>",
    "recommendation": "<one of: strong_apply, apply, consider, skip>"
  },
  "strengths": [
    {
      "category": "<category like 'Technical Skills', 'Experience', 'Domain Knowledge', etc.>",
      "details": "<specific strength explanation>"
    }
  ],
  "gaps": [
    {
      "category": "<category>",
      "details": "<specific gap explanation>",
      "severity": "<critical|moderate|minor>",
      "mitigation": "<optional: how to address this in application>"
    }
  ],
  "red_flags": [
    {
      "flag": "<potential concern>",
      "explanation": "<why this might be a red flag for the employer>"
    }
  ],
  "cover_letter_angles": [
    {
      "angle": "<main theme/angle for cover letter>",
      "talking_points": ["<point 1>", "<point 2>", "<point 3>"]
    }
  ],
  "key_requirements": [
    {
      "requirement": "<specific job requirement>",
      "met": <true|false>,
      "evidence": "<optional: evidence from CV if met>"
    }
  ]
}

Guidelines:
- Score 9-10: Excellent match, should definitely apply
- Score 7-8: Strong match, good candidate
- Score 5-6: Moderate match, worth considering
- Score 3-4: Weak match, significant gaps
- Score 1-2: Poor match, unlikely to succeed
- Provide 3-6 strengths with specific evidence
- Identify 2-5 gaps with honest severity assessments
- List any red flags honestly (0-3 typically)
- Suggest 2-3 cover letter angles with actionable talking points
- Extract and assess 5-10 key requirements from the job posting
- Be specific and reference actual content from CV and job description
- IMPORTANT: Your response MUST be valid JSON only`;

  const userPrompt = `## Job Details
**Title:** ${job.title}
**Company:** ${job.company}
${job.location ? `**Location:** ${job.location}` : ""}
${job.salary ? `**Salary:** ${job.salary}` : ""}
${job.url ? `**URL:** ${job.url}` : ""}

**Full Job Description:**
${job.description}

---

## Candidate's CV/Resume
${cvText}

---

Perform your comprehensive analysis and provide the JSON response:`;

  const response = await client.chat.completions.create({
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.4,
    max_tokens: 3000,
    response_format: { type: "json_object" },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error("Empty response from OpenAI");
  }

  const parsed = parseAnalysisResponse(content);

  return {
    job: {
      title: job.title || "Unknown Position",
      company: job.company || "Unknown Company",
      location: job.location || "",
      url: job.url || undefined,
      salary: job.salary,
    },
    ...parsed,
  };
}

/**
 * Parse and validate the OpenAI analysis response
 */
function parseAnalysisResponse(responseText: string): Omit<JobAnalysis, "job"> {
  let parsed: Record<string, unknown>;

  try {
    parsed = JSON.parse(responseText);
  } catch {
    // Try to extract JSON from response
    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      parsed = JSON.parse(jsonMatch[0]);
    } else {
      throw new Error("Could not parse JSON from response");
    }
  }

  // Validate and normalize fit_assessment
  const fitAssessment = parsed.fit_assessment as Record<string, unknown> | undefined;
  const validatedFitAssessment = {
    overall_score: Math.min(10, Math.max(1, Number(fitAssessment?.overall_score) || 5)),
    summary: String(fitAssessment?.summary || "Analysis not available"),
    recommendation: validateRecommendation(fitAssessment?.recommendation),
  };

  // Validate strengths
  const strengths = Array.isArray(parsed.strengths)
    ? parsed.strengths.map((s: Record<string, unknown>) => ({
        category: String(s.category || "General"),
        details: String(s.details || ""),
      }))
    : [];

  // Validate gaps
  const gaps = Array.isArray(parsed.gaps)
    ? parsed.gaps.map((g: Record<string, unknown>) => ({
        category: String(g.category || "General"),
        details: String(g.details || ""),
        severity: validateSeverity(g.severity),
        mitigation: g.mitigation ? String(g.mitigation) : undefined,
      }))
    : [];

  // Validate red_flags
  const redFlags = Array.isArray(parsed.red_flags)
    ? parsed.red_flags.map((r: Record<string, unknown>) => ({
        flag: String(r.flag || ""),
        explanation: String(r.explanation || ""),
      }))
    : [];

  // Validate cover_letter_angles
  const coverLetterAngles = Array.isArray(parsed.cover_letter_angles)
    ? parsed.cover_letter_angles.map((c: Record<string, unknown>) => ({
        angle: String(c.angle || ""),
        talking_points: Array.isArray(c.talking_points)
          ? c.talking_points.map((p: unknown) => String(p))
          : [],
      }))
    : [];

  // Validate key_requirements
  const keyRequirements = Array.isArray(parsed.key_requirements)
    ? parsed.key_requirements.map((k: Record<string, unknown>) => ({
        requirement: String(k.requirement || ""),
        met: Boolean(k.met),
        evidence: k.evidence ? String(k.evidence) : undefined,
      }))
    : [];

  return {
    fit_assessment: validatedFitAssessment,
    strengths,
    gaps,
    red_flags: redFlags,
    cover_letter_angles: coverLetterAngles,
    key_requirements: keyRequirements,
  };
}

function validateRecommendation(
  value: unknown
): "strong_apply" | "apply" | "consider" | "skip" {
  const valid = ["strong_apply", "apply", "consider", "skip"];
  const str = String(value).toLowerCase().replace(/\s+/g, "_");
  return valid.includes(str)
    ? (str as "strong_apply" | "apply" | "consider" | "skip")
    : "consider";
}

function validateSeverity(value: unknown): "critical" | "moderate" | "minor" {
  const valid = ["critical", "moderate", "minor"];
  const str = String(value).toLowerCase();
  return valid.includes(str) ? (str as "critical" | "moderate" | "minor") : "moderate";
}

/**
 * Create an error response
 */
function errorResponse(
  message: string,
  additionalErrors?: string[]
): { content: Array<{ type: string; text: string }> } {
  const errors = additionalErrors ? [message, ...additionalErrors] : [message];

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(
          {
            error: message,
            errors,
          },
          null,
          2
        ),
      },
    ],
  };
}
