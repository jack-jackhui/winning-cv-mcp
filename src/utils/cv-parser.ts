import * as fs from "fs";
import * as path from "path";

/**
 * Parsed CV content
 */
export interface ParsedCV {
  text: string;
  format: "pdf" | "docx" | "txt" | "md";
  filename: string;
}

/**
 * Parse a CV file and extract its text content.
 * Supports PDF, DOCX, TXT, and MD formats.
 */
export async function parseCV(cvPath: string): Promise<ParsedCV> {
  const absolutePath = path.resolve(cvPath);

  if (!fs.existsSync(absolutePath)) {
    throw new Error(`CV file not found: ${absolutePath}`);
  }

  const ext = path.extname(absolutePath).toLowerCase();
  const filename = path.basename(absolutePath);

  let text: string;
  let format: ParsedCV["format"];

  switch (ext) {
    case ".pdf":
      text = await extractPdfText(absolutePath);
      format = "pdf";
      break;

    case ".docx":
      text = await extractDocxText(absolutePath);
      format = "docx";
      break;

    case ".txt":
    case ".md":
      text = await extractPlainText(absolutePath);
      format = ext === ".md" ? "md" : "txt";
      break;

    default:
      throw new Error(
        `Unsupported CV format: ${ext}. Supported formats: PDF, DOCX, TXT, MD`
      );
  }

  // Clean up extracted text
  text = cleanText(text);

  if (!text || text.trim().length === 0) {
    throw new Error(`Failed to extract text from CV: ${filename}`);
  }

  return { text, format, filename };
}

/**
 * Extract text from a PDF file using pdf-parse
 */
async function extractPdfText(filePath: string): Promise<string> {
  try {
    const { PDFParse } = await import("pdf-parse");
    const dataBuffer = fs.readFileSync(filePath);

    // Initialize PDFParse with the file data
    const pdfParser = new PDFParse({ data: dataBuffer });
    const result = await pdfParser.getText();

    // Return concatenated text from all pages
    return result.text || "";
  } catch (error) {
    console.error(`PDF extraction failed: ${error}`);
    throw new Error(
      `Failed to parse PDF file: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Extract text from a DOCX file using mammoth
 */
async function extractDocxText(filePath: string): Promise<string> {
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ path: filePath });

    if (result.messages.length > 0) {
      const warnings = result.messages
        .filter((m) => m.type === "warning")
        .map((m) => m.message);
      if (warnings.length > 0) {
        console.error(`DOCX warnings: ${warnings.join(", ")}`);
      }
    }

    return result.value;
  } catch (error) {
    console.error(`DOCX extraction failed: ${error}`);
    throw new Error(
      `Failed to parse DOCX file: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Extract text from a plain text or markdown file
 */
async function extractPlainText(filePath: string): Promise<string> {
  try {
    // Try UTF-8 first, then fallback to latin1
    try {
      return fs.readFileSync(filePath, "utf-8");
    } catch {
      return fs.readFileSync(filePath, "latin1");
    }
  } catch (error) {
    throw new Error(
      `Failed to read text file: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

/**
 * Clean extracted text by removing excessive whitespace and normalizing line breaks
 */
function cleanText(text: string): string {
  return (
    text
      // Normalize line endings
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      // Remove excessive blank lines (more than 2 consecutive)
      .replace(/\n{3,}/g, "\n\n")
      // Remove excessive spaces
      .replace(/[ \t]{2,}/g, " ")
      // Trim whitespace from each line
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      // Final trim
      .trim()
  );
}
