def reciprocal_rank_fusion(ranked_lists: list[list[dict]], k: int = 60) -> list[dict]:
    fused_scores = {}

    for ranked_list in ranked_lists:
        for rank, result in enumerate(ranked_list, start=1):
            key = f"{result['document_id']}_{result['chunk_index']}"
            if key not in fused_scores:
                fused_scores[key] = {"result": result, "score": 0.0}
            fused_scores[key]["score"] += 1 / (k + rank)

    fused_results = []
    for value in fused_scores.values():
        result = value["result"].copy()
        result["score"] = value["score"]
        fused_results.append(result)

    fused_results.sort(key=lambda x: x["score"], reverse=True)
    return fused_results
