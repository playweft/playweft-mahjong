"""Prism v760 versus the pinned game Lua AI, using the game engine for all rules."""
import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import time

import numpy as np
from lupa import LuaRuntime

ROOT = Path(__file__).resolve().parent
SCORE = struct.Struct("<fBHH")
JAVA = ROOT / "jdk-21.0.13.1+2/bin/java"
BRIDGE = None
LUA = None


def plain(value):
    if hasattr(value, "items"):
        pairs = list(value.items())
        if not pairs:
            return []
        if all(isinstance(k, int) for k, _ in pairs):
            return [plain(value[i]) for i in range(1, len(value) + 1)]
        return {k.decode() if isinstance(k, bytes) else k: plain(v) for k, v in pairs}
    return value.decode() if isinstance(value, bytes) else value


def rpc(command):
    BRIDGE.stdin.write(json.dumps(command, separators=(",", ":")) + "\n")
    BRIDGE.stdin.flush()
    line = BRIDGE.stdout.readline()
    if not line:
        raise RuntimeError(f"Prism bridge exited with {BRIDGE.poll()}")
    reply = json.loads(line)
    if "error" in reply:
        (ROOT / f"failed-command-{os.getpid()}.json").write_text(json.dumps(command))
        raise RuntimeError(reply["error"])
    return reply


def initialize():
    global BRIDGE, LUA
    LUA = LuaRuntime(unpack_returned_tuples=True, encoding=None)
    LUA.execute((ROOT / "game-arena.lua").read_bytes())
    native = ROOT / "native-reference"
    environment = dict(os.environ, PYTORCH_LIBRARY_PATH=str(native), OMP_NUM_THREADS="1",
                       OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1")
    environment["LD_LIBRARY_PATH"] = str(native) + ":" + environment.get("LD_LIBRARY_PATH", "")
    stderr = (ROOT / f"worker-{os.getpid()}.log").open("a")
    BRIDGE = subprocess.Popen(
        [str(JAVA), "-Xmx1g", "-cp", "classes:prism.jar",
         "com.epsilon.prism.policy.PrismBridge", "weights/epsilon-prism-v760",
         f"corpus/worker-{os.getpid()}"],
        cwd=ROOT, env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=stderr, text=True, bufsize=1,
    )
    ready = BRIDGE.stdout.readline()
    if json.loads(ready) != {"ready": True}:
        raise RuntimeError("Prism initialization failed: " + ready)


def unpack(payload):
    rows = []
    offset = 0
    while offset < len(payload):
        seat, _, size = struct.unpack_from("<BiB", payload, offset)
        offset += 6
        codes = payload[offset:offset + size]
        offset += size
        obs_size = struct.unpack_from("<H", payload, offset)[0]
        offset += 2 + obs_size
        rows.append((seat, codes))
    assert offset == len(payload)
    return rows


def public_events(events, seat):
    result = []
    for source in events:
        event = dict(source)
        if event["type"] == "start_kyoku":
            event["tehais"] = [hand if i == seat else ["?"] * 13
                               for i, hand in enumerate(event["tehais"])]
        elif event["type"] == "tsumo" and event["actor"] != seat:
            event["pai"] = "?"
        result.append(event)
    return result


def game(job):
    seed, seat, direction, dump = job
    start = time.monotonic()
    key = f"{seed}-{seat}-{direction}"
    env = LUA.globals().prism_reset(seed)
    payload = LUA.globals().ach_prepare(env)
    cursors = [0] * 4
    selected_count = 0
    actions = 0
    while isinstance(payload, bytes):
        choices = []
        rows = unpack(payload)
        for slot, (actor, codes) in enumerate(rows, 1):
            index = actor - 1
            prism = index == seat if direction == "one-prism" else index != seat
            if not prism:
                choices.append(0)
                continue
            all_events = plain(env[b"events"])
            events = public_events(all_events[cursors[index]:], index)
            cursors[index] = len(all_events)
            menu = [plain(LUA.globals().prism_menu(env, slot, code)) for code in codes]
            reply = rpc(dict(key=key + f"-{index}", seat=index, events=events, actions=menu,
                             dump=dump and selected_count < 24))
            snapshot = plain(LUA.globals().prism_snapshot(env, actor))
            for field in ("hand", "melds", "wall"):
                if reply[field] != snapshot[field]:
                    raise RuntimeError(json.dumps(dict(job=job, field=field, expected=snapshot[field],
                                                       observed=reply[field], events=events[-6:])))
            picked = reply["selected"]
            assert 0 <= picked < len(codes)
            choices.append(codes[picked])
            selected_count += 1
        actions += len(rows)
        payload = LUA.globals().prism_apply(env, bytes(choices))
        if isinstance(payload, tuple):
            payload, scores, hands, fallback = payload
            if payload is None:
                break
    else:
        raise RuntimeError("Unexpected initial terminal state")
    if fallback:
        raise RuntimeError(f"Baseline fallback count must remain zero: {fallback}")
    if len(scores) != 4 * SCORE.size:
        raise RuntimeError("Malformed match result")
    outcome = [SCORE.unpack_from(scores, i * SCORE.size) for i in range(4)]
    assert sorted(int(row[1]) for row in outcome) == [1, 2, 3, 4]
    for actor in range(4):
        if cursors[actor]:
            rpc({"key": key + f"-{actor}", "close": True})
    return dict(seed=seed, seat=seat, direction=direction, scores=outcome, hands=hands,
                actions=actions, model_decisions=selected_count, seconds=time.monotonic()-start,
                time_utc=datetime.now(timezone.utc).isoformat())


def summarize(records, seeds):
    grouped = {}
    for row in records:
        grouped.setdefault(row["seed"], []).append(row)
    complete = [rows for rows in grouped.values() if len(rows) == 8]
    results = {}
    for direction in ("one-prism", "one-lua"):
        rows = [row for row in records if row["direction"] == direction]
        if rows:
            values = np.array([row["scores"][row["seat"]] for row in rows])
            results[direction] = dict(games=len(rows), mean_pt=float(values[:, 0].mean()),
                                      mean_rank=float(values[:, 1].mean()),
                                      rank_counts=np.bincount(values[:, 1].astype(int), minlength=5)[1:].tolist())
    if complete:
        effects = []
        for rows in complete:
            prism = [r["scores"][r["seat"]] for r in rows if r["direction"] == "one-prism"]
            lua = [r["scores"][r["seat"]] for r in rows if r["direction"] == "one-lua"]
            effects.append((np.mean([s[0] for s in prism]) - np.mean([s[0] for s in lua]))/2)
        values = np.array(effects)
        rng = np.random.default_rng(517)
        bootstrap = np.concatenate([values[rng.integers(len(values), size=(100, len(values)))].mean(1)
                                    for _ in range(100)])
        results["paired_prism_pt_advantage"] = dict(mean=float(values.mean()),
            ci95=np.quantile(bootstrap, [.025, .975]).tolist(), completed_seed_blocks=len(complete))
    results["target_seed_blocks"] = seeds
    results["status"] = "complete" if len(complete) == seeds else "running"
    return results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seeds", type=int, default=512)
    parser.add_argument("--workers", type=int, default=16)
    parser.add_argument("--output", default="comparison")
    parser.add_argument("--smoke", action="store_true")
    args = parser.parse_args()
    output = ROOT / args.output
    output.mkdir(exist_ok=True)
    journal = output / "games.jsonl"
    records = [json.loads(line) for line in journal.read_text().splitlines()] if journal.exists() else []
    done = {(r["seed"], r["seat"], r["direction"]) for r in records}
    jobs = [(1_071_000_001 + i*11939, seat, direction, args.smoke)
            for i in range(args.seeds) for direction in ("one-prism", "one-lua") for seat in range(4)
            if (1_071_000_001 + i*11939, seat, direction) not in done]
    manifest = dict(seeds=args.seeds, workers=args.workers, seed_start=1_071_000_001,
                    seed_stride=11939, directions=["one-prism", "one-lua"], seats=[0,1,2,3],
                    expected_games=args.seeds*8, engine="game current Lua engine",
                    lua_sha256=hashlib.sha256((ROOT/"src/game/rules/game.lua").read_bytes()).hexdigest(),
                    prism_sha256=hashlib.sha256((ROOT/"weights/epsilon-prism-v760/m0/weights.bin").read_bytes()).hexdigest())
    manifest["adapter_sha256"] = {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest()
        for name in ["arena.py", "arena_bridge.lua", "engine.lua", "Observation.java", "PrismBridge.java"]}
    manifest["primary_analysis"] = "All 512 seed blocks, fixed in advance; report both reciprocal mean pt/rank and seed-block bootstrap 95% intervals. No early stopping on strength."
    manifest["rules_note"] = "Unmodified Playweft rules; observation adapter supports immediately public open-kan dora. Opponent concealed hands/draws are masked before Prism. Lua ai_action is applied verbatim; any fallback or mismatched observation fails the run."
    (output/"manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    with journal.open("a", buffering=1) as journal_file, ProcessPoolExecutor(
        max_workers=args.workers, initializer=initialize
    ) as pool:
        pending = {pool.submit(game, job): job for job in jobs}
        for future in as_completed(pending):
            try:
                row = future.result()
            except Exception:
                for remaining in pending:
                    remaining.cancel()
                raise
            records.append(row)
            journal_file.write(json.dumps(row)+"\n")
            journal_file.flush()
            summary = summarize(records, args.seeds)
            tmp = output/"summary.tmp"
            tmp.write_text(json.dumps(summary, indent=2)+"\n")
            tmp.replace(output/"summary.json")
            print(json.dumps({"event":"game","completed":len(records),"total":args.seeds*8,
                              "job":pending[future],"seconds":round(row["seconds"],2),
                              "summary":summary}), flush=True)


if __name__ == "__main__":
    main()
