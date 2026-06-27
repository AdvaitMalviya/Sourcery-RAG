import os

from google import genai
from dotenv import load_dotenv

load_dotenv()

client = genai.Client(
    api_key=os.getenv("GEMINI_API_KEY")
)

EMBEDDING_MODEL = "models/gemini-embedding-001"

# Gemini's batch embedding endpoint rejects requests with more than 100 items
# (BatchEmbedContentsRequest: "at most 100 requests can be in one batch").
EMBED_BATCH_SIZE = 100


def generate_embeddings_with_usage(texts: list[str]) -> tuple[list[list[float]], int]:
    """Generates embeddings in safe batches and returns the actual tokens consumed by the API."""
    if not texts:
        return [], 0

    embeddings: list[list[float]] = []
    total_tokens_consumed = 0

    # Split into <=100-item batches; the API caps each call at 100.
    for start in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[start : start + EMBED_BATCH_SIZE]

        response = client.models.embed_content(
            model=EMBEDDING_MODEL,
            contents=batch,
            config={
                "output_dimensionality": 768
            }
        )

        embeddings.extend(e.values for e in response.embeddings)

        # The embed_content response carries token stats only on Vertex AI
        # Enterprise (response.embeddings[i].statistics / response.metadata are
        # None on the Gemini Developer API). So ask count_tokens for the actual
        # token count of this batch.
        token_response = client.models.count_tokens(
            model=EMBEDDING_MODEL,
            contents=batch,
        )
        if token_response.total_tokens:
            total_tokens_consumed += int(token_response.total_tokens)

    return embeddings, total_tokens_consumed