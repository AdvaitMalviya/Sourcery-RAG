import logging
import asyncio
import httpx
from bs4 import BeautifulSoup
from ddgs import DDGS

logger = logging.getLogger(__name__)

async def fetch_and_scrape_page(url: str) -> str:
    """Fetches the url and parses the text using BeautifulSoup in a background thread."""
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:

        try:
        
            response = await client.get(url)
            response.raise_for_status()

            def parse_html():
                soup = BeautifulSoup(response.text, "html.parser")

                for tag in soup(["script", "style", "nav", "header", "footer", "aside"]):
                    tag.extract()

                return " ".join(soup.stripped_strings)[:2000]
        
            return await asyncio.to_thread(parse_html)
        
        except Exception as e:
            logger.warning(f"Web scraping failed for {url}: {str(e)}")
            return ""
        
async def perform_web_search(query: str, num_results: int = 5) -> list[dict]:
    """Queries the web (via ddgs) and concurrently scrapes the top URLs.

    ddgs.text() is synchronous and raises (DDGSException/TimeoutException) when
    it finds nothing, so the search call is isolated. We keep BOTH the ``body``
    snippet and the scraped page text: answer/score boxes and other fresh facts
    often live in the snippet but get stripped out of the static-HTML scrape, so
    using only the scrape silently drops them.
    """
    # ddgs.text() is blocking I/O -> keep it off the event loop.
    def run_search():
        with DDGS(timeout=10) as ddgs:
            return ddgs.text(query, max_results=num_results)

    try:
        search_results = await asyncio.to_thread(run_search)
    except Exception as e:
        logger.warning(f"Web search returned no results for '{query}': {str(e)}")
        return []

    if not search_results:
        return []

    urls = [item.get("href", "") for item in search_results]

    # Scrape the pages concurrently.
    scrape_tasks = [fetch_and_scrape_page(u) for u in urls]
    scraped_texts = await asyncio.gather(*scrape_tasks)

    results = []
    for item, scraped in zip(search_results, scraped_texts):
        # Keep snippet AND page text — the snippet often holds the answer/score
        # box the scrape strips. Snippet first so it leads the context.
        snippet = item.get("body", "").strip()
        scraped = scraped.strip()
        text = "\n".join(t for t in (snippet, scraped) if t)
        if text:
            results.append({
                "title": item.get("title", ""),
                "url": item.get("href", ""),
                "text": text,
            })

    logger.info(f"Web search for '{query}' -> {len(results)} usable results")
    return results