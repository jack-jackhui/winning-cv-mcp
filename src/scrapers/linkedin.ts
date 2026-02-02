import { chromium, Browser, Page, BrowserContext } from "playwright";
import * as cheerio from "cheerio";
import * as fs from "fs";
import * as path from "path";

export interface Job {
  title: string;
  company: string;
  location: string;
  url: string;
  salary?: string;
  posted_date?: string;
  description?: string;
}

export interface LinkedInScraperConfig {
  headless?: boolean;
  cookiesPath?: string;
  maxJobs?: number;
  maxJobsForDescription?: number;
}

interface LinkedInCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

const DEFAULT_CONFIG: Required<LinkedInScraperConfig> = {
  headless: true,
  cookiesPath: "./cookies/linkedin_cookies.json",
  maxJobs: 50,
  maxJobsForDescription: 10,
};

export class LinkedInScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private config: Required<LinkedInScraperConfig>;
  private hasValidSession: boolean = false;

  constructor(config: LinkedInScraperConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  private async init(): Promise<void> {
    this.browser = await chromium.launch({
      headless: this.config.headless,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--disable-infobars",
        "--disable-extensions",
        "--disable-dev-shm-usage",
        "--window-size=1920,1080",
      ],
    });

    this.context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      viewport: { width: 1920, height: 1080 },
    });

    await this.loadCookies();
  }

  private async loadCookies(): Promise<boolean> {
    if (!this.context) return false;

    try {
      if (!fs.existsSync(this.config.cookiesPath)) {
        console.error(
          "No saved LinkedIn cookies found. Will use anonymous scraping."
        );
        console.error(
          "Tip: Provide cookies via the cookiesPath config option."
        );
        return false;
      }

      const cookieData = JSON.parse(
        fs.readFileSync(this.config.cookiesPath, "utf-8")
      );
      const cookies: LinkedInCookie[] = cookieData.cookies || [];

      if (cookies.length === 0) {
        console.error("Cookie file exists but contains no cookies.");
        return false;
      }

      // Navigate to LinkedIn first to set cookie domain
      const page = await this.context.newPage();
      await page.goto("https://www.linkedin.com", { waitUntil: "domcontentloaded" });
      await this.randomDelay(1000, 2000);

      // Convert cookies to Playwright format
      const playwrightCookies = cookies.map((cookie) => ({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain || ".linkedin.com",
        path: cookie.path || "/",
        expires: cookie.expires,
        httpOnly: cookie.httpOnly ?? false,
        secure: cookie.secure ?? true,
        sameSite: cookie.sameSite || ("Lax" as const),
      }));

      await this.context.addCookies(playwrightCookies);
      await page.close();

      console.error(
        `Applied ${cookies.length} LinkedIn cookies to browser session`
      );
      this.hasValidSession = true;
      return true;
    } catch (error) {
      console.error("Failed to load cookies:", error);
      return false;
    }
  }

  private async verifySession(page: Page): Promise<boolean> {
    try {
      const currentUrl = page.url().toLowerCase();
      const loginIndicators = ["authwall", "login", "sign-in"];

      for (const indicator of loginIndicators) {
        if (currentUrl.includes(indicator)) {
          return false;
        }
      }

      // Check for authenticated content
      try {
        await page.waitForSelector(".jobs-search-results", { timeout: 5000 });
        return true;
      } catch {
        // Selector not found
      }

      return this.hasValidSession;
    } catch {
      return false;
    }
  }

  private async acceptCookies(page: Page): Promise<void> {
    try {
      const cookieButton = await page.$(
        "button[data-control-name='ga-cookie.consent.accept.v3']"
      );
      if (cookieButton) {
        await cookieButton.click();
        await this.randomDelay(1000, 2000);
      }
    } catch {
      // Cookie consent not found or couldn't click
    }
  }

  private async handleLoginWall(page: Page): Promise<void> {
    try {
      // Try to dismiss login popup by clicking somewhere on the page
      await page.mouse.click(100, 100);
      await this.randomDelay(2000, 4000);
    } catch {
      // Couldn't dismiss popup
    }
  }

  private async loadAllJobs(page: Page): Promise<void> {
    const maxAttempts = 2;
    let attempts = 0;
    let previousJobCount = 0;

    while (attempts < maxAttempts) {
      // Scroll to bottom
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await this.randomDelay(1000, 2000);

      // Count job cards
      let jobCount = await page.$$eval(
        "[data-job-id], [data-chameleon-result-urn], .base-search-card",
        (els) => els.length
      );

      if (jobCount >= this.config.maxJobs) {
        break;
      }

      if (jobCount > previousJobCount) {
        previousJobCount = jobCount;
        attempts = 0;
      } else {
        attempts++;
      }

      // Try "See more jobs" button
      try {
        const seeMoreButton = await page.$('button:has-text("See more jobs")');
        if (seeMoreButton) {
          await seeMoreButton.click();
          await this.randomDelay(3000, 5000);
          attempts = 0;
        }
      } catch {
        // Button not found
      }

      await this.randomDelay(1000, 2000);
    }
  }

  private extractJobListings(html: string): Job[] {
    const $ = cheerio.load(html);
    const jobs: Job[] = [];

    // Try different selectors for different LinkedIn views
    let jobCards = $("div[data-job-id]");
    let selectorUsed = "authenticated (data-job-id)";

    if (jobCards.length === 0) {
      jobCards = $("div[data-chameleon-result-urn]");
      selectorUsed = "anonymous-new (data-chameleon-result-urn)";
    }

    if (jobCards.length === 0) {
      jobCards = $("div.base-search-card");
      selectorUsed = "anonymous-old (base-search-card)";
    }

    console.error(
      `Using ${selectorUsed} selector: Found ${jobCards.length} job cards`
    );

    jobCards.slice(0, this.config.maxJobs).each((_, card) => {
      const $card = $(card);

      // Extract URL
      let jobUrl = "";
      const jobLink =
        $card.find("a.job-card-container__link[href*='/jobs/view/']").first() ||
        $card.find("a[href*='/jobs/view/']").first() ||
        $card.find("a.base-card__full-link").first();

      if (jobLink.length) {
        jobUrl = jobLink.attr("href") || "";
        if (jobUrl.startsWith("/")) {
          jobUrl = `https://www.linkedin.com${jobUrl}`;
        }
      }

      // Extract title
      let title = "";
      const titleStrong = $card.find(
        "span[aria-hidden='true'] strong"
      );
      if (titleStrong.length) {
        title = titleStrong.text().trim();
      } else {
        const titleSpan = $card.find("span[aria-hidden='true']").first();
        if (titleSpan.length) {
          title = titleSpan.text().trim();
        } else {
          title = $card.find("h3.base-search-card__title").text().trim();
        }
      }

      // Extract company
      let company = "";
      const subtitleElem = $card.find(
        ".artdeco-entity-lockup__subtitle span"
      );
      if (subtitleElem.length) {
        company = subtitleElem.text().trim();
      }
      if (!company) {
        const companyLink =
          $card.find("a[data-tracking-control-name*='company']").first() ||
          $card.find("a[href*='/company/']").first();
        if (companyLink.length) {
          company = companyLink.text().trim();
        }
      }
      if (!company) {
        company =
          $card.find("h4.base-search-card__subtitle a").text().trim() ||
          $card.find("h4.base-search-card__subtitle").text().trim() ||
          $card.find("a.hidden-nested-link").text().trim() ||
          $card.find("span.job-search-card__company-name").text().trim() ||
          "Unknown Company";
      }

      // Extract location
      let location = "";
      const captionElem = $card.find(
        ".artdeco-entity-lockup__caption li span"
      );
      if (captionElem.length) {
        location = captionElem.text().trim();
      }
      if (!location) {
        const metadataElem = $card.find(
          ".job-card-container__metadata-wrapper li span"
        );
        if (metadataElem.length) {
          location = metadataElem.text().trim();
        }
      }
      if (!location) {
        location = $card
          .find("span.job-search-card__location")
          .text()
          .trim();
      }

      // Extract posted date
      const postedDate =
        $card.find("time").text().trim() ||
        $card.find("time.job-search-card__listdate").text().trim();

      if (title || jobUrl) {
        jobs.push({
          title,
          company,
          location,
          url: jobUrl,
          posted_date: postedDate,
        });
      }
    });

    console.error(`Extracted ${jobs.length} job listings`);
    return jobs;
  }

  async searchJobs(
    keywords: string,
    location: string,
    daysOld: number = 14
  ): Promise<Job[]> {
    try {
      await this.init();
      if (!this.context) throw new Error("Browser not initialized");

      const page = await this.context.newPage();

      // Build LinkedIn job search URL
      const timeFilter = this.getTimeFilter(daysOld);
      const searchUrl = this.buildSearchUrl(keywords, location, timeFilter);

      const sessionType = this.hasValidSession ? "authenticated" : "anonymous";
      console.error(
        `Opening LinkedIn search page (${sessionType}): ${searchUrl}`
      );

      await page.goto(searchUrl, { waitUntil: "domcontentloaded" });
      await this.randomDelay(3000, 5000);

      await this.acceptCookies(page);

      if (!this.hasValidSession) {
        await this.handleLoginWall(page);
      } else {
        const isValid = await this.verifySession(page);
        if (!isValid) {
          console.error(
            "Saved session appears invalid. Falling back to anonymous mode."
          );
          this.hasValidSession = false;
          await this.handleLoginWall(page);
        }
      }

      // Wait for job results
      try {
        await page.waitForSelector(".jobs-search-results, .jobs-search-results-list", {
          timeout: 20000,
        });
      } catch {
        console.error("Timeout waiting for job search results");
      }

      await this.loadAllJobs(page);

      const html = await page.content();
      const jobs = this.extractJobListings(html);

      await page.close();
      return jobs;
    } finally {
      await this.close();
    }
  }

  private buildSearchUrl(
    keywords: string,
    location: string,
    timeFilter: string
  ): string {
    const params = new URLSearchParams({
      keywords: keywords,
      location: location,
      f_TPR: timeFilter,
      sortBy: "DD", // Date descending
    });

    return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
  }

  private getTimeFilter(daysOld: number): string {
    // LinkedIn time filters
    if (daysOld <= 1) return "r86400"; // Past 24 hours
    if (daysOld <= 7) return "r604800"; // Past week
    if (daysOld <= 30) return "r2592000"; // Past month
    return ""; // Any time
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
