import base64, hashlib, json, os, re, stat, sys, time

ask = json.loads(base64.urlsafe_b64decode(sys.argv[2]))
ID = re.compile(r'^(\d{13})-[0-9a-f]{32}\.(jpg|png|pdf|txt|md|csv|json|log|mp4|mov|webm)\Z')
UNFINISHED = re.compile(r'^new-\d+\Z')


def refuse(reason):
    print(json.dumps({'state': 'refused', 'reason': reason}))
    sys.exit(0)


os.umask(0o077)
folder = os.path.join(os.path.realpath(os.path.expanduser('~')), '.local', 'state', 'cockpit-files')
if ask['files']:
    os.makedirs(os.path.dirname(folder), exist_ok=True)
    try:
        os.mkdir(folder, 0o700)
    except FileExistsError:
        pass
elif not os.path.lexists(folder):
    print(json.dumps({'state': 'stored', 'paths': []}))
    sys.exit(0)
try:
    place = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
except OSError:
    refuse('folder')
info = os.fstat(place)
if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o077:
    refuse('folder')

for name in os.listdir(place):
    known = ID.match(name)
    try:
        old = known and time.time() * 1000 - int(known.group(1)) > ask['keptMs']
        left = UNFINISHED.match(name) and time.time() - os.lstat(name, dir_fd=place).st_mtime > 3600
        if old or left:
            os.unlink(name, dir_fd=place)
    except FileNotFoundError:
        pass

room = os.fstatvfs(place)
if ask['files'] and room.f_bavail * room.f_frsize - sum(f['size'] for f in ask['files']) < ask['leastFree']:
    refuse('disk')
for number, file in enumerate(ask['files']):
    if not ID.match(file['id']):
        refuse('name')
    fresh = 'new-%d%d' % (time.time_ns(), number)
    out = os.open(fresh, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=place)
    try:
        with os.fdopen(out, 'wb') as f:
            left, seen = file['size'], hashlib.sha256()
            while left and (part := sys.stdin.buffer.read(min(left, 1 << 20))):
                f.write(part)
                seen.update(part)
                left -= len(part)
            f.flush()
            os.fsync(f.fileno())
        if left or seen.hexdigest()[:32] != file['id'][14:46]:
            os.unlink(fresh, dir_fd=place)
            refuse('cut')
        os.rename(fresh, file['id'], src_dir_fd=place, dst_dir_fd=place)
    except OSError:
        os.unlink(fresh, dir_fd=place)
        raise
print(json.dumps({'state': 'stored', 'paths': [os.path.join(folder, f['id']) for f in ask['files']]}))
