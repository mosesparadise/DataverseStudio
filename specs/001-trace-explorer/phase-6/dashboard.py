"""Render the verified T27 exercise as a self-contained, non-authorizing review."""
import argparse
from base64 import b64encode
import hashlib
from html import escape
from pathlib import Path
import re
from string import Template

from rollout import review

TEMPLATE = Path(__file__).with_suffix(".html")
FIELDS = {"denied": "Denied", "throttled": "Throttled", "error": "Errors", "rejected": "Rejected",
          "cancelled": "Cancelled", "partial": "Partial", "slow": "Slow"}
DECISIONS = {"review": "Review", "observe": "Observe", "pause": "Pause", "stop": "Stop", "blocked": "Blocked"}


def items(texts):
    return "<ul>" + "".join(f"<li>{escape(text)}</li>" for text in texts) + "</ul>"


def cards(entries):
    return '<dl class="stats">' + "".join(
        f"<div><dt>{escape(k)}</dt><dd>{escape(v)}</dd></div>" for k, v in entries) + "</dl>"


def metric(label, data, scale):
    value, base = data["percent"], data["baseline_percent"]
    shown = "Unavailable" if value is None else f"{value:.2f}%"
    delta = "—" if value is None else f"{value - base:+.2f}"
    width = 0 if value is None else value * 100 / scale
    return f"""<tr><th scope="row">{label}
    <svg class="track" viewBox="0 0 100 5" preserveAspectRatio="none" aria-hidden="true">
    <rect class="rail" width="100" height="5"/><rect width="{width:.3f}" height="5"/></svg></th>
    <td><b>{shown}</b><small>{data['count']:,} / {data['denominator']:,}</small></td>
    <td>{base:.2f}%<small>{data['baseline_count']:,} / {data['baseline_denominator']:,}</small></td>
    <td>{delta}</td></tr>"""


def panel(cycle, index):
    decision = cycle["decision"]
    if decision not in DECISIONS:
        raise ValueError("Unknown synthetic decision")
    data = cycle["health"]
    measures, windows = data["measures"], data["windows"]
    scale = max(1, *(m["percent"] or 0 for m in measures.values()))
    stats = cards([("Dispatched reads", f"{data['totals']['total']:,}"), ("Shifts recorded", f"{len(windows)} / 3"),
                   ("Incidents", f"{len(cycle['incidents'])}"), ("Slow reads", f"{data['totals']['slow']:,}")])
    rows = "".join(metric(label, measures[key], scale) for key, label in FIELDS.items())
    headers = "".join(f'<th scope="col">{name}</th>' for name in FIELDS.values())
    shifts = ""
    for i, window in enumerate(windows, 1):
        values = "".join(f"<td>{window[key]:,}</td>" for key in FIELDS)
        shifts += f'<tr><th scope="row">{i}</th><td>{window["total"]:,}</td>{values}</tr>'
    counts = cycle["incidentCounts"]
    incidents = [entry.replace("_", " ").capitalize() for entry in cycle["incidents"]]
    return f"""<section class="cycle" aria-labelledby="cohort-{index}">
    <div class="card"><div class="row"><div>
    <div class="kicker">{escape(cycle['exercise'])}</div>
    <h2 id="cohort-{index}">{escape(cycle['cohort'])} · {escape(cycle['profile'])}</h2>
    <p>Start <time>{escape(cycle['start'])}</time> · Observed through <time>{escape(cycle['observedThrough'])}</time></p>
    </div><span class="pill" data-decision="{decision}">{DECISIONS[decision]}</span></div>{stats}</div>
    <div class="split"><div class="card">
    <table><caption>Read health</caption>
    <thead><tr><th scope="col">Metric</th><th scope="col">This cycle</th><th scope="col">Baseline</th>
    <th scope="col">Δ (pp)</th></tr></thead><tbody>{rows}</tbody></table>
    <p class="notes">Bars show cycle rates on a shared scale up to {scale:.2f}%.
    Change is in percentage points from the synthetic operations baseline. Counts use all dispatched reads,
    including denials, rejections and cancellations.</p></div>
    <aside class="card"><h2>Decision context</h2>{items(cycle['reasons'])}
    <h3>Incidents</h3>
    <p>Cycle · {counts['events']:,} / {counts['reads']:,} reads<br>
    Baseline · {counts['baselineEvents']:,} / {counts['baselineReads']:,} reads</p>
    {items(incidents) if incidents else ''}
    <h3>Rehearsal rules</h3><p>Pause above 2% partial reads in one shift, or above 5% slow reads
    or 3% throttled reads in two consecutive shifts. Compare each shift separately.
    Slow reads take at least five seconds of server time and can overlap other outcomes.</p>
    <p class="notes">Stop for disclosure, a scope mismatch, unsupported caller attribution or an incorrect report population.</p></aside></div>
    <div class="card scroll" tabindex="0" role="region" aria-label="Shift breakdown">
    <table class="shift"><caption>Shift counts</caption><thead><tr><th scope="col">Shift</th>
    <th scope="col">Reads</th>{headers}</tr></thead><tbody>{shifts}</tbody></table>
    {'' if windows else '<p>No shifts recorded.</p>'}</div></section>"""


def scores(pilot):
    n = pilot["attempts_per_tool"]
    rows = []
    for key, label in (("baseline", "Baseline"), ("studio", "Studio")):
        cells = "".join(f"<td>{pilot[key + '_' + field]:d} / {n:d}</td>"
                        for field in ("completed", "accurate", "explained"))
        seconds = pilot[key + "_median_s"]
        timing = "Unavailable" if seconds is None else f"{seconds:g} s"
        rows.append(f'<tr><th scope="row">{label}</th>{cells}<td>{timing}</td></tr>')
    delta = pilot["reduction_percent"]
    change = "Unavailable" if delta is None else f"{delta:.1f}%"
    failed = [f"Pair {r['pair']} · {r['tool']} · {r['case']} · {r['reason'].replace('_', ' ')} · {r['seconds_to_stop']} s"
              for r in pilot["failures"]]
    incidents = [f"Pair {r['pair']} · {r['tool']} · {r['case']} · {r['category']}" for r in pilot["incidents"]]
    return f"""<p>These scores reflect fictional handoff attempts. Timing uses {pilot['paired']:d} successful pairs.
    Median time reduction · {change}.
    Pilot scores alone cannot authorize expansion.</p>
    <table aria-label="Pilot scores"><thead><tr><th scope="col">Tool</th><th scope="col">Uncoached</th>
    <th scope="col">Accurate</th><th scope="col">Explained</th><th scope="col">Median</th></tr></thead>
    <tbody>{''.join(rows)}</tbody></table>
    <details><summary>Failed attempts ({len(failed)}) and incidents ({len(incidents)})</summary>
    <h3>Failed attempts</h3>{items(failed)}<h3>Incidents</h3>{items(incidents)}
    <p>Disclosures recorded · {pilot['disclosures']:d}</p></details>"""


def render(data):
    if (data["scope"] != "synthetic" or data["gate"] != "hold" or data["expansion_allowed"] is not False
            or not data["cycles"] or not re.fullmatch("[0-9a-f]{64}", data["candidate"])
            or data["pilot"]["mode"] != "synthetic" or data["pilot"]["expansion_allowed"] is not False):
        raise ValueError("Expected a synthetic rollout on hold")
    template = TEMPLATE.read_text(encoding="utf-8")

    def digest(tag):
        block = template.split(f"<{tag}>", 1)[1].split(f"</{tag}>", 1)[0]
        return b64encode(hashlib.sha256(block.encode()).digest()).decode()

    options = "".join(f"<option>{i} · {escape(c['exercise'])} · {escape(c['cohort'])}</option>"
                      for i, c in enumerate(data["cycles"], 1))
    panels = "".join(panel(c, i) for i, c in enumerate(data["cycles"], 1))
    return Template(template).substitute(options=options, panels=panels, candidate=data["candidate"],
                                         pilot=scores(data["pilot"]), script_hash=digest("script"),
                                         style_hash=digest("style"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.resolve() == TEMPLATE.resolve() or args.output.suffix != ".html":
        parser.error("Use a separate .html output path")
    args.output.write_text(render(review()), encoding="utf-8")
