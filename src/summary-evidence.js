// Derive a verifiable basis for an AI summary from the page evidence that
// was actually fetched locally. The quote is copied verbatim from that
// evidence, never generated, so a reader can check the summary against it.
// Basis kinds match the product spec: page evidence, or an inference from
// the bookmark title and URL when no page content was available.
const MAX_QUOTE_CHARS = 140;

/**
 * `page` is a fetchPageEvidence result ({status, title, description, text}).
 * Returns {basis, evidenceQuote}: 'page-text' with the opening of the page
 * text, 'page-description' with the page description, or 'title-url' with an
 * empty quote when nothing usable was fetched. Never throws on bad input:
 * unusable evidence degrades to a title/URL inference.
 */
export function deriveSummaryEvidence(page) {
  if (!page || typeof page !== 'object' || page.status !== 'ok') {
    return { basis: 'title-url', evidenceQuote: '' };
  }
  const text = typeof page.text === 'string' ? page.text.trim() : '';
  if (text) return { basis: 'page-text', evidenceQuote: text.slice(0, MAX_QUOTE_CHARS) };
  const description = typeof page.description === 'string' ? page.description.trim() : '';
  if (description) return { basis: 'page-description', evidenceQuote: description.slice(0, MAX_QUOTE_CHARS) };
  return { basis: 'title-url', evidenceQuote: '' };
}
