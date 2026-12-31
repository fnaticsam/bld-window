import base64, errno, glob, hashlib, json, os, re, stat, subprocess, sys, zlib

ask = json.loads(base64.urlsafe_b64decode(sys.argv[1]))
UUID = re.compile(r'^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
HOME = os.path.expanduser('~')


def answer(**fields):
    print(json.dumps(fields))
    sys.exit(0)


def run(*command, **variables):
    done = subprocess.run(command, env={**os.environ, **variables}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, timeout=4)
    return done.stdout.decode('utf-8', 'replace') if done.returncode == 0 else ''


def digest(kind, *parts):
    return kind + hashlib.sha256('\0'.join(parts).encode()).hexdigest()[:16]


def processes():
    table = {}
    for line in run('ps', '-axo', 'pid=,ppid=,lstart=', TZ='UTC', LC_ALL='C').splitlines():
        pid, parent, started = line.split(None, 2)
        table[int(pid)] = (int(parent), ' '.join(started.split()))
    return table


def alive(table, record):
    pid, started = record.get('pid'), record.get('procStart')
    if not isinstance(pid, int) or pid not in table or not isinstance(started, str):
        return False
    if sys.platform.startswith('linux'):
        try:
            with open('/proc/%d/stat' % pid) as f:
                return f.read().rsplit(')', 1)[1].split()[19] == started.replace('proc:', '')
        except (OSError, IndexError):
            return False
    return table[pid][1] == ' '.join(started.split())


def tmux():
    for path in ('/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'):
        if os.path.exists(path):
            return path
    return 'tmux'


def runs_in(table, pid, socket, session, pane=None):
    found = run(tmux(), '-L', socket, 'list-panes', '-a', '-F', '#{pane_id} #{pane_pid} #{session_name}')
    roots = {int(r[1]) for r in (line.split(' ', 2) for line in found.splitlines())
             if len(r) == 3 and pane in (None, r[0]) and r[2] == session}
    for _ in range(30):
        if pid in roots:
            return True
        if pid not in table:
            return False
        pid = table[pid][0]
    return False


def in_lane(table, record):
    pid = record['pid']
    if digest('l-', ask['host'], '', 'terminal-%d' % pid) == ask['lane']:
        return True
    where = re.match(r'^(.+):@\d+\.(%\d+)$', str(record.get('tmux') or ''))
    if not where:
        return False
    session, pane = where.groups()
    return any(digest('l-', ask['host'], socket, session) == ask['lane']
               and runs_in(table, pid, socket, session, pane) for socket in ('gui', 'default', 'lanes'))


def claude_folders(name):
    folders = [os.path.join(HOME, '.claude', name)] + glob.glob(os.path.join(HOME, '.claude-profiles', '*', name))
    return sorted({os.path.realpath(f) for f in folders if os.path.isdir(f)})


def in_named_tmux(table, pid):
    named = ask.get('tmux')
    return not named or runs_in(table, pid, named['socket'], named['session'])


def live():
    table, exact, named, of_lane, by_id = processes(), {}, {}, {}, {}
    known, pid = ask.get('session'), ask.get('pid')
    for path in [p for f in claude_folders('sessions') for p in glob.glob(os.path.join(glob.escape(f), '*.json'))]:
        try:
            with open(path) as f:
                record = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(record, dict) and record.get('entrypoint') == 'cli' \
                and record.get('kind') == 'interactive' and UUID.match(str(record.get('sessionId'))) \
                and alive(table, record):
            identity = '%s:%d:%s' % (record['sessionId'], record['pid'], record['procStart'])
            is_named = record['sessionId'] == known
            is_exact = is_named and record['pid'] == pid
            if in_lane(table, record):
                (exact if is_exact else named if is_named else of_lane)[identity] = record
            elif is_exact or (is_named and pid is None and not record.get('tmux')
                              and in_named_tmux(table, record['pid'])):
                by_id[identity] = record
    found = exact or named or of_lane or by_id
    if len(found) != 1:
        answer(state='several' if found else 'none')
    [(identity, record)] = found.items()
    return record['sessionId'], identity, str(record.get('status'))


def claude():
    ended = ask.get('ended')
    sid, identity, status = (ended.split(':', 1)[0], ended, 'ended') if ended else live()
    if not UUID.match(sid):
        answer(state='missing')
    roots = claude_folders('projects')
    paths = [p for r in roots for p in glob.glob(os.path.join(glob.escape(r), '*', sid + '.jsonl'))]
    if not paths and not ended and not ask.get('worker'):
        answer(state='empty', identity=identity, busy=status == 'busy', idle=status == 'idle')
    path = newest(roots, paths)
    if ask.get('worker'):
        folder = path[:-len('.jsonl')]
        inside = [p for pattern in ('subagents', os.path.join('subagents', 'workflows', '*'))
                  for p in glob.glob(os.path.join(glob.escape(folder), pattern, 'agent-*.jsonl'))]
        path = newest(roots, [p for p in inside if digest(
            'w-', ask['host'], 'claude-agent', sid + '/' + os.path.basename(p)[6:-6]) == ask['worker']])
    return path, identity, status


def codex():
    roots = [r for r in [os.path.join(HOME, '.codex')] + glob.glob(os.path.join(HOME, '.codex-profiles', '*'))
             if os.path.isdir(r)]
    found = []
    for root in roots:
        base = os.path.join(root, 'sessions')
        if ask.get('worker'):
            names = glob.glob(os.path.join(base, '*', '*', '*', 'rollout-*.jsonl'))
            found += [(base, p) for p in names
                      if digest('w-', ask['host'], 'codex-agent', p[-42:-6]) == ask['worker']]
        elif UUID.match(ask['thread']):
            found += [(base, p) for p in glob.glob(
                os.path.join(base, '*', '*', '*', 'rollout-*-' + ask['thread'] + '.jsonl'))]
    paths = [p for base, p in found if inside_root(base, p)]
    if not paths:
        answer(state='missing')
    path = max(paths, key=os.path.getmtime)
    return path, path[-42:-6], None


def inside_root(root, path):
    return os.path.realpath(path).startswith(os.path.realpath(root) + os.sep)


def newest(roots, paths):
    paths = [p for p in paths if any(inside_root(r, p) for r in roots)]
    if not paths:
        answer(state='missing')
    return max(paths, key=os.path.getmtime)


def picture(path, most):
    try:
        with open(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode):
                answer(why='EISDIR')
            if info.st_size > most:
                answer(why='EFBIG')
            data = f.read(most)
    except OSError as error:
        answer(why=errno.errorcode.get(error.errno, 'EIO'))
    if not data.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff', b'GIF87a', b'GIF89a')) \
            and not (data[:4] == b'RIFF' and data[8:12] == b'WEBP'):
        answer(why='EFTYPE')
    answer(data=base64.b64encode(data).decode())


if ask.get('file'):
    picture(ask['file']['path'], ask['file']['most'])
path, identity, status = codex() if ask['lead'] == 'codex' else claude()
with open(path, 'rb') as f:
    size = os.fstat(f.fileno()).st_size
    end = min(ask['before'] if ask.get('before') is not None else size, size)
    start = max(0, end - min(int(ask['length']), 8 * 1024 * 1024))
    after = ask.get('after')
    if after is not None and ask.get('identity') == identity and start <= after <= end:
        start = after
    f.seek(start)
    data = f.read(end - start)
answer(state='read', identity=identity, busy=status and status == 'busy', idle=status == 'idle', size=size, start=start,
       data=base64.b64encode(zlib.compress(data)).decode())
