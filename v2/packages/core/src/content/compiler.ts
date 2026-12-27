import { compileSiteMarkdown, type CompiledMarkdown } from '../rendering/markdown.js';
import { parseSiteDocument, type Metadata } from './front-matter.js';

export interface CompiledDocument extends CompiledMarkdown {
  body: string;
  metadata: Metadata;
  firstBodyLine: number;
}

export class DocumentMetadataError extends Error {}

/** Keep metadata and the parsed Markdown result together for every site consumer. */
export function compileSiteDocument(source: string): CompiledDocument {
  let parsed;
  try { parsed = parseSiteDocument(source); }
  catch (error: unknown) {
    throw new DocumentMetadataError(error instanceof Error ? error.message : String(error), { cause: error });
  }
  const { body, metadata } = parsed;
  return { body, metadata, firstBodyLine: source.slice(0, source.length - body.length).split('\n').length, ...compileSiteMarkdown(body) };
}
