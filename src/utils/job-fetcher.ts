import { chromium, Browser, BrowserContext } from "playwright";
import * as cheerio from "cheerio";

/**
 * Fetched job information
 */
export interface FetchedJob {
  url: string;
  title: string;
  company: string;
  location: string;
  description: string;
  salary?: string;
  error?: string;
}

/**
 * Fetcher configuration
 */
export interface JobFetcherConfig {
  headless?: boolean;
  timeout?: number;
}

const DEFAULT_CONFIG: Required<JobFetcherConfig> = {
  headless: true,
  timeout: 30000,
};

/**
 * Fetch job descriptions from URLs using Playwright
 */
export class JobFetcher {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private config: Required<JobFetcherConfig>;

  constructor(config: JobFetcherConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  private async init(): Promise<void> {
    if (this.browser) return;

    this.browser = await chromium.launch({
      headless: this.config.headless,
    });

    this.context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      viewport: { width: 1920, height: 1080 },
    });
  }

  /**
   * Fetch a single job from a URL
   */
  async fetchJob(url: string): Promise<FetchedJob> {
    await this.init();
    if (!this.context) throw new Error("Browser not initialized");

    const page = await this.context.newPage();
    try {
      // Determine the job site from URL
      const urlLower = url.toLowerCase();
      let result: FetchedJob;

      if (urlLower.includes("linkedin.com")) {
        result = await this.fetchLinkedInJob(page, url);
      } else if (urlLower.includes("seek.com")) {
        result = await this.fetchSeekJob(page, url);
      } else if (urlLower.includes("indeed.com")) {
        result = await this.fetchIndeedJob(page, url);
      } else {
        // Generic fallback
        result = await this.fetchGenericJob(page, url);
      }

      return result;
    } catch (error) {
      return {
        url,
        title: "",
        company: "",
        location: "",
        description: "",
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      await page.close();
    }
  }

  /**
   * Fetch multiple jobs from URLs
   */
  async fetchJobs(urls: string[]): Promise<FetchedJob[]> {
    const results: FetchedJob[] = [];

    for (let i = 0; i < urls.length; i++) {
      const url = urls[i];
      console.error(`Fetching job ${i + 1}/${urls.length}: ${url}`);

      const job = await this.fetchJob(url);
      results.push(job);

      // Small delay between requests
      if (i < urls.length - 1) {
        await this.randomDelay(1000, 2000);
      }
    }

    return results;
  }

  /**
   * Fetch job from LinkedIn
   */
  private async fetchLinkedInJob(
    page: Awaited<ReturnType<BrowserContext["newPage"]>>,
    url: string
  ): Promise<FetchedJob> {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: this.config.timeout,
    });
    await this.randomDelay(2000, 3000);

    const html = await page.content();
    const $ = cheerio.load(html);

    // LinkedIn selectors
    const title =
      $("h1.top-card-layout__title").text().trim() ||
      $("h1.topcard__title").text().trim() ||
      $("h1").first().text().trim() ||
      "";

    const company =
      $("a.topcard__org-name-link").text().trim() ||
      $("span.topcard__flavor").first().text().trim() ||
      $("a.top-card-layout__second-subline").text().trim() ||
      "";

    const location =
      $("span.topcard__flavor--bullet").text().trim() ||
      $("span.top-card-layout__second-subline").text().trim() ||
      "";

    // Try multiple description selectors
    let description =
      $(".description__text").text().trim() ||
      $("div.show-more-less-html__markup").text().trim() ||
      $(".core-section-container__content").text().trim() ||
      "";

    // Clean up description
    description = this.cleanDescription(description);

    return {
      url,
      title,
      company,
      location,
      description,
    };
  }

  /**
   * Fetch job from Seek
   */
  private async fetchSeekJob(
    page: Awaited<ReturnType<BrowserContext["newPage"]>>,
    url: string
  ): Promise<FetchedJob> {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: this.config.timeout,
    });
    await this.randomDelay(2000, 3000);

    const html = await page.content();
    const $ = cheerio.load(html);

    const title =
      $('h1[data-automation="job-detail-title"]').text().trim() ||
      $("h1").first().text().trim() ||
      "";

    const company =
      $('span[data-automation="advertiser-name"]').text().trim() ||
      $('a[data-automation="advertiser-name"]').text().trim() ||
      "";

    const location =
      $('span[data-automation="job-detail-location"]').text().trim() ||
      $('[data-automation="job-detail-info-bar"] span').first().text().trim() ||
      "";

    const salary = $('span[data-automation="job-detail-salary"]').text().trim();

    let description =
      $('div[data-automation="jobAdDetails"]').text().trim() ||
      $(".yvsb870").text().trim() ||
      $('div[class*="description"]').text().trim() ||
      "";

    description = this.cleanDescription(description);

    return {
      url,
      title,
      company,
      location,
      description,
      salary: salary || undefined,
    };
  }

  /**
   * Fetch job from Indeed
   */
  private async fetchIndeedJob(
    page: Awaited<ReturnType<BrowserContext["newPage"]>>,
    url: string
  ): Promise<FetchedJob> {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: this.config.timeout,
    });
    await this.randomDelay(2000, 3000);

    const html = await page.content();
    const $ = cheerio.load(html);

    const title =
      $("h1.jobsearch-JobInfoHeader-title").text().trim() ||
      $("h1").first().text().trim() ||
      "";

    const company =
      $('[data-testid="inlineCompanyName"]').text().trim() ||
      $("div.jobsearch-CompanyInfoWithoutHeaderImage a").text().trim() ||
      "";

    const location =
      $('[data-testid="job-location"]').text().trim() ||
      $('div[data-testid="inlineLocationName"]').text().trim() ||
      "";

    let description =
      $("#jobDescriptionText").text().trim() ||
      $("div.jobsearch-jobDescriptionText").text().trim() ||
      "";

    description = this.cleanDescription(description);

    return {
      url,
      title,
      company,
      location,
      description,
    };
  }

  /**
   * Generic job fetcher for unknown sites
   */
  private async fetchGenericJob(
    page: Awaited<ReturnType<BrowserContext["newPage"]>>,
    url: string
  ): Promise<FetchedJob> {
    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: this.config.timeout,
    });
    await this.randomDelay(2000, 3000);

    const html = await page.content();
    const $ = cheerio.load(html);

    // Try common selectors
    const title = $("h1").first().text().trim();

    // Look for company in various ways
    let company = "";
    $("a, span, div").each((_, elem) => {
      const text = $(elem).text().trim();
      const className = $(elem).attr("class") || "";
      if (
        className.toLowerCase().includes("company") ||
        className.toLowerCase().includes("employer")
      ) {
        company = text;
        return false; // break
      }
    });

    // Try to find the main content area for description
    let description = "";
    const contentSelectors = [
      '[class*="description"]',
      '[class*="content"]',
      '[class*="details"]',
      "article",
      "main",
    ];

    for (const selector of contentSelectors) {
      const elem = $(selector);
      if (elem.length) {
        description = elem.first().text().trim();
        if (description.length > 200) break;
      }
    }

    description = this.cleanDescription(description);

    return {
      url,
      title,
      company,
      location: "",
      description,
    };
  }

  /**
   * Clean up job description text
   */
  private cleanDescription(text: string): string {
    return (
      text
        // Normalize whitespace
        .replace(/\s+/g, " ")
        // Remove excessive line breaks
        .replace(/\n{3,}/g, "\n\n")
        // Trim
        .trim()
    );
  }

  /**
   * Random delay for rate limiting
   */
  private async randomDelay(minMs: number, maxMs: number): Promise<void> {
    const delay = Math.random() * (maxMs - minMs) + minMs;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  /**
   * Close the browser
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.context = null;
    }
  }
}
