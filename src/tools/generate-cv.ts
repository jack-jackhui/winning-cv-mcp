import { parseCV } from "../utils/cv-parser.js";
import { JobFetcher, FetchedJob } from "../utils/job-fetcher.js";
import OpenAI from "openai";

export const generateCVSchema = {
  type: "object" as const,
  properties: {
    cv_path: {
      type: "string",
      description:
        "Path to the base CV file to tailor (supports PDF, DOCX, TXT, or MD formats)",
    },
    job_url: {
      type: "string",
      description:
        "URL of the job posting to tailor the CV for (LinkedIn, Seek, Indeed, etc.)",
    },
    job_details: {
      type: "object",
      properties: {
        title: { type: "string", description: "Job title" },
        company: { type: "string", description: "Company name" },
        description: { type: "string", description: "Full job description" },
        location: { type: "string", description: "Job location (optional)" },
      },
      description:
        "Alternatively, provide job details directly instead of a URL",
    },
    output_format: {
      type: "string",
      enum: ["markdown", "plain_text", "structured"],
      description:
        "Output format for the tailored CV. Default is 'markdown'",
      default: "markdown",
    },
    focus_areas: {
      type: "array",
      items: { type: "string" },
      description:
        "Optional specific areas to emphasize (e.g., ['leadership', 'technical skills', 'project management'])",
    },
    tone: {
      type: "string",
      enum: ["professional", "creative", "technical", "executive"],
      description: "Tone/style for the CV. Default is 'professional'",
      default: "professional",
    },
  },
  required: ["cv_path"],
  oneOf: [{ required: ["job_url"] }, { required: ["job_details"] }],
};

interface JobDetails {
  title?: string;
  company?: string;
  description?: string;
  location?: string;
}

interface GenerateCVArgs {
  cv_path: string;
  job_url?: string;
  job_details?: JobDetails;
  output_format?: "markdown" | "plain_text" | "structured";
  focus_areas?: string[];
  tone?: "professional" | "creative" | "technical" | "executive";
}

/**
 * Structured CV section
 */
interface CVSection {
  title: string;
  content: string;
}

/**
 * Structured CV output
 */
interface StructuredCV {
  header: {
    name: string;
    title: string;
    contact: string;
  };
  summary: string;
  sections: CVSection[];
}

/**
 * Generated CV response
 */
interface GenerateCVResponse {
  tailored_cv: string | StructuredCV;
  output_format: string;
  target_job: {
    title: string;
    company: string;
    url?: string;
  };
  original_cv_file: string;
  tailoring_notes: {
    keywords_emphasized: string[];
    skills_highlighted: string[];
    experience_reframed: string[];
  };
  errors?: string[];
}

// Initialize OpenAI client
let openaiClient: OpenAI | null = null;

function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "OPENAI_API_KEY environment variable is not set. Please set it to use CV generation features."
      );
    }
    openaiClient = new OpenAI({ apiKey });
  }
  return openaiClient;
}

export async function generateCV(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const {
    cv_path,
    job_url,
    job_details,
    output_format = "markdown",
    focus_areas = [],
    tone = "professional",
  } = args as GenerateCVArgs;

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

  // Step 1: Parse the base CV
  console.error(`Parsing base CV from: ${cv_path}`);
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
    };
  }

  console.error(`Generating tailored CV for: ${job.title} at ${job.company}`);

  // Step 3: Generate tailored CV using OpenAI
  try {
    const result = await generateTailoredCV(
      cvText,
      job,
      output_format,
      focus_areas,
      tone
    );

    const response: GenerateCVResponse = {
      tailored_cv: result.cv,
      output_format,
      target_job: {
        title: job.title || "Unknown Position",
        company: job.company || "Unknown Company",
        url: job.url || undefined,
      },
      original_cv_file: cvFilename,
      tailoring_notes: result.notes,
      errors: errors.length > 0 ? errors : undefined,
    };

    console.error(`CV generation complete for: ${job.title}`);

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
      `CV generation failed: ${error instanceof Error ? error.message : String(error)}`,
      errors
    );
  }
}

interface TailoredCVResult {
  cv: string | StructuredCV;
  notes: {
    keywords_emphasized: string[];
    skills_highlighted: string[];
    experience_reframed: string[];
  };
}

/**
 * Generate a tailored CV using OpenAI
 */
async function generateTailoredCV(
  cvText: string,
  job: FetchedJob,
  outputFormat: "markdown" | "plain_text" | "structured",
  focusAreas: string[],
  tone: "professional" | "creative" | "technical" | "executive"
): Promise<TailoredCVResult> {
  const client = getOpenAIClient();

  const formatInstructions = getFormatInstructions(outputFormat);
  const toneGuidelines = getToneGuidelines(tone);

  const systemPrompt = `You are an expert CV/resume writer and career coach. Your task is to tailor a candidate's existing CV to better match a specific job posting.

## Guidelines:
1. PRESERVE all factual information from the original CV - do not invent or fabricate experience
2. REFRAME existing experience to emphasize relevant aspects for this specific role
3. HIGHLIGHT skills and achievements that directly relate to the job requirements
4. USE keywords and phrases from the job description where appropriate
5. PRIORITIZE sections based on what's most relevant to this position
6. MAINTAIN honesty - only emphasize what's actually in the original CV
7. OPTIMIZE for ATS (Applicant Tracking Systems) by including relevant keywords naturally

## Tone:
${toneGuidelines}

${focusAreas.length > 0 ? `## Focus Areas:\nPay special attention to these areas: ${focusAreas.join(", ")}` : ""}

## Output Format:
${formatInstructions}

## Your Response Must Include:
1. The tailored CV content in the specified format
2. A JSON object with tailoring notes containing:
   - keywords_emphasized: List of key terms from job description you incorporated
   - skills_highlighted: Skills from original CV that you emphasized
   - experience_reframed: How you repositioned experience to match the role

Respond with a JSON object containing:
{
  "tailored_cv": <string or structured object based on format>,
  "notes": {
    "keywords_emphasized": ["keyword1", "keyword2", ...],
    "skills_highlighted": ["skill1", "skill2", ...],
    "experience_reframed": ["description of change 1", "description of change 2", ...]
  }
}

IMPORTANT: Your response MUST be valid JSON only.`;

  const userPrompt = `## Target Job

**Title:** ${job.title}
**Company:** ${job.company}
${job.location ? `**Location:** ${job.location}` : ""}

**Job Description:**
${job.description}

---

## Original CV/Resume to Tailor

${cvText}

---

Generate a tailored CV optimized for this specific role. Remember to preserve all factual information while reframing and emphasizing relevant experience.`;

  const response = await client.chat.completions.create({
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    temperature: 0.5,
    max_tokens: 4000,
    response_format: { type: "json_object" },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error("Empty response from OpenAI");
  }

  return parseGeneratedCV(content, outputFormat);
}

function getFormatInstructions(
  format: "markdown" | "plain_text" | "structured"
): string {
  switch (format) {
    case "markdown":
      return `Output the CV in clean Markdown format with:
- # for name/header
- ## for section titles (Summary, Experience, Skills, Education, etc.)
- **Bold** for job titles and company names
- Bullet points for achievements and responsibilities
- Clear section separation`;

    case "plain_text":
      return `Output the CV in clean plain text format with:
- Clear section headers in CAPS
- Consistent spacing and alignment
- Dashes or asterisks for bullet points
- No special formatting characters`;

    case "structured":
      return `Output the CV as a structured JSON object with:
{
  "header": {
    "name": "Full Name",
    "title": "Professional Title",
    "contact": "Email, Phone, Location"
  },
  "summary": "Professional summary paragraph",
  "sections": [
    {
      "title": "Section Name (e.g., Experience, Skills, Education)",
      "content": "Section content"
    }
  ]
}`;
  }
}

function getToneGuidelines(
  tone: "professional" | "creative" | "technical" | "executive"
): string {
  switch (tone) {
    case "professional":
      return "Use a professional, polished tone. Focus on achievements and impact. Use action verbs and quantifiable results where possible.";

    case "creative":
      return "Use a more dynamic, engaging tone that showcases creativity and personality while remaining professional. Emphasize innovative thinking and unique contributions.";

    case "technical":
      return "Use a technical, precise tone. Emphasize technical skills, methodologies, tools, and technical achievements. Include specific technologies and measurable outcomes.";

    case "executive":
      return "Use an executive, strategic tone. Focus on leadership, business impact, strategic initiatives, and organizational achievements. Emphasize vision and transformation.";
  }
}

function parseGeneratedCV(
  responseText: string,
  outputFormat: "markdown" | "plain_text" | "structured"
): TailoredCVResult {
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

  // Extract CV content
  let cv: string | StructuredCV;

  if (outputFormat === "structured") {
    // Parse structured CV
    const tailoredCv = parsed.tailored_cv as Record<string, unknown>;
    cv = {
      header: {
        name: String((tailoredCv?.header as Record<string, unknown>)?.name || ""),
        title: String((tailoredCv?.header as Record<string, unknown>)?.title || ""),
        contact: String((tailoredCv?.header as Record<string, unknown>)?.contact || ""),
      },
      summary: String(tailoredCv?.summary || ""),
      sections: Array.isArray(tailoredCv?.sections)
        ? tailoredCv.sections.map((s: Record<string, unknown>) => ({
            title: String(s.title || ""),
            content: String(s.content || ""),
          }))
        : [],
    };
  } else {
    // String format (markdown or plain_text)
    cv = String(parsed.tailored_cv || "");
  }

  // Extract notes
  const notes = parsed.notes as Record<string, unknown> | undefined;
  const tailoringNotes = {
    keywords_emphasized: Array.isArray(notes?.keywords_emphasized)
      ? notes.keywords_emphasized.map((k: unknown) => String(k))
      : [],
    skills_highlighted: Array.isArray(notes?.skills_highlighted)
      ? notes.skills_highlighted.map((s: unknown) => String(s))
      : [],
    experience_reframed: Array.isArray(notes?.experience_reframed)
      ? notes.experience_reframed.map((e: unknown) => String(e))
      : [],
  };

  return {
    cv,
    notes: tailoringNotes,
  };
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
