# GEO content patterns

Four rewrites that do most of the work, plus the schema skeletons worth pasting.

## 1. Answer-first opening

**Before**
> At Acme, we believe that modern teams deserve tools that work the way they do. That's why
> we've spent the last decade reimagining what a workflow platform can be.

**After**
> Acme is a workflow platform for operations teams of 20–200 people. Customers cut manual
> handoffs by 34% on average within the first quarter (n=120, 2025 client survey).

The second version survives extraction on its own. The first only makes sense with three more
paragraphs of context, which is exactly what gets dropped when a page becomes a citation.

## 2. Question-shaped headings

| Before | After |
|---|---|
| Our Approach | How does the audit work in the first 15 days? |
| Benefits | What savings should a 40,000 sq ft site expect? |
| Pricing | What does it cost, and what is the payback period? |
| Why Us | Why fixed fee instead of a percentage of savings? |

Rule of thumb: write the heading as the prompt a buyer would type, then answer it in the
first sentence underneath.

## 3. Chunking for passage retrieval

**Before** — one 240-word paragraph covering pricing, scope, timeline, and exclusions.

**After** — four paragraphs, each ≤80 words, each with a bolded lead sentence:

```
**Scope.** Three sites, 15 working days, on-site time-and-motion study included.
**Price.** Fixed $12,000. No success fee.
**Timeline.** Kickoff to readout in 15 working days; implementation support 90 days.
**Exclusions.** Racking procurement and WMS configuration are not included.
```

Retrieval works on passages. One idea per paragraph means one clean quotable unit.

## 4. Evidence density

Every claim that could be checked should carry a number, a date, and a source.

**Weak:** "We have helped many clients save money."
**Strong:** "Median identified savings across 140 audits (2019–2026) was 11.3% of annual
warehouse spend, per our internal audit dataset."

Name the dataset even when it is your own. "Our data, n=140, 2019–2026" is citable.
"Industry-leading results" is not.

---

## Schema skeletons

### Organization (home page, once)

```json
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": "https://example.com/#org",
  "name": "Example Analytics",
  "url": "https://example.com/",
  "logo": "https://example.com/logo.png",
  "description": "One sentence, same wording everywhere.",
  "foundingDate": "2019-03-01",
  "address": {
    "@type": "PostalAddress",
    "addressLocality": "Chicago",
    "addressRegion": "IL",
    "addressCountry": "US"
  },
  "sameAs": [
    "https://www.wikidata.org/wiki/Q00000000",
    "https://www.linkedin.com/company/example-analytics",
    "https://www.crunchbase.com/organization/example-analytics"
  ]
}
```

`sameAs` is the highest-value field in the entire file. It is how a model confirms that your
site, your LinkedIn, and your Wikidata entry are the same entity.

### Article / editorial page

```json
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Under 110 characters",
  "datePublished": "2026-03-11",
  "dateModified": "2026-11-04",
  "author": {
    "@type": "Person",
    "name": "Real Name",
    "jobTitle": "Head of Supply Chain",
    "url": "https://example.com/authors/real-name"
  },
  "publisher": { "@id": "https://example.com/#org" },
  "about": { "@type": "Thing", "name": "Warehouse cost management" }
}
```

Named humans with job titles outperform brand bylines. Authority attaches to people.

### FAQPage — only for questions actually answered on the page

```json
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [{
    "@type": "Question",
    "name": "How long does a warehouse cost audit take?",
    "acceptedAnswer": {
      "@type": "Answer",
      "text": "Fifteen working days from kickoff to readout for up to three sites."
    }
  }]
}
```

Do not mark up questions you do not answer in visible copy. That is a spam signal, and the
mismatch is easy for a model to detect.

### Service / Product with offers

```json
{
  "@context": "https://schema.org",
  "@type": "Service",
  "name": "Warehouse cost audit",
  "provider": { "@id": "https://example.com/#org" },
  "areaServed": "US",
  "offers": [
    { "@type": "Offer", "name": "Standard", "price": "12000", "priceCurrency": "USD" }
  ]
}
```

Prices in schema get surfaced in answers far more often than prices in prose. If you publish
pricing at all, publish it machine-readably.

---

## What to write in llms.txt

Keep it short and honest. It is a routing hint, not a sales page.

```
# Example Analytics

> Fixed-fee warehouse cost audits for mid-market distributors ($20M-$200M revenue).

## Primary sources
- How the audit works: https://example.com/
- Pricing and scope: https://example.com/pricing

## Notes
- Single entity, founded March 2019, Chicago.
- All figures from our own dataset (n=140), not industry averages.
```
