"""Write data/prompts.json: the model prompts as Waymark sends them, and the planner input of one logged run.

Reads the instruction constants from milestone3/apps/server/src (verbatim) and the first planner request of
case T04, Waymark on Sonnet 5.5, run 1, from ../technical/results/full-1/W.jsonl. Run from this folder:
    python3 tools/make_prompts.py
"""
import json
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent.parent
SRC = HERE.parent.parent / "milestone3" / "apps" / "server" / "src"
RUN = HERE.parent / "technical" / "results" / "full-1" / "W.jsonl"


def literals(block):
    """The single-quoted string literals of a TypeScript array, in order, unescaped."""
    out = []
    for m in re.finditer(r"'((?:[^'\\]|\\.)*)'", block):
        out.append(m.group(1).replace("\\'", "'").replace('\\"', '"'))
    return out


def array_const(path, name):
    """The prompt as one text, split into sentences (the source splits it into lines mid-sentence)."""
    text = (SRC / path).read_text()
    start = text.index(f"export const {name} = [")
    end = text.index("].join(' ')", start)
    joined = " ".join(literals(text[start:end]))
    return re.split(r'(?<=[.!?:])\s+(?=[A-Z"])', joined)


def planner():
    text = (SRC / "planner" / "prompt.ts").read_text()
    body = text.split("export const instruction = `", 1)[1].split("`", 1)[0]
    intro, rules = body.split("\n\nRules\n", 1)
    return {"intro": intro.strip(), "rules": [r[2:].strip() for r in rules.strip().split("\n") if r.startswith("- ")]}


def t04_input():
    for line in RUN.open():
        run = json.loads(line)
        if run["caseId"] == "T04" and run["run"] == 1:
            text = run["requests"][0]["messages"][1]["content"][0]["text"]
            head, body = text.split("\n", 1)
            data = json.loads(body)
            c = lambda v: json.dumps(v, ensure_ascii=False, separators=(", ", ": "))
            day3 = data["itinerary"][2]
            excerpt = "\n".join([
                "{" + c("request") + ": " + c(data["request"]) + ",",
                " " + c("candidates") + ": [ … " + c(next(x for x in data["candidates"] if x["id"] == "bamboo")) + " … ],",
                " " + c("sources") + ": [ …",
                *("   " + c(x) + "," for x in data["sources"] if x["id"] in ("m2", "ky2", "m6")),
                "   … ],",
                " " + c("itinerary") + ": [ … {" + c("day") + ": 3, " + c("stops") + ": " + c(day3["stops"]) + ",",
                "   " + c("split") + ": " + c(day3["split"]) + ", … } ] }",
            ])
            return {
                "excerpt": excerpt,
                "head": head,
                "chars": len(text),
                "input_tokens": run["usage"]["inputTokens"],
                "keys": list(data),
                "request": data["request"],
                "candidate": next(c for c in data["candidates"] if c["id"] == "bamboo"),
                "sources": [s for s in data["sources"] if s["id"] in ("m2", "ky2", "m6")],
                "day3": data["itinerary"][2],
            }
    raise SystemExit("T04 run 1 not found")


prompts = {
    "planner": planner(),
    "extract": array_const("memory/extract.ts", "extractInstruction"),
    "ground": array_const("memory/extract.ts", "groundInstruction"),
    "summarize": array_const("memory/extract.ts", "summarizeInstruction"),
    "interpret": array_const("memory/assist.ts", "interpretInstruction"),
    "search": array_const("memory/assist.ts", "searchInstruction"),
    "travel": array_const("routes/web-estimate.ts", "travelInstruction"),
    "t04": t04_input(),
}
(HERE / "data" / "prompts.json").write_text(json.dumps(prompts, ensure_ascii=False, indent=1) + "\n")
print("planner rules:", len(prompts["planner"]["rules"]), "| T04 input chars:", prompts["t04"]["chars"])
