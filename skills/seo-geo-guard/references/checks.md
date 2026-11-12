# Check catalogue

Every rule below is enforced by `scripts/audit.mjs`. The **Why** column is the part worth
learning — the rule is downstream of a mechanism, and the mechanism is what changes over time.

## Access layer — fatal if broken

| ID | Severity | Rule | Why it matters |
|---|---|---|---|
| `access.robots` | fatal | `robots.txt` exists | Not required by spec, but you cannot declare a sitemap or verify permissions without it. |
| `access.ai-bots` | fatal | No blanket `Disallow: /` for GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, PerplexityBot, Perplexity-User, Google-Extended, Applebot-Extended, CCBot, Bingbot | A blocked crawler means the model falls back to third-party descriptions of you — or to your competitor. Cloudflare and similar started blocking known AI crawlers by default on new domains, so **robots.txt alone does not prove reachability.** Always verify at the CDN/WAF layer. |
| `access.sitemap-declared` | major | `Sitemap:` line in robots.txt | Cheapest discovery signal you control. |
| `access.sitemap` | major | `sitemap.xml` exists | Enumeration path for both classic and AI crawlers. |
| `access.sitemap-lastmod` | minor | `<lastmod>` per URL | Freshness is a retrieval tiebreaker. Stale lastmod teaches engines to distrust the file. |
| `access.llms-txt` | info | `llms.txt` present | Adopted unevenly, not a ranking lever. It is a courtesy file, not a strategy. Included here because clients ask about it constantly. |

## Page layer

| ID | Severity | Rule | Why it matters |
|---|---|---|---|
| `page.noindex` | fatal | Not `noindex` | Obvious, and still the most common cause of "we're invisible". |
| `page.title` | major | 30–60 characters | Long titles get truncated in AI Overview source lists and stacked citations. |
| `page.desc` | major | 70–160 characters | Descriptions are frequently lifted verbatim into AI summaries — write the claim, not the pitch. |
| `page.canonical` | major | Absolute, self-referencing | Mirrored and parameterised URLs split authority and confuse entity resolution. |
| `page.lang` | minor | `<html lang>` set | Resolves locale ambiguity. |
| `page.h1` | major | Exactly one H1 | Multiple H1s blur what the page is about for passage retrieval. |
| `page.questions` | minor | ≥30% of H2s are question-shaped | People prompt in questions; passages under question headings are easier to lift into an answer. |
| `page.answer-first` | major | First paragraph ≤70 words and contains a fact/number/definition | Extraction favours a self-contained opening passage over a slow build-up. |
| `page.chunking` | minor | ≥70% of paragraphs ≤120 words | Retrieval operates on passages, not pages. A 200-word wall cannot be quoted cleanly. |
| `page.evidence` | major | ≥3 numeric claims per 500 words | In the Princeton GEO experiments, adding statistics was the strongest single lift (~+41% visibility). Fact-dense text is quotable text. |
| `page.citations` | minor | ≥1 outbound authoritative link | Pages that reference others get referenced. It signals participation in a knowledge network rather than a dead end. |
| `page.alt` | minor | All images have alt | Multimodal retrieval reads alt text. |
| `page.og` | minor | `og:title` + `og:image` | What chat surfaces and social cards render when your link is shared. |
| `page.schema` | major | Valid JSON-LD present | Removes ambiguity about who you are. Does **not** earn citations by itself. |
| `page.ssr` | major | Mount-point pages ship real static HTML | A `#root`/`#__next` page with under 60 words of server-rendered text is effectively empty to crawlers that do not execute JavaScript. |
| `page.dates` | minor | Visible date + `dateModified` | Undated content is treated as stale on fast-moving topics. |
| `page.thin` | info | ≥300 words of body copy | Thin pages rarely get cited. Consolidate rather than pad. |

## Site layer

| ID | Severity | Rule | Why it matters |
|---|---|---|---|
| `site.dup-titles` | minor | Unique titles | Duplicates compete with each other and flatten coverage. |
| `site.entity-name` | major | One exact brand name across the site | The single most common reason a model cannot resolve a brand as an entity. Inconsistent naming means the model recommends something it can resolve. |
| `site.org-schema` | major | Organization-type schema on the home page | The anchor record for entity resolution. |
| `site.sameAs` | minor | `sameAs` → Wikidata, LinkedIn, Crunchbase | These are the threads a model follows to confirm you are one real thing. |

## What this script cannot check — say so out loud

1. **Authority.** Third-party mentions, reviews, citations in trade press. Roughly the
   dominant factor in whether a model *selects* you, and entirely off-site.
2. **Entity strength in training data.** Whether the base model already knows you. A brand
   with 200 Wikipedia citations wins against a technically perfect newcomer.
3. **Competitive context.** Answers are chosen comparatively. A 95/100 site can lose every
   citation to a 70/100 site if the latter is the one everyone references.
4. **Retrieval-index parity.** Different engines use different indexes. Bing alignment matters
   disproportionately because ChatGPT's retrieval leans on it — a per-engine check is
   manual work.
5. **Actual answer share.** Needs a prompt set and repeated sampling per engine. That is a
   measurement programme, not a build check.

Anything in this list is where the remaining 20% of the job lives, and it is the part that
does not fit in a CI pipeline.
