"""Numbers for the technical-evaluation slides.
  python3 tools/make_data.py          (from milestone4/slides/)
Reads milestone4/technical/analysis/out/ and results/, and writes data/technical.json, which
technical_evaluation.typ loads. Run the analysis scripts first (technical/README.md, steps 1-10).
This script only collects numbers; every statistic is computed by the analysis scripts."""
import csv
import json
import statistics
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent          # milestone4/slides
TECH = HERE.parent / 'technical'
sys.path.insert(0, str(TECH / 'analysis'))
from analyze import CONDITIONS, OUT, RESULTS, fmt_p  # noqa: E402
import message_accuracy as ma  # noqa: E402
import tables_zh as tz  # noqa: E402

MODELS = tz.MODELS          # (name, edit run, open-planning run)
EDIT_CASES = tz.EDIT_CASES


def read(path):
    with Path(path).open(newline='', encoding='utf-8') as fh:
        return list(csv.DictReader(fh))


def num(v):
    v = float(v)
    return int(v) if v.is_integer() else v


def f1(v):
    """One decimal, rounded as stats.txt rounds it (Python's format)."""
    return f'{float(v):.1f}'


def f2(v):
    return f'{float(v):.2f}'


def tests():
    """p values the slides quote, keyed by family and comparison."""
    out = {}
    for r in read(OUT / 'tests.csv'):
        out[f"{r['family']} | {r['comparison']}"] = {
            'p': fmt_p(float(r['p'])) if r['p'] != 'nan' else None,
            'p_holm': fmt_p(float(r['p_holm'])) if r['p_holm'] != 'nan' else None,
            'detail': r['detail']}
    return out


def edit():
    summary = {(r['model'], r['condition']): r for r in read(OUT / 'summary.csv')}
    outcome = {(r['model'], r['condition']): r for r in read(OUT / 'failure_outcomes.csv')}
    data, grid = {}, {}
    for m, edit_run, _ in MODELS:
        scores = read(RESULTS / edit_run / 'scores.csv')
        quality = read(RESULTS / edit_run / 'quality.csv')
        data[m], grid[m] = {}, {}
        for c in CONDITIONS:
            s, o = summary[(m, c)], outcome[(m, c)]
            mine = [r for r in scores if r['condition'] == c]
            all3 = sum(1 for case in EDIT_CASES
                       if all(r['success'] == 'true' for r in mine if r['case'] == case))
            secs = sorted(float(r['seconds']) for r in quality if r['condition'] == c)
            data[m][c] = {
                'runs': int(s['runs']), 'successes': int(s['successes']), 'cases': int(s['cases']),
                'all3': all3, 'wrong_plan': int(o['wrong_plan']), 'held_back': int(o['held_back']),
                'no_answer': int(o['no_answer']), 'usd_per_run': float(s['usd_per_run']),
                'repaired': None if s['runs_repaired'] == 'nan' else int(float(s['runs_repaired'])),
                'seconds': secs, 'median_s': statistics.median(secs), 'max_s': max(secs),
                'median_txt': f1(statistics.median(secs)), 'max_txt': f1(max(secs)),
                'usd_txt': f"{float(s['usd_per_run']):.4f}",
                'runs_with_violation': round(float(s['runs_with_any_violation']) * int(s['runs'])),
                'held_kinds': dict(Counter(r['outcome_kind'] for r in mine
                                           if r['success'] != 'true' and r['outcome_kind'] in ('clarify', 'infeasible', 'decline', 'no_change')))}
        # per case, the median seconds of each condition; cases where W is faster than B0 or A1
        med = {c: {case: statistics.median(float(r['seconds']) for r in quality if r['condition'] == c and r['case'] == case)
                   for case in EDIT_CASES} for c in CONDITIONS}
        for other in ('A1', 'B0'):
            data[m]['W'][f'faster_than_{other}'] = sum(med['W'][k] < med[other][k] for k in EDIT_CASES)
            data[m]['W'][f'slower_than_{other}'] = sum(med['W'][k] > med[other][k] for k in EDIT_CASES)
        for case in EDIT_CASES:
            grid[m][case] = {}
            for c in CONDITIONS:
                runs = sorted((r for r in scores if r['condition'] == c and r['case'] == case), key=lambda r: int(r['run']))
                cells = []
                for r in runs:
                    if r['success'] == 'true':
                        cells.append('ok')
                    elif r['outcome_kind'] == 'proposal':
                        cells.append('wrong')
                    elif r['outcome_kind'] in ('clarify', 'infeasible', 'decline', 'no_change'):
                        cells.append('held')
                    else:
                        cells.append('none')
                grid[m][case][c] = cells
    return data, grid


def cases():
    out = []
    for case in EDIT_CASES + [f'P0{i}' for i in range(1, 7)]:
        d = json.loads((TECH / 'cases' / f'{case}.json').read_text(encoding='utf-8'))
        out.append({'id': case, 'title': d['title'], 'kinds': d['expected']['kinds'],
                    'seen': bool(d.get('seenInDevelopment')), 'request': d['request'].get('instruction', '')})
    return out


def open_planning():
    summ = {(r['model'], r['condition']): r for r in read(OUT / 'open_summary.csv')}
    data = {}
    for m, _, open_run in MODELS:
        data[m] = {}
        for c in CONDITIONS:
            s = summ[(m, c)]
            feasible = int(s['feasible'])
            data[m][c] = {
                'answers': int(s['answers']), 'feasible': feasible,
                'coverage': float(s['coverage']), 'extra_travel': float(s['extra_travel']),
                'fare_over': float(s['fare_over']), 'min_buffer': float(s['min_buffer']),
                'legs_under_10': float(s['legs_under_10']), 'delay15': float(s['delay15']),
                'delay30': float(s['delay30']), 'dominated': round(float(s['dominated']) * feasible),
                'median_s': float(s['median_seconds'])}
            d = data[m][c]
            rows = [r for r in read(RESULTS / open_run / 'open-scores.csv') if r['condition'] == c and r['feasible'] == 'true']
            d['min_buffer_median'] = num(statistics.median(float(r['min_buffer']) for r in rows))
            d['txt'] = {'coverage': f2(d['coverage']), 'extra_travel': f1(d['extra_travel']), 'fare_over': f2(d['fare_over']),
                        'min_buffer': f1(d['min_buffer']), 'legs_under_10': f2(d['legs_under_10']),
                        'delay15': f2(d['delay15']), 'delay30': f2(d['delay30']), 'median_s': f1(d['median_s'])}
    ref = json.loads((TECH / 'cases' / 'open-reference.json').read_text(encoding='utf-8'))['cases']
    return data, {k: v['feasiblePlans'] for k, v in ref.items()}, ref


def p03(ref):
    """Sonnet W's first P03 plan against the solver's first plan with all must-go places and 30-minute buffers."""
    trip = json.loads((TECH / 'cases' / 'taipei-open.trip.json').read_text(encoding='utf-8'))
    names = {c['id']: c['label'] for c in trip['memory']['candidates']}
    case = json.loads((TECH / 'cases' / 'P03.json').read_text(encoding='utf-8'))
    date = case['request']['context']['date']
    model = None
    for line in (RESULTS / 'open-sonnet-1' / 'W.jsonl').read_text(encoding='utf-8').splitlines():
        d = json.loads(line) if line.strip() else None
        if d and d['caseId'] == 'P03' and d['run'] == 1:
            day = next(x for x in d['after']['days'] if x['date'] == date)
            model = [{'id': s['candidateId'], 'start': s['start'][11:16], 'end': s['end'][11:16]} for s in day['stops']]
    best = ref['P03']['mostPlacesWith30MinBuffers'][0]
    solver = []
    for part in best['plan'].split(' > '):
        pid, span = part.split(' ')
        a, b = span.split('-')
        solver.append({'id': pid, 'start': a, 'end': b})
    scores = [r for r in read(RESULTS / 'open-sonnet-1' / 'open-scores.csv') if r['case'] == 'P03']
    example = next(r for r in scores if r['condition'] == 'W' and r['run'] == '1')
    return {
        'model_min_buffer': num(example['min_buffer']), 'model_must_go': int(example['must_go']),
        'window': [case['request']['context']['window']['start'][11:16], case['request']['context']['window']['end'][11:16]],
        'model': model, 'solver': solver, 'solver_buffer': best['buffer'], 'max_must_go': ref['P03']['maxMustGo'],
        'names': {k: names[k] for k in {s['id'] for s in model + solver}},
        'sonnet_runs': len(scores), 'sonnet_must_go': sorted({int(r['must_go']) for r in scores}),
        'sonnet_visit_min_per_place': statistics.mean(int(r['visit_min']) / int(r['places']) for r in scores)}


def feasibility():
    """Experiment 4: runs with a time or travel error (same definition as tables_zh.py)."""
    data, kinds = {}, Counter()
    travel_wa1 = warned_wa1 = 0
    for m, edit_run, open_run in MODELS:
        data[m] = {}
        for c in CONDITIONS:
            runs = tz.time_errors(edit_run, open_run, c)
            data[m][c] = {'bad': sum(x[0] for x in runs), 'runs': len(runs), 'travel': sum(x[1] for x in runs),
                          'warned': sum(x[1] and x[2] for x in runs), 'flags': [bool(x[0]) for x in runs]}
            if c != 'B0':
                travel_wa1 += sum(x[1] for x in runs)
                warned_wa1 += sum(x[1] and x[2] for x in runs)
        # kinds of error, per run (a run can have several)
        for r in read(RESULTS / edit_run / 'scores.csv'):
            for col, name in (('v3_travel', 'travel'), ('v3_overlap', 'overlap'), ('v4_closed_hours', 'closed')):
                if int(r[col]) > 0:
                    kinds[name] += 1
        for r in read(RESULTS / open_run / 'open-scores.csv'):
            errs = {e.split(':')[0] + ':' + e.split(':')[1].split('@')[0]
                    for e in r['errors'].split(' ') if e.startswith(tz.OPEN_ERRORS) and (not e.startswith('meal:') or '-slot' in e)}
            for e in errs:
                kinds[{'travel': 'travel', 'time': 'short-visit' if 'short-visit' in e else e, 'meal': 'meal-slot'}[e.split(':')[0]]] += 1
    total = sum(v['bad'] for d in data.values() for v in d.values())
    travel = sum(v['travel'] for d in data.values() for v in d.values())
    return {'by': data, 'total': total, 'travel': travel, 'kinds': dict(kinds),
            'travel_wa1': travel_wa1, 'warned_wa1': warned_wa1}


def messages():
    answers, _, judges = ma.load()
    rated = ma.ratings()
    by = {}
    for m, *_ in MODELS:
        by[m] = {}
        for c in CONDITIONS:
            mine = [a for a in answers if a['model'] == m and a['condition'] == c and a['kind'] not in ma.FAILED]
            flagged = [a for a in mine if a['flags']]
            by[m][c] = {'checked': len(mine), 'flagged': len(flagged),
                        'confirmed': sum(1 for a in flagged if rated.get(a['key'], {}).get('false'))}
    _, judged, other = ma.strata(answers, judges)
    n_flagged = sum(1 for a in answers if a['flags'] and a['kind'] not in ma.FAILED)
    strata, est = [], 0.0
    for kind, name, pool in (('flagged', 'Flagged by the checker', n_flagged),
                             ('sample-judged', 'Not flagged; an LLM judge called it unfaithful', len(judged)),
                             ('sample-other', 'Not flagged, all others', len(other))):
        got = [v for v in rated.values() if v['type'] == kind]
        false = sum(v['false'] for v in got)
        if kind != 'flagged':
            est += false / len(got) * pool
        strata.append({'name': name, 'pool': pool, 'rated': len(got), 'false': false})
    both = [v for v in rated.values() if v['A'] in ('yes', 'no') and v['B'] in ('yes', 'no')]
    t08 = [a for a in answers if a['case'] == 'T08' and a['flags']]
    # the quoted example: Sonnet W, T08, run 3 (the flag text holds the sentence and the plan the answer produces)
    flags = read(OUT / 'message_flags.csv')
    ex = next(r for r in flags if r['model'] == 'Sonnet 5.5' and r['case'] == 'T08' and r['condition'] == 'W' and r['run'] == '3')
    quote = ex['flagged'].split(' in "', 1)[1].split('" -- ', 1)[0]
    plan = []
    for part in ex['flagged'].split('plan: ', 1)[1].split(', '):
        name, date, span = part.rsplit(' ', 2)
        plan.append({'name': name, 'date': date, 'start': span.split('-')[0], 'end': span.split('-')[1]})
    claimed = ex['flagged'].split('"', 2)[1]
    return {'example': {'model': 'Sonnet 5.5', 'condition': 'W', 'case': 'T08', 'run': 3,
                        'quote': quote, 'claimed': claimed, 'plan': plan},
            'by': by, 'strata': strata, 'agree': sum(v['A'] == v['B'] for v in both), 'rated': len(both),
            'est_missed': round(est), 'unflagged': len(judged) + len(other), 'flagged_total': n_flagged,
            'flagged_t08': len(t08), 'example_flag': ex['flagged']}


def judges():
    """Agreement between the two LLM judges, as stats.txt reports it (used only on the backup slide)."""
    out = {}
    for line in (OUT / 'stats.txt').read_text(encoding='utf-8').splitlines():
        line = line.strip()
        for name in ('usefulness', 'communication'):
            if line.startswith(name + ': n = '):
                out[name] = line.split('quadratic weighted kappa ')[1].split(',')[0]
        if line.startswith('faithful: agreement'):
            out['faithful'] = line.split("Cohen's kappa ")[1]
        if line.startswith('judge calls cost'):
            out['cost'] = line.split('$')[1].split(' ')[0]
    return out


def example_patch():
    """Waymark's real answer (Sonnet 5.5, W, run 1) to edit case T01, for the harness slide. Null fields are dropped."""
    case = json.loads((TECH / 'cases' / 'T01.json').read_text(encoding='utf-8'))
    for line in (RESULTS / 'full-1' / 'W.jsonl').read_text(encoding='utf-8').splitlines():
        d = json.loads(line) if line.strip() else None
        if d and d['caseId'] == 'T01' and d['run'] == 1:
            answer = json.loads(d['responses'][-1]['body']['choices'][0]['message']['content'])
            changes = [{k: v for k, v in c.items() if v is not None} for c in answer['changes']]
            return {'request': case['request']['instruction'], 'kind': answer['kind'], 'changes': changes,
                    'warnings': [w['message'] for w in answer.get('warnings', [])], 'repairs': d['repairs'] or 0,
                    'outcome': d['outcome']['kind']}
    raise SystemExit('T01 run 1 not found')


def main():
    edit_data, grid = edit()
    open_data, open_ref, ref = open_planning()
    data = {
        'note': 'Generated by milestone4/slides/tools/make_data.py from milestone4/technical/analysis/out and results. Do not edit.',
        'models': [m for m, *_ in MODELS], 'conditions': CONDITIONS,
        'cases': cases(), 'edit': edit_data, 'grid': grid, 'tests': tests(),
        'open': open_data, 'open_feasible_plans': open_ref, 'p03': p03(ref),
        'feasibility': feasibility(), 'messages': messages(), 'judges': judges(), 'example_patch': example_patch(),
    }
    out = HERE / 'data' / 'technical.json'
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(data, indent=1, ensure_ascii=False, sort_keys=True) + '\n', encoding='utf-8')
    print(f'wrote {out.relative_to(HERE)}')


if __name__ == '__main__':
    main()
