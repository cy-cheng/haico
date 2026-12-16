#!/usr/bin/env python3
"""Keeps one simulated participant's conversations and results as readable Markdown.

    python3 export.py p1 ../../user-study/results/S01

Waymark half: waymark-discord.md (the group chat with the bot's cards), waymark-ai-chat.md (the app's AI Chat),
waymark-final.md (the accepted itinerary, every version and proposal, the saved summaries and candidates).
Claude half: claude-chat.md (the whole conversation), claude-notes.md (the shared notes at the end), claude-discord.md (the group chat).
"""
import json
import sqlite3
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

here = Path(__file__).resolve().parent
pid, dest = sys.argv[1], Path(sys.argv[2])
run = here.parent / 'runs' / 'study' / pid
who = json.loads((here / 'participants' / f'{pid}.json').read_text())
scenario = json.loads((here / 'scenarios' / f"{who['scenario']}.json").read_text())
dest.mkdir(parents=True, exist_ok=True)
tz = timezone(timedelta(hours=8))
head_note = '> AI 模擬的受試者，不是真人資料。'


def clock(value):
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value / 1000, tz).strftime('%H:%M:%S')
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(tz).strftime('%H:%M:%S')


def hm(iso):
    return iso[11:16] if iso else '?'


def quote(text):
    return '\n'.join('> ' + line if line else '>' for line in str(text).split('\n'))


def render_body(body):
    """A bot message (content, embeds, buttons) as Markdown lines."""
    out = []
    if body.get('content'):
        out.append(quote(body['content']))
    for embed in body.get('embeds') or []:
        out.append(f"> **{embed.get('title') or '(卡片)'}**")
        if embed.get('author', {}).get('name'):
            out.append(f"> {embed['author']['name']}")
        if embed.get('description'):
            out.append(quote(embed['description']))
        for field in embed.get('fields') or []:
            out.append(f"> *{field.get('name')}*")
            out.append(quote(field.get('value', '')))
        if embed.get('footer', {}).get('text'):
            out.append(f"> _{embed['footer']['text']}_")
    buttons = []
    for row in body.get('components') or []:
        for b in row.get('components') or []:
            label = ((b.get('emoji') or {}).get('name', '') + ' ' + (b.get('label') or '')).strip()
            if b.get('url'):
                continue
            buttons.append(f"[{label}]" + ('（停用）' if b.get('disabled') else ''))
    if buttons:
        out.append('> 按鈕：' + ' '.join(buttons))
    return out


def export_discord(half_dir, title, path):
    data = json.loads((half_dir / 'transcript.json').read_text())
    meta, events = data['meta'], data['events']
    names = {m['id']: m['name'] for m in meta['members']}
    names[meta['bot']['id']] = 'Waymark'
    start = meta['startedAt']
    final = {}  # the last body of each bot message
    edits = {}
    for e in events:
        if e['type'] in ('bot_post', 'ephemeral'):
            final[e['id']] = e['body']
        elif e['type'] == 'bot_edit':
            final[e['id']] = e['body']
            edits[e['id']] = edits.get(e['id'], 0) + 1
    out = [f'# {title}', '', head_note, '',
           '群組裡的每則訊息照時間排。機器人的卡片會一直更新（進度、投票數、狀態），這裡放的是最後的樣子，並註明改過幾次。', '']
    for e in events:
        t = clock(start + e['t'])
        if e['type'] == 'message':
            text = e['content'].replace(f"<@{meta['bot']['id']}>", '@Waymark')
            reply = f"（回覆 #{e['replyTo']}）" if e.get('replyTo') else ''
            out += [f"**{names.get(e['authorId'], e['authorId'])}** {t} #{e['id']}{reply}", '', quote(text), '']
        elif e['type'] == 'bot_post':
            n = edits.get(e['id'], 0)
            out += [f"**Waymark（機器人）** {t} #{e['id']}" + (f'（之後改過 {n} 次，下面是最後的樣子）' if n else ''), '',
                    *render_body(final[e['id']]), '']
        elif e['type'] == 'ephemeral':
            n = edits.get(e['id'], 0)
            out += [f"**Waymark 只給 {names.get(e['userId'])} 看的回覆** {t} #{e['id']}" + (f'（改過 {n} 次）' if n else ''), '',
                    *render_body(final[e['id']]), '']
        elif e['type'] == 'click':
            out += [f"*{names.get(e['userId'])} 在 #{e['messageId']} 按了「{e.get('label') or e.get('customId')}」* {t}", '']
        elif e['type'] == 'modal_submit':
            fields = '；'.join(f'{k}＝{v}' for k, v in (e.get('fields') or {}).items())
            out += [f"*{names.get(e['userId'])} 在 #{e['messageId']} 送出表單：{fields}* {t}", '']
    path.write_text('\n'.join(out) + '\n')


def waymark_db(half_dir):
    db = sqlite3.connect(half_dir / 'sim.sqlite')
    snapshot = json.loads(db.execute('select snapshot from trips').fetchone()[0])
    labels = {}
    for cand in snapshot['memory']['candidates']:
        labels[cand['id']] = (cand.get('place') or {}).get('name') or cand.get('label') or cand['id']
    members = {m['id']: m['name'] for m in snapshot['members']}
    return db, snapshot, labels, members


def render_days(days, labels):
    out = []
    for i, day in enumerate(days, 1):
        out.append(f"**Day {i}（{day['date']}）** 出發 {hm(day.get('departAt'))}" + ('，分組' if day.get('split') else ''))
        legs = {leg['fromStopId']: leg for leg in day.get('legs') or []}
        for stop in day['stops']:
            out.append(f"- {hm(stop.get('start'))}–{hm(stop.get('end'))} {labels.get(stop.get('candidateId'), stop.get('label') or stop.get('candidateId'))}")
            leg = legs.get(stop['id'])
            if leg:
                minutes = leg.get('minutes')
                out.append(f"  - 往下一站：{leg.get('mode')}，{minutes if minutes is not None else '?'} 分鐘")
        if not day['stops']:
            out.append('- （沒有排）')
        out.append('')
    return out


def export_ai_chat(half_dir, path):
    db, snapshot, labels, members = waymark_db(half_dir)
    proposals = {json.loads(p)['id']: json.loads(p) for (p,) in db.execute('select payload from review_proposals')}
    out = ['# Waymark App 裡的 AI Chat', '', head_note, '',
           'App 的 AI Chat 和 Discord 是分開的對話。在 Discord 按 Generate plan、或在群組請機器人改行程，產生的工作也會記在這裡。', '']
    rows = db.execute('select seq, at, payload from chat_entries order by seq').fetchall()
    if not rows:
        out.append('（這一半沒有用到 App 的 AI Chat）')
    for _, at, payload in rows:
        e = json.loads(payload)
        kind = e.get('kind')
        t = clock(at)
        if kind == 'message':
            out += [f"**{members.get(e.get('memberId'), '成員')}** {t}", '', quote(e.get('text', '')), '']
        elif kind == 'status':
            out += [f"*Waymark 處理中（{e.get('state')}）：{' → '.join(e.get('steps') or [])}* {t}", '']
        elif kind == 'proposal':
            p = proposals.get(e.get('proposalId'))
            out += [f'**Waymark 的提案** {t}' + (f"（狀態：{p['status']}）" if p else ''), '']
            if p:
                out += ['改動：', *[f'- {d}' for d in p.get('differences') or []], '']
                if p.get('warnings'):
                    out += ['提醒：', *[f"- {w.get('message')}" for w in p['warnings']], '']
                out += ['整份提案：', '', *render_days(p['preview']['days'], labels)]
        else:
            text = e.get('text') or e.get('message') or json.dumps(e, ensure_ascii=False)
            out += [f'**Waymark（{kind}）** {t}', '', quote(text), '']
    path.write_text('\n'.join(out) + '\n')


def export_final(half_dir, path):
    db, snapshot, labels, members = waymark_db(half_dir)
    accepted = snapshot.get('accepted')
    out = ['# Waymark 最後的結果', '', head_note, '']
    if accepted:
        confirmed = '、'.join(members.get(m, m) for m in accepted.get('confirmedBy') or []) or '沒有人'
        out += [f"## 最後套用的版本：v{accepted['version']}（確認的人：{confirmed}）", '', *render_days(accepted['itinerary']['days'], labels)]
    else:
        out += ['（沒有套用任何版本）', '']
    out += ['## 每個版本改了什麼', '']
    for version, at, by, diffs in db.execute('select version, accepted_at, accepted_by, differences from review_versions order by version'):
        out += [f'**v{version}**（{clock(at)}，{members.get(by, by)} 套用）', *[f'- {d}' for d in json.loads(diffs or '[]')], '']
    out += ['## 所有提案', '']
    for (p,) in db.execute('select payload from review_proposals'):
        p = json.loads(p)
        out += [f"**提案 {p['id'][:8]}**（狀態：{p['status']}）", *[f'- {d}' for d in p.get('differences') or []]]
        if p.get('warnings'):
            out += ['- 提醒：', *[f"  - {w.get('message')}" for w in p['warnings']]]
        out.append('')
    out += ['## 存下來的討論摘要', '']
    for s in snapshot['memory'].get('summaries') or []:
        out.append(f"**摘要**（{s.get('messageCount')} 則訊息）")
        for note in s.get('notes') or []:
            out.append(f"- [{note.get('state')}] {note.get('text')}")
        out.append('')
    out += ['## 候選地點', '', '| 名稱 | 狀態 | 地址 |', '|---|---|---|']
    for cand in snapshot['memory']['candidates']:
        place = cand.get('place') or {}
        out.append(f"| {place.get('name') or cand.get('label')} | {cand.get('state')} | {place.get('address') or ''} |")
    path.write_text('\n'.join(out) + '\n')


def export_claude(half_dir, path):
    out = ['# Claude 對話', '', head_note, '', 'Claude（Sonnet 5.5，effort high），一個新的對話，四步都在這裡做。', '']
    log = half_dir / 'claude-chat.jsonl'
    for line in log.read_text().splitlines() if log.exists() else []:
        e = json.loads(line)
        if e['role'] == 'user':
            out += [f"## 受試者 {clock(e['at'])}", '', e['text'], '']
        elif e['role'] == 'assistant':
            extra = f"，{round(e['ms'] / 1000)} 秒" if e.get('ms') else ''
            out += [f"## Claude {clock(e['at'])}{extra}", '', e['text'], '']
        else:
            out += [f"## 錯誤 {clock(e['at'])}", '', e.get('text', ''), '']
    path.write_text('\n'.join(out) + '\n')
    notes = half_dir / 'notes.md'
    history = half_dir / 'notes-history.jsonl'
    saves = len(history.read_text().splitlines()) if history.exists() else 0
    (path.parent / 'claude-notes.md').write_text('\n'.join(['# 共用筆記（最後的樣子）', '', head_note, '',
        f'存檔 {saves} 次；每次的內容在 agent-lab 的 notes-history.jsonl。', '', '```text',
        notes.read_text().rstrip() if notes.exists() else '', '```', '']))


for n, half in enumerate(who['halves'], 1):
    half_dir = run / f'half{n}'
    label = scenario['days'][half['day']]['label']
    if half['method'] == 'waymark':
        export_discord(half_dir, f'Discord 群組（Waymark，{label}）', dest / 'waymark-discord.md')
        export_ai_chat(half_dir, dest / 'waymark-ai-chat.md')
        export_final(half_dir, dest / 'waymark-final.md')
    else:
        export_discord(half_dir, f'Discord 群組（沒有 Waymark，{label}）', dest / 'claude-discord.md')
        export_claude(half_dir, dest / 'claude-chat.md')
print('wrote', dest)
