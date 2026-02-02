import { parseCV } from "../utils/cv-parser.js";
import { JobFetcher, FetchedJob } from "../utils/job-fetcher.js";
import { scoreJobMatch, MatchResult, JobInfo } from "../ai/openai.js";

export const matchJobsSchema = {
  type: "object" as const,
  properties: {
    cv_path: {
      type: "string",
      description:
        "Path to the CV file (supports PDF, DOCX, TXT, or MD formats)",
    },
    job_urls: {
      type: "array",
      items: {
        type: "string",
      },
      description:
        "Array of job posting URLs to match against the CV (LinkedIn, Seek, Indeed, etc.)",
    },
    threshold: {
      type: "number",
      description:
        "Minimum match score (1-10) to include in results. Default is 7",
      default: 7,
      minimum: 1,
      maximum: 10,
    },
  },
  required: ["cv_path", "job_urls"],
};

interface MatchJobsArgs {
  cv_path: string;
  job_urls: string[];
  threshold?: number;
}

export interface JobMatchResult {
  job: {
    title: string;
    company: string;
    location: string;
    url: string;
    salary?: string;
  };
  score: number;
  strengths: string[];
  gaps: string[];
}

interface MatchJobsResponse {
  total_jobs_analyzed: number;
  jobs_meeting_threshold: number;
  threshold: number;
  cv_file: string;
  matches: JobMatchResult[];
  errors?: string[];
}

export async function matchJobs(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const { cv_path, job_urls, threshold = 7 } = args as MatchJobsArgs;

  const errors: string[] = [];
  const matches: JobMatchResult[] = [];

  // Validate inputs
  if (!cv_path) {
    return errorResponse("cv_path is required");
  }

  if (!job_urls || !Array.isArray(job_urls) || job_urls.length === 0) {
    return errorResponse("job_urls must be a non-empty array of URLs");
  }

  // Validate threshold
  const validThreshold = Math.min(10, Math.max(1, threshold));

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

  // Step 2: Fetch job descriptions from URLs
  console.error(`Fetching ${job_urls.length} job descriptions...`);
  const jobFetcher = new JobFetcher({ headless: true });

  let fetchedJobs: FetchedJob[];
  try {
    fetchedJobs = await jobFetcher.fetchJobs(job_urls);
  } finally {
    await jobFetcher.close();
  }

  // Filter out jobs that failed to fetch
  const validJobs = fetchedJobs.filter((job) => {
    if (job.error) {
      errors.push(`Failed to fetch ${job.url}: ${job.error}`);
      return false;
    }
    if (!job.description || job.description.trim().length < 50) {
      errors.push(
        `Skipping ${job.url}: Job description too short or missing`
      );
      return false;
    }
    return true;
  });

  console.error(
    `Successfully fetched ${validJobs.length}/${job_urls.length} job descriptions`
  );

  if (validJobs.length === 0) {
    return errorResponse("No valid job descriptions could be fetched", errors);
  }

  // Step 3: Score each job against the CV using OpenAI
  console.error(`Scoring ${validJobs.length} jobs against CV...`);

  for (let i = 0; i < validJobs.length; i++) {
    const job = validJobs[i];
    console.error(
      `Scoring job ${i + 1}/${validJobs.length}: ${job.title || "Unknown"} at ${job.company || "Unknown"}`
    );

    try {
      const jobInfo: JobInfo = {
        title: job.title || "Unknown Position",
        company: job.company || "Unknown Company",
        description: job.description,
        url: job.url,
        location: job.location,
      };

      const result: MatchResult = await scoreJobMatch(cvText, jobInfo);

      console.error(`  Score: ${result.score}/10`);

      // Only include jobs meeting the threshold
      if (result.score >= validThreshold) {
        matches.push({
          job: {
            title: job.title || "Unknown Position",
            company: job.company || "Unknown Company",
            location: job.location || "",
            url: job.url,
            salary: job.salary,
          },
          score: result.score,
          strengths: result.strengths,
          gaps: result.gaps,
        });
      }

      // Rate limiting: small delay between API calls
      if (i < validJobs.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    } catch (error) {
      const errorMsg = `Failed to score job ${job.url}: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`  Error: ${errorMsg}`);
      errors.push(errorMsg);
    }
  }

  // Sort matches by score (highest first)
  matches.sort((a, b) => b.score - a.score);

  // Prepare response
  const response: MatchJobsResponse = {
    total_jobs_analyzed: validJobs.length,
    jobs_meeting_threshold: matches.length,
    threshold: validThreshold,
    cv_file: cvFilename,
    matches,
    errors: errors.length > 0 ? errors : undefined,
  };

  console.error(
    `Match complete: ${matches.length}/${validJobs.length} jobs meet threshold of ${validThreshold}`
  );

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(response, null, 2),
      },
    ],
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
