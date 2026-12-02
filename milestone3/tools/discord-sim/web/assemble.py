#!/usr/bin/env python3
"""Cuts the filming-plan clips (out/plan/*.mp4) from the speed-1 Discord recording and the raw Playwright App recordings (out/plan/raw)."""
import json, subprocess, sys, os
BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLAN = f'{BASE}/out/' + os.environ.get('PLAN_DIR', 'plan'); RAW = f'{PLAN}/raw'; RUN = f'{PLAN}/run'
DISC = f'{RUN}/discord-full.mp4'
FF = ['ffmpeg', '-y', '-loglevel', 'error']
ENC = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-preset', 'medium', '-r', '25', '-movflags', '+faststart', '-an']

def run(cmd): subprocess.run(cmd, check=True)

def half(src, segments, out, height=None):
    """segments: ('clip', a, b) | ('freeze', at, seconds). Concatenates them into one silent mp4 (25 fps), optionally scaled to a height."""
    parts, labels = [], []
    for i, s in enumerate(segments):
        scale = f',scale=-2:{height}' if height else ''
        if s[0] == 'clip':
            parts.append(f'[0:v]trim=start={s[1]}:end={s[2]},setpts=PTS-STARTPTS,fps=25{scale}[v{i}]')
        else:
            parts.append(f'[0:v]trim=start={s[1]}:end={s[1]+0.08},setpts=PTS-STARTPTS,fps=25{scale},tpad=stop_mode=clone:stop_duration={s[2]}[v{i}]')
        labels.append(f'[v{i}]')
    fc = ';'.join(parts) + f';{"".join(labels)}concat=n={len(labels)}:v=1:a=0[o]'
    run(FF + ['-i', src, '-filter_complex', fc, '-map', '[o]'] + ENC + [out])

def dur(path):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).decode().strip())

def hstack(left, right, out):
    dl, dr = dur(left), dur(right); d = max(dl, dr)
    # pad the shorter side by repeating its last frame
    run(FF + ['-i', left, '-i', right, '-filter_complex',
              f'[0:v]tpad=stop_mode=clone:stop_duration={d - dl + 0.2}[l];[1:v]tpad=stop_mode=clone:stop_duration={d - dr + 0.2}[r];[l][r]hstack=inputs=2,trim=duration={d}[o]',
              '-map', '[o]'] + ENC + [out])

def mp4_of_webm(webm, segments, out):
    half(webm, segments, out)

if __name__ == '__main__':
    which = sys.argv[1:] or ['all']
    T = lambda n: None
    tmp = f'{RAW}/tmp'; os.makedirs(tmp, exist_ok=True)
    want = lambda n: 'all' in which or n in which

    # Discord-only cuts (times are seconds in discord-full.mp4, from discord-full.events.json)
    if want('03'):  half(DISC, [('clip', 113.0, 293.4)], f'{PLAN}/03_plan.mp4')
    if want('05'):  half(DISC, [('clip', 308.0, 346.2)], f'{PLAN}/05_change.mp4')
    # App-only
    if want('02'):  half(f'{RAW}/02_place.webm', [('clip', 0.3, 23.0)], f'{PLAN}/02_place.mp4')
    if want('04'):  half(f'{RAW}/04a.webm', [('clip', 0.3, 43.0)], f'{tmp}/04_1.mp4'); half(f'{RAW}/04b.webm', [('clip', 3.0, 26.5)], f'{tmp}/04_2.mp4')
    if want('04'):
        run(FF + ['-i', f'{tmp}/04_1.mp4', '-i', f'{tmp}/04_2.mp4', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[o]', '-map', '[o]'] + ENC + [f'{PLAN}/04_ai_chat.mp4'])
    if want('06'):  half(f'{RAW}/06_review.webm', [('clip', 0.3, 33.5)], f'{PLAN}/06_review.mp4')
    if want('08'):  half(f'{RAW}/08_export.webm', [('clip', 0.3, 21.5)], f'{PLAN}/08_export.mp4')

    # 01_import: Discord left (Mia's Reel .. Ben's paused message), App right (Manage: Pause, Ben sends, Resume).
    if want('01'):
        S, E = 67.5, 108.0
        half(DISC, [('clip', S, E)], f'{tmp}/01_l.mp4', height=800)
        rel_ben = 107.488 - S            # Ben's message appears in Discord
        # raw 01_app: Pause click 3.6, Ben sent 6.1, Resume 9.7, end ~13. Pause shown 1.5 s before Ben starts typing (103.36).
        pause_rel = (103.362 - S) - 1.5
        d0 = pause_rel - (3.6 - 1.0)
        # after raw 4.2 hold until Ben's message appears at the same moment as the raw 'ben sent' stamp
        hold = rel_ben - (d0 + (4.2 - 1.0)) - (6.1 - 4.2)
        half(f'{RAW}/01_app.webm', [('freeze', 1.0, d0), ('clip', 1.0, 4.2), ('freeze', 4.2, hold), ('clip', 4.2, 13.2)], f'{tmp}/01_r.mp4')
        hstack(f'{tmp}/01_l.mp4', f'{tmp}/01_r.mp4', f'{PLAN}/01_import.mp4')
    # 07_confirm: Discord left (confirm card), App right (Trip -> Day 3). Shared moment: Mia's Confirm press.
    if want('07'):
        S = 355.5; click = 357.488
        half(DISC, [('clip', S, 372.0)], f'{tmp}/07_l.mp4', height=800)
        rel = click - S
        r0 = 8.1 - rel                    # raw 07_app: Mia presses at 8.1
        half(f'{RAW}/07_app.webm', [('clip', r0, 24.5)], f'{tmp}/07_r.mp4')
        hstack(f'{tmp}/07_l.mp4', f'{tmp}/07_r.mp4', f'{PLAN}/07_confirm.mp4')

    # 09_simultaneous_edit (extra test step, not in the filmed script): Alex (left) and Mia (right), aligned on the wall clock.
    if want('09'):
        a = json.load(open(f'{RAW}/sim_alex.json')); m = json.load(open(f'{RAW}/sim_mia.json'))
        t0 = max(a['startedAtMs'], m['startedAtMs']) + 300
        sa, sm = (t0 - a['startedAtMs']) / 1000, (t0 - m['startedAtMs']) / 1000
        end = lambda j: j['events'][-1]['at'] + 6
        n = min(end(a) - sa, end(m) - sm)
        half(f'{RAW}/sim_alex.webm', [('clip', sa, sa + n)], f'{tmp}/09_l.mp4')
        half(f'{RAW}/sim_mia.webm', [('clip', sm, sm + n)], f'{tmp}/09_r.mp4')
        hstack(f'{tmp}/09_l.mp4', f'{tmp}/09_r.mp4', f'{PLAN}/09_extra_simultaneous_edit.mp4')
