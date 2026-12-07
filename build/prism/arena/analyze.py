"""Final, fixed-sample reciprocal comparison with seed-block confidence intervals."""
import argparse
import json
from pathlib import Path
import numpy as np


def analyze(directory):
    manifest = json.loads((directory / "manifest.json").read_text())
    records = [json.loads(line) for line in (directory / "games.jsonl").read_text().splitlines()]
    keys = [(row["seed"], row["seat"], row["direction"]) for row in records]
    if len(set(keys)) != len(keys):
        raise ValueError("Duplicate games")
    grouped = {}
    for row in records:
        grouped.setdefault(row["seed"], []).append(row)
    expected = {(seat, direction) for seat in range(4) for direction in ["one-prism", "one-lua"]}
    if len(records) != manifest["expected_games"] or len(grouped) != manifest["seeds"]:
        raise ValueError("The predeclared full sample is not complete")
    samples = []
    for seed in sorted(grouped):
        rows = grouped[seed]
        if {(row["seat"], row["direction"]) for row in rows} != expected:
            raise ValueError("Incomplete seed block")
        metrics = []
        for direction in ["one-prism", "one-lua"]:
            values = [row["scores"][row["seat"]] for row in rows if row["direction"] == direction]
            metrics.extend([np.mean([value[0] for value in values]), np.mean([value[1] for value in values]),
                            np.mean([value[1] == 1 for value in values]), np.mean([value[1] == 4 for value in values])])
        samples.append(metrics)
    values = np.asarray(samples)
    values = np.column_stack([values, (values[:, 0] - values[:, 4]) / 2])
    rng = np.random.default_rng(517)
    resampled = np.concatenate([values[rng.integers(len(values), size=(100, len(values)))].mean(1) for _ in range(100)])
    confidence = np.quantile(resampled, [.025, .975], axis=0)
    means = values.mean(0)
    output = dict(status="complete", games=len(records), seed_blocks=len(grouped), bootstrap_replicates=10000,
                  bootstrap_unit="complete eight-game seed block", model_decisions=sum(row["model_decisions"] for row in records))
    for index, direction in enumerate(["one-prism", "one-lua"]):
        rows = [row for row in records if row["direction"] == direction]
        outcome = [row["scores"][row["seat"]] for row in rows]
        output[direction] = dict(games=len(rows), rank_counts=[sum(int(value[1]) == rank for value in outcome) for rank in range(1, 5)])
        for column, name in enumerate(["mean_pt", "mean_rank", "first_rate", "fourth_rate"]):
            at = index * 4 + column
            output[direction][name] = dict(mean=float(means[at]), ci95=confidence[:, at].tolist())
        output[direction]["dealins_per_discard"] = sum(row[2] for row in outcome) / sum(row[3] for row in outcome)
    output["reciprocal_pt_contrast"] = dict(mean=float(means[8]), ci95=confidence[:, 8].tolist(),
        definition="0.5 * (Prism solo mean pt - Lua solo mean pt); not a single-lineup score")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    result = analyze(args.directory)
    print(json.dumps(result, indent=2))
    (args.directory / "analysis.json").write_text(json.dumps(result, indent=2) + "\n")
