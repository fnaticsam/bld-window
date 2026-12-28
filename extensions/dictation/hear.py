import argparse, contextlib, fcntl, hashlib, json, os, resource, socket, stat, struct, subprocess
import sys, threading, time
from concurrent.futures import ThreadPoolExecutor

REVISIONS = {
    'small': '536b0662742c02347bc0e980a01041f333bce120',
    'base': 'ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66',
}
HELPER_MEMORY, VIDEO_MEMORY = 3 * 1024**3, 2 * 1024**3
THREADS = 8
QUIET_SECONDS = 600
START_SECONDS = 20
RATE = 16000
LONGEST_SECONDS, PIECE_SECONDS, CUT_SECONDS = 1800, 60, 10
FEWEST_STILLS, MOST_STILLS = 8, 16
SECONDS_A_STILL = 5
LOOKS_A_STILL = 4
LONGEST_SIDE = 1280
LOOK_SECONDS = 60
VOICE_SECONDS, VIDEO_SECONDS = 110, 150


def own_folder():
    base = os.environ.get('XDG_RUNTIME_DIR') or os.path.join(os.path.expanduser('~'), '.cache')
    folder = os.path.join(base, 'ultimate-hear')
    os.makedirs(base, exist_ok=True)
    with contextlib.suppress(FileExistsError):
        os.mkdir(folder, 0o700)
    info = os.lstat(folder)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        sys.exit(f'{folder} must be a real folder that only this user can open. Move it away.')
    return folder


def limit_memory(most):
    resource.setrlimit(resource.RLIMIT_AS, (most, most))


def quietest(samples):
    import numpy as np

    step = RATE // 5
    end = samples[-CUT_SECONDS * RATE:]
    loudness = np.abs(end[: len(end) // step * step].reshape(-1, step)).sum(axis=1)
    return len(samples) - len(end) + int(loudness.argmin()) * step + step // 2


def pieces_of(path, go_on):
    import av
    import numpy as np

    with av.open(path) as clip:
        if not clip.streams.audio:
            return
        resampler = av.AudioResampler(format='flt', layout='mono', rate=RATE, threads=1)
        at, held = 0, np.empty(0, np.float32)
        parts, waiting = [], 0
        for packet in clip.demux(clip.streams.audio[0]):
            go_on()
            for frame in packet.decode():
                for part in resampler.resample(frame):
                    parts.append(part.to_ndarray()[0])
                    waiting += len(parts[-1])
            while len(held) + waiting >= PIECE_SECONDS * RATE:
                held, parts, waiting = np.concatenate([held, *parts]), [], 0
                cut = quietest(held[: PIECE_SECONDS * RATE])
                yield at / RATE, held[:cut]
                at, held = at + cut, held[cut:].copy()
                if at >= LONGEST_SECONDS * RATE:
                    raise TimeoutError
        parts += [part.to_ndarray()[0] for part in resampler.resample(None)]
        rest = np.concatenate([held, *parts])
        if len(rest):
            yield at / RATE, rest


def words_in(model, path, budget, go_on, one_thread):
    ends = time.monotonic() + budget
    words, reached, language = [], 0, None

    def in_time():
        go_on()
        if time.monotonic() > ends:
            raise TimeoutError

    def write_down(start, samples):
        nonlocal reached, language
        in_time()
        segments, about = model.transcribe(
            samples,
            language=language,
            beam_size=1,
            temperature=(0.0, 0.4),
            vad_filter=True,
            condition_on_previous_text=False,
        )
        for segment in segments:
            in_time()
            words.append({'at': start + segment.start, 'text': segment.text.strip()})
            reached = start + segment.end
            language = about.language
        reached = start + len(samples) / RATE

    try:
        for start, samples in pieces_of(path, in_time):
            one_thread.submit(write_down, start, samples).result()
    except TimeoutError:
        return {'words': words, 'until': reached}
    return {'words': words, 'until': None}


def serve(model_folder, address):
    os.nice(10)
    limit_memory(HELPER_MEMORY)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    with contextlib.suppress(FileNotFoundError):
        os.unlink(address)
    server.bind(address)
    server.listen(8)
    from faster_whisper import WhisperModel

    model = WhisperModel(
        model_folder, device='cpu', compute_type='int8', cpu_threads=THREADS, local_files_only=True
    )
    working, one_thread = set(), ThreadPoolExecutor(1)

    def answer(peer):
        try:
            with peer:
                about = peer.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
                if struct.unpack('3i', about)[1] != os.getuid():
                    return
                asked = json.loads(peer.makefile('r').readline())

                def still_wanted():
                    with contextlib.suppress(BlockingIOError):
                        if not peer.recv(1, socket.MSG_PEEK | socket.MSG_DONTWAIT):
                            raise ConnectionError('The caller has gone')

                try:
                    said = words_in(model, asked['path'], asked['budget'], still_wanted, one_thread)
                except Exception as error:
                    said = {'error': f'{type(error).__name__}: {error}'}
                peer.sendall(json.dumps(said).encode())
        except (OSError, ValueError) as error:
            print(error, file=sys.stderr, flush=True)
        finally:
            working.discard(threading.current_thread())

    server.settimeout(QUIET_SECONDS)
    while True:
        try:
            peer, _ = server.accept()
        except TimeoutError:
            if working:
                continue
            os.unlink(address)
            return
        worker = threading.Thread(target=answer, args=(peer,), daemon=True)
        working.add(worker)
        worker.start()


def connected(address):
    peer = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        peer.connect(address)
        return peer
    except (FileNotFoundError, ConnectionRefusedError):
        peer.close()
        return None


def helper(model_folder):
    folder = own_folder()
    with open(os.path.abspath(__file__), 'rb') as program:
        name = hashlib.sha256(program.read() + model_folder.encode()).hexdigest()[:16]
    address = os.path.join(folder, f'{name}.sock')
    peer = connected(address)
    if peer:
        return peer
    with open(os.path.join(folder, 'lock'), 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        peer = connected(address)
        if peer:
            return peer
        log = os.path.join(folder, f'{name}.log')
        with open(log, 'w') as errors:
            started = subprocess.Popen(
                [sys.executable, '-I', os.path.abspath(__file__), '--serve', address, model_folder],
                cwd='/', stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=errors,
                start_new_session=True,
            )
        until = time.monotonic() + START_SECONDS
        while time.monotonic() < until and started.poll() is None:
            peer = connected(address)
            if peer:
                return peer
            time.sleep(0.02)
    sys.exit(f'Speech to text did not start. {log} says why.')


def heard(model_folder, path, budget):
    ask = json.dumps({'path': os.path.abspath(path), 'budget': budget}).encode() + b'\n'
    for _ in range(2):
        with helper(model_folder) as peer:
            try:
                peer.sendall(ask)
                answer = peer.makefile('r').read()
            except (BrokenPipeError, ConnectionResetError):
                continue
        if answer:
            said = json.loads(answer)
            if 'error' in said:
                sys.exit(f"The sound could not be read: {said['error']}")
            return said
    sys.exit('Speech to text stopped before it answered. Try again.')


def upright(frame):
    import numpy as np

    scale = min(1, LONGEST_SIDE / max(frame.width, frame.height))
    size = [max(2, round(side * scale / 2) * 2) for side in (frame.width, frame.height)]
    picture = frame.reformat(width=size[0], height=size[1], format='rgb24').to_ndarray()
    return np.ascontiguousarray(np.rot90(picture, frame.rotation // 90 % 4))


def looks_at(path, count):
    import av

    with av.open(path) as clip:
        if not clip.streams.video:
            return [], 0
        stream = clip.streams.video[0]
        base = stream.time_base
        first = stream.start_time or 0
        keys, last = [], first
        for packet in clip.demux(stream):
            if packet.pts is None:
                continue
            last = max(last, packet.pts + (packet.duration or 0))
            if packet.is_keyframe:
                keys.append(packet.pts)
        seconds = float((last - first) * base)
        wanted = count(seconds) * LOOKS_A_STILL
        clip.seek(first, stream=stream)
        decoder = stream.codec_context
        decoder.thread_type = 'AUTO'
        decoder.thread_count = THREADS
        if len(keys) >= wanted:
            decoder.skip_frame = 'NONKEY'
        until = time.monotonic() + LOOK_SECONDS
        looks = []
        for frame in clip.decode(stream):
            if time.monotonic() > until:
                break
            if frame.pts is None:
                continue
            at = float((frame.pts - first) * base)
            if at >= len(looks) * seconds / wanted:
                looks.append((max(0, at), upright(frame)))
            if len(looks) >= wanted:
                break
        return looks, seconds


def chosen(looks, count):
    import numpy as np

    def small(picture):
        rows, columns = (np.linspace(0, side - 1, 48).astype(int) for side in picture.shape[:2])
        return picture[rows][:, columns].astype(np.int16)

    stills, before = [], None
    for part in np.array_split(np.arange(len(looks)), min(count, len(looks)) or 1):
        best = None
        for index in part:
            now = small(looks[index][1])
            change = 256 if before is None else float(np.abs(now - before).mean())
            if best is None or change > best[0]:
                best = (change, index, now)
        if best and best[0] > 0.5:
            stills.append(looks[best[1]])
            before = best[2]
    return stills


def jpeg_of(picture):
    import av
    from fractions import Fraction

    encoder = av.CodecContext.create('mjpeg', 'w')
    encoder.height, encoder.width = picture.shape[:2]
    encoder.pix_fmt = 'yuvj420p'
    encoder.time_base = Fraction(1, 25)
    encoder.options = {'qmin': '3', 'qmax': '3'}
    frame = av.VideoFrame.from_ndarray(picture, format='rgb24').reformat(
        format='yuvj420p', dst_color_range='JPEG'
    )
    return b''.join(bytes(packet) for part in (frame, None) for packet in encoder.encode(part))


def watched(path, folder):
    count = lambda seconds: min(MOST_STILLS, max(FEWEST_STILLS, round(seconds / SECONDS_A_STILL)))
    looks, seconds = looks_at(path, count)
    stills = []
    for number, (at, picture) in enumerate(chosen(looks, count(seconds))):
        name = f'{number}.jpg'
        with open(os.path.join(folder, name), 'xb') as still:
            still.write(jpeg_of(picture))
        stills.append({'at': at, 'file': name})
    return {'seconds': seconds, 'stills': stills}


def fetch(model_folder, size):
    from faster_whisper import download_model

    download_model(size, output_dir=model_folder, revision=REVISIONS[size])


def main():
    os.umask(0o077)
    os.environ.update(MALLOC_ARENA_MAX='2', OPENBLAS_NUM_THREADS='1')
    if sys.argv[1:2] == ['--serve']:
        return serve(sys.argv[3], sys.argv[2])
    asked = argparse.ArgumentParser(description='Prints the words spoken in a recording.')
    asked.add_argument('--models', required=True, help='the folder that keeps the models')
    asked.add_argument('--model', default='small', choices=REVISIONS, help='base is faster')
    asked.add_argument('--fetch', action='store_true', help='download the model, then stop')
    asked.add_argument('--video', action='store_true', help='also write stills, and print JSON')
    asked.add_argument('path', nargs='?')
    asked.add_argument('folder', nargs='?', help='where the stills of --video go')
    given = asked.parse_args()
    model_folder = os.path.realpath(os.path.join(given.models, given.model))
    if given.fetch:
        return fetch(model_folder, given.model)
    if not given.path or given.video != bool(given.folder):
        asked.error('give a recording, and with --video also a folder')
    if not os.path.isfile(os.path.join(model_folder, 'model.bin')):
        sys.exit(f'The speech model is not in {model_folder}. Run this program with --fetch once.')
    if given.video:
        os.nice(10)
        said = heard(model_folder, given.path, VIDEO_SECONDS)
        limit_memory(VIDEO_MEMORY)
        print(json.dumps({**watched(given.path, given.folder), **said}))
    else:
        said = heard(model_folder, given.path, VOICE_SECONDS)
        stopped = said['until'] is not None
        note = [f'[Speech to text stopped after {said["until"]:.0f} seconds.]'] if stopped else []
        print(' '.join([word['text'] for word in said['words']] + note))


main()
