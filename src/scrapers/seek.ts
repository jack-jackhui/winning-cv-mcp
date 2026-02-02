import { chromium, Browser, Page, BrowserContext } from "playwright";
import * as cheerio from "cheerio";
import type { Cheerio } from "cheerio";
import type { AnyNode } from "domhandler";

export interface Job {
  title: string;
  company: string;
  location: string;
  url: string;
  salary?: string;
  posted_date?: string;
  description?: string;
  work_type?: string;
  classification?: string;
}

export interface SeekScraperConfig {
  headless?: boolean;
  maxJobs?: number;
  maxJobsForDescription?: number;
}

const DEFAULT_CONFIG: Required<SeekScraperConfig> = {
  headless: true,
  maxJobs: 50,
  maxJobsForDescription: 10,
};

export class SeekScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private config: Required<SeekScraperConfig>;

  constructor(config: SeekScraperConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  private async init(): Promise<void> {
    this.browser = await chromium.launch({
      headless: this.config.headless,
    });

    this.context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      viewport: { width: 1920, height: 1080 },
    });
  }

  async searchJobs(
    keywords: string,
    location: string,
    salaryMin?: number,
    daysOld: number = 14
  ): Promise<Job[]> {
    try {
      await this.init();
      if (!this.context) throw new Error("Browser not initialized");

      const page = await this.context.newPage();
      const searchUrl = this.buildSearchUrl(keywords, location, salaryMin, daysOld);

      console.error(`Scraping Seek jobs from URL: ${searchUrl}`);

      await page.goto(searchUrl, { waitUntil: "domcontentloaded" });
      await this.randomDelay(3000, 5000);

      const allJobs: Job[] = [];
      let pageCount = 1;

      while (true) {
        console.error(`Processing page ${pageCount}`);
        await this.randomDelay(1000, 2000);

        const html = await page.content();
        const jobs = await this.extractJobs(html, page);

        console.error(`Found ${jobs.length} jobs on page ${pageCount}`);

        if (jobs.length === 0) {
          console.error("No more jobs found on page");
          break;
        }

        allJobs.push(...jobs);
        console.error(`Total jobs collected so far: ${allJobs.length}`);

        if (allJobs.length >= this.config.maxJobs) {
          console.error(`Reached max jobs limit (${this.config.maxJobs})`);
          break;
        }

        const hasNextPage = await this.handlePagination(page);
        if (!hasNextPage) {
          console.error("No more pages available");
          break;
        }

        pageCount++;
        await this.randomDelay(2000, 4000);
      }

      console.error(`Seek added ${allJobs.length} new jobs`);
      await page.close();
      return allJobs.slice(0, this.config.maxJobs);
    } finally {
      await this.close();
    }
  }

  private buildSearchUrl(
    keywords: string,
    location: string,
    salaryMin?: number,
    daysOld: number = 14
  ): string {
    const params = new URLSearchParams({
      keywords: keywords,
      where: location,
    });

    // Add date filter
    if (daysOld <= 1) {
      params.set("daterange", "1");
    } else if (daysOld <= 3) {
      params.set("daterange", "3");
    } else if (daysOld <= 7) {
      params.set("daterange", "7");
    } else if (daysOld <= 14) {
      params.set("daterange", "14");
    } else if (daysOld <= 30) {
      params.set("daterange", "31");
    }
    // No filter for daysOld > 30 (any time)

    // Add salary filter if provided
    if (salaryMin && salaryMin > 0) {
      params.set("salaryrange", `${salaryMin}-`);
      params.set("salarytype", "annual");
    }

    return `https://www.seek.com.au/jobs?${params.toString()}`;
  }

  private async handlePagination(page: Page): Promise<boolean> {
    try {
      const paginationNav = await page.$('nav[aria-label="Pagination of results"]');
      if (!paginationNav) return false;

      const nextBtn = await page.$(
        'nav[aria-label="Pagination of results"] a[rel*="next"]:not([disabled])'
      );

      if (nextBtn) {
        console.error("Clicking Next page button");
        await nextBtn.click();
        await page.waitForSelector('article[data-testid="job-card"]', {
          timeout: 20000,
        });
        return true;
      }
    } catch (error) {
      console.error("Could not find pagination controls:", error);
    }
    return false;
  }

  private async extractJobs(html: string, page: Page): Promise<Job[]> {
    const $ = cheerio.load(html);
    const jobCards = $('article[data-testid="job-card"]');
    const jobs: Job[] = [];

    for (let i = 0; i < jobCards.length; i++) {
      if (jobs.length >= this.config.maxJobs) break;

      const card = jobCards.eq(i);

      const job: Job = {
        title: this.safeExtract(card, '[data-automation="jobTitle"]'),
        company: this.extractCompany(card),
        location: this.cleanLocation(card),
        salary: this.safeExtract(card, '[data-automation="jobSalary"]'),
        posted_date: this.safeExtract(card, '[data-automation="jobListingDate"]'),
        url: this.getJobUrl(card),
        description: this.safeExtract(card, '[data-testid="job-card-teaser"]'),
        work_type: this.safeExtract(card, '[data-automation="jobWorkType"]'),
        classification: this.safeExtract(card, '[data-automation="jobClassification"]'),
      };

      // Fetch full description for first N jobs
      if (jobs.length < this.config.maxJobsForDescription && job.url) {
        const fullDescription = await this.getFullDescription(page, job.url);
        if (fullDescription) {
          job.description = fullDescription;
        }
      }

      jobs.push(job);
    }

    return jobs;
  }

  private extractCompany(card: Cheerio<AnyNode>): string {
    // First, look for <a> tag with data-automation="jobCompany"
    const companyA = card.find('a[data-automation="jobCompany"]');
    if (companyA.length) {
      return companyA.text().trim();
    }

    // Fallback: any element with data-automation="jobCompany"
    const company = this.safeExtract(card, '[data-automation="jobCompany"]');
    if (company) return company;

    // Fallback: alternative selectors
    const altElem = card.find(".job-company, span.company, strong.company");
    if (altElem.length) {
      return altElem.text().trim();
    }

    // Last resort: job card subtitle
    const subtitle = card.find(".job-card__subtitle");
    if (subtitle.length) {
      return subtitle.text().trim();
    }

    return "Unknown Company";
  }

  private getJobUrl(card: Cheerio<AnyNode>): string {
    try {
      const linkElement = card.find(
        'a[data-automation="jobTitle"][href], a[data-testid="job-card-title"][href]'
      );

      if (!linkElement.length) return "";

      const rawHref = linkElement.attr("href")?.trim() || "";
      if (!rawHref) return "";

      // Clean URL parameters
      const cleanPath = rawHref.split("?")[0].split("#")[0];

      // Construct full URL
      const fullUrl = cleanPath.startsWith("http")
        ? cleanPath
        : `https://www.seek.com.au${cleanPath}`;

      // Validate URL structure
      if (!fullUrl.includes("/job/")) {
        console.error(`Unexpected job URL format: ${fullUrl}`);
        return "";
      }

      return fullUrl;
    } catch (error) {
      console.error("Error extracting job URL:", error);
      return "";
    }
  }

  private cleanLocation(card: Cheerio<AnyNode>): string {
    const locations = card.find('[data-type="location"]');
    return locations
      .map((_, loc) => cheerio.load(loc).text().trim())
      .get()
      .filter(Boolean)
      .join(", ");
  }

  private async getFullDescription(
    page: Page,
    jobUrl: string
  ): Promise<string> {
    if (!jobUrl) return "";

    let newPage: Page | null = null;
    try {
      newPage = await page.context().newPage();
      await newPage.goto(jobUrl, { waitUntil: "domcontentloaded" });
      await this.randomDelay(1500, 2500);

      const html = await newPage.content();
      const $ = cheerio.load(html);

      // Find description container
      let descContainer =
        $('div[data-automation="jobAdDetails"]') ||
        $('div.yvsb870') ||
        $('div[class*="description"]');

      if (descContainer.length) {
        // Remove unwanted elements
        descContainer.find("script, style, button, footer").remove();
        return descContainer.text().trim();
      }

      console.error("Description container not found in HTML");
      return "";
    } catch (error) {
      console.error(`Detail page extraction failed: ${error}`);
      return "";
    } finally {
      if (newPage) {
        try {
          await newPage.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  private safeExtract(
    element: Cheerio<AnyNode>,
    selector: string
  ): string {
    const elem = element.find(selector);
    if (!elem.length) return "";
    return elem.text().trim();
  }

  private async randomDelay(minMs: number, maxMs: number): Promise<void> {
    const delay = Math.random() * (maxMs - minMs) + minMs;
    await new Promise((resolve) => setTimeout(resolve, delay));
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.context = null;
    }
  }
}
