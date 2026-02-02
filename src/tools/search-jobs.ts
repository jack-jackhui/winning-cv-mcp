import { LinkedInScraper, Job as LinkedInJob } from "../scrapers/linkedin.js";
import { SeekScraper, Job as SeekJob } from "../scrapers/seek.js";

export const searchJobsSchema = {
  type: "object" as const,
  properties: {
    keywords: {
      type: "string",
      description: "Search keywords for job titles and descriptions",
    },
    location: {
      type: "string",
      description: "Location to search for jobs (e.g., 'Sydney, Australia' or 'Melbourne, VIC')",
    },
    sources: {
      type: "array",
      items: {
        type: "string",
        enum: ["linkedin", "seek"],
      },
      description: "Job sources to search. Defaults to both ['linkedin', 'seek']",
      default: ["linkedin", "seek"],
    },
    salary_min: {
      type: "number",
      description: "Minimum salary filter (optional, mainly for Seek)",
    },
    days_old: {
      type: "number",
      description: "Maximum age of job postings in days. Defaults to 14",
      default: 14,
    },
  },
  required: ["keywords", "location"],
};

interface SearchJobsArgs {
  keywords: string;
  location: string;
  sources?: string[];
  salary_min?: number;
  days_old?: number;
}

interface JobResult {
  title: string;
  company: string;
  location: string;
  url: string;
  salary?: string;
  posted_date?: string;
  source: string;
}

export async function searchJobs(
  args: unknown
): Promise<{ content: Array<{ type: string; text: string }> }> {
  const {
    keywords,
    location,
    sources = ["linkedin", "seek"],
    salary_min,
    days_old = 14,
  } = args as SearchJobsArgs;

  const allJobs: JobResult[] = [];
  const errors: string[] = [];

  // Search LinkedIn
  if (sources.includes("linkedin")) {
    try {
      console.error(`Searching LinkedIn for "${keywords}" in "${location}"...`);
      const linkedinScraper = new LinkedInScraper({
        headless: true,
        cookiesPath: process.env.LINKEDIN_COOKIES_PATH || "./cookies/linkedin_cookies.json",
      });

      const linkedinJobs = await linkedinScraper.searchJobs(
        keywords,
        location,
        days_old
      );

      for (const job of linkedinJobs) {
        allJobs.push({
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          salary: job.salary,
          posted_date: job.posted_date,
          source: "linkedin",
        });
      }

      console.error(`Found ${linkedinJobs.length} jobs from LinkedIn`);
    } catch (error) {
      const errorMsg = `LinkedIn search failed: ${error instanceof Error ? error.message : String(error)}`;
      console.error(errorMsg);
      errors.push(errorMsg);
    }
  }

  // Search Seek
  if (sources.includes("seek")) {
    try {
      console.error(`Searching Seek for "${keywords}" in "${location}"...`);
      const seekScraper = new SeekScraper({
        headless: true,
      });

      const seekJobs = await seekScraper.searchJobs(
        keywords,
        location,
        salary_min,
        days_old
      );

      for (const job of seekJobs) {
        allJobs.push({
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          salary: job.salary,
          posted_date: job.posted_date,
          source: "seek",
        });
      }

      console.error(`Found ${seekJobs.length} jobs from Seek`);
    } catch (error) {
      const errorMsg = `Seek search failed: ${error instanceof Error ? error.message : String(error)}`;
      console.error(errorMsg);
      errors.push(errorMsg);
    }
  }

  // Prepare response
  const response = {
    total_jobs: allJobs.length,
    jobs: allJobs,
    errors: errors.length > 0 ? errors : undefined,
  };

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(response, null, 2),
      },
    ],
  };
}
