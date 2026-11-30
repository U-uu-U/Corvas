"""Scoped 968 N/NB adapter. No submission retry; task queries remain recoverable."""
import hashlib
import http.client
from contextlib import closing
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = {row['model']: row for row in json.loads(Path(__file__).with_name('models.json').read_text())}
UPSTREAM = 'https://ap.968968968.xyz'
USER_AGENT = 'Corvas-Mofang/1.0'
MEDIA_DIR = Path(os.getenv('MEDIA_DIR', '/media'))
PUBLIC_MEDIA = os.getenv('PUBLIC_MEDIA', 'http://mofang-video-adapter:3016/media').rstrip('/')
STATE_DB = os.getenv('STATE_DB', '/state/tasks.sqlite')
RATIOS = ('21:9', '16:9', '4:3', '1:1', '3:4', '9:16')
TASK = re.compile(r'^[A-Za-z0-9_-]{1,160}$')
LOCKS = [threading.Lock() for _ in range(32)]
DOWNLOADS = set()
DOWNLOAD_LOCK = threading.Lock()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


HTTP = urllib.request.build_opener(NoRedirect)


def url(value):
    if not isinstance(value, str):
        raise ValueError('Reference must be an HTTP(S) URL')
    parsed = urllib.parse.urlsplit(value)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.username or parsed.password:
        raise ValueError('Reference must be an HTTP(S) URL without credentials')
    return value


def aliases(body, names, default=None):
    values = [body[name] for name in names if body.get(name) is not None]
    if any(value != values[0] for value in values[1:]):
        raise ValueError('Conflicting parameter fields: ' + '/'.join(names))
    return values[0] if values else default


def references(body, names, limit):
    values = []
    for name in names:
        if body.get(name) is None:
            continue
        raw = body[name] if isinstance(body[name], list) else [body[name]]
        normalized = [url(value.get('url', value.get('image_url')) if isinstance(value, dict) else value) for value in raw]
        values.append(normalized)
    if any(value != values[0] for value in values[1:]):
        raise ValueError('Conflicting reference fields')
    result = values[0] if values else []
    if len(result) > limit:
        raise ValueError('Too many references; limit ' + str(limit))
    return result


def build_request(body):
    if not isinstance(body, dict) or body.get('model') not in MODELS:
        raise ValueError('Unsupported video model')
    if not isinstance(body.get('prompt'), str) or not body['prompt'].strip():
        raise ValueError('prompt is required')
    spec = MODELS[body['model']]
    duration = aliases(body, ['duration', 'seconds'], 5)
    if isinstance(duration, str) and duration.isdigit():
        duration = int(duration)
    minimum, maximum = spec.get('minDuration', 4), spec.get('maxDuration', 30)
    if type(duration) is not int or not minimum <= duration <= maximum:
        raise ValueError(f'duration must be an integer from {minimum} to {maximum} seconds')
    ratio = aliases(body, ['aspect_ratio', 'ratio'], '16:9')
    if ratio not in RATIOS:
        raise ValueError('Unsupported aspect_ratio')
    resolution = body.get('resolution', spec['resolution'])
    allowed_resolutions = spec.get('resolutions', [spec['resolution']])
    if resolution not in allowed_resolutions:
        raise ValueError(body['model'] + ' requires one of: ' + ', '.join(allowed_resolutions))
    result = {'model': spec.get('upstreamModel', body['model']), 'prompt': body['prompt'], 'duration': duration,
              'resolution': resolution, 'aspect_ratio': ratio,
              'image_refs': references(body, ['image_refs', 'reference_images', 'image_urls', 'images', 'image', 'input_reference'], 30),
              'video_refs': references(body, ['video_refs', 'reference_videos', 'video_urls', 'videos'], 10),
              'audio_refs': references(body, ['audio_refs', 'reference_audios', 'audio_urls', 'audios'], 10)}
    if 'face_split' in body:
        if type(body['face_split']) is not bool:
            raise ValueError('face_split must be boolean')
        result['face_split'] = body['face_split']
    return result


def request_json(route, auth, body=None):
    headers = {'Authorization': auth, 'Accept': 'application/json', 'Content-Type': 'application/json', 'User-Agent': USER_AGENT}
    request = urllib.request.Request(UPSTREAM + route, headers=headers, data=None if body is None else json.dumps(body).encode())
    with HTTP.open(request, timeout=120 if body is not None else 30) as response:
        raw = response.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            raise ValueError('Response too large')
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise ValueError('Invalid task response')
        return value


def task_id(body):
    value = body.get('request_id') or body.get('id') or body.get('task_id')
    if not isinstance(value, str) or not TASK.fullmatch(value):
        raise ValueError('Missing valid task identifier; do not resubmit')
    return value


def assert_public_media_url(target):
    if os.getenv('ALLOW_INTERNAL_MEDIA_URL') == '1':
        return
    parsed = urllib.parse.urlsplit(target)
    host = parsed.hostname
    if not host:
        raise ValueError('Media URL host is invalid')
    try:
        ip = ipaddress.ip_address(host)
        if not ip.is_global:
            raise ValueError('Media URL must target a public address')
        return
    except ValueError as error:
        if str(error) == 'Media URL must target a public address':
            raise
    infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == 'https' else 80), type=socket.SOCK_STREAM)
    if not infos:
        raise ValueError('Media URL host could not be resolved')
    for info in infos:
        addr = info[4][0]
        ip = ipaddress.ip_address(addr.split('%', 1)[0])
        if not ip.is_global:
            raise ValueError('Media URL must resolve to a public address')


def media_request(source, auth):
    current = url(urllib.parse.urljoin(UPSTREAM + '/', source))
    for _ in range(4):
        assert_public_media_url(current)
        parsed = urllib.parse.urlsplit(current)
        same = parsed.scheme == 'https' and parsed.netloc == urllib.parse.urlsplit(UPSTREAM).netloc
        headers = {'User-Agent': USER_AGENT}
        if same:
            headers['Authorization'] = auth
        try:
            return HTTP.open(urllib.request.Request(current, headers=headers), timeout=90)
        except urllib.error.HTTPError as error:
            if error.code not in (301, 302, 303, 307, 308) or not error.headers.get('Location'):
                raise
            current = url(urllib.parse.urljoin(current, error.headers['Location']))
            if urllib.parse.urlsplit(current).scheme != 'https':
                raise ValueError('Media redirect must use HTTPS')
    raise ValueError('Too many media redirects')


def download(key, source, auth):
    temporary = MEDIA_DIR / (key + '.part')
    try:
        with media_request(source, auth) as response, temporary.open('wb') as output:
            total, started = 0, time.monotonic()
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                if total == 0 and (len(chunk) < 12 or chunk[4:8] != b'ftyp'):
                    raise ValueError('Result is not an MP4')
                total += len(chunk)
                if total > 512 * 1024 * 1024 or time.monotonic() - started > 600:
                    raise ValueError('Download limit exceeded')
                output.write(chunk)
            if not total:
                raise ValueError('Empty media')
        temporary.replace(MEDIA_DIR / (key + '.mp4'))
    except Exception as error:
        print(json.dumps({'event': 'download_unavailable', 'type': type(error).__name__}), flush=True)
    finally:
        temporary.unlink(missing_ok=True)
        with DOWNLOAD_LOCK:
            DOWNLOADS.discard(key)


def normalize_result(body, task, auth, key):
    if (body.get('id') or body.get('request_id')) and task_id(body) != task:
        raise ValueError('Task response mismatch')
    state = body.get('status')
    if state in ('pending', 'processing', 'queued', 'in_progress'):
        return {'id': task, 'status': 'in_progress'}
    if state == 'failed':
        error = body.get('error') or {'message': 'Video generation failed'}
        return {'id': task, 'status': 'failed', 'error': error if isinstance(error, dict) else {'message': str(error)}}
    if state != 'done':
        raise ValueError('Task status unavailable')
    source = (body.get('video') or {}).get('url')
    url(urllib.parse.urljoin(UPSTREAM + '/', source or ''))
    if not source:
        raise ValueError('Completed result URL unavailable')
    media = MEDIA_DIR / (key + '.mp4')
    if media.exists() and media.stat().st_size > 0:
        return {'id': task, 'status': 'completed', 'video_url': PUBLIC_MEDIA + '/' + media.name, 'progress': 100}
    with DOWNLOAD_LOCK:
        if key not in DOWNLOADS:
            DOWNLOADS.add(key)
            threading.Thread(target=download, args=(key, source, auth), daemon=True).start()
    return {'id': task, 'status': 'in_progress', 'stage': 'downloading', 'remote_completed': True, 'progress': 99}


def poll(task, auth):
    key = 'mf968-' + hashlib.sha256((auth + '\0' + task).encode()).hexdigest()
    try:
        with LOCKS[int(key[6:14], 16) % len(LOCKS)], closing(sqlite3.connect(STATE_DB, timeout=20)) as db, db:
            db.execute('PRAGMA busy_timeout=20000')
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=NORMAL')
            row = db.execute('SELECT checked,payload FROM tasks WHERE key=?', (key,)).fetchone()
            body = json.loads(row[1]) if row else None
            if not body or body.get('status') not in ('done', 'failed') and time.time() - row[0] >= 30:
                body = request_json('/v1/videos/generations/' + task, auth)
                if (body.get('request_id') or body.get('id')) and task_id(body) != task:
                    raise ValueError('Task response mismatch')
                db.execute('INSERT OR REPLACE INTO tasks VALUES (?,?,?)', (key, time.time(), json.dumps(body)))
            return normalize_result(body, task, auth, key)
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, sqlite3.Error) as error:
        print(json.dumps({'event': 'query_unavailable', 'http': getattr(error, 'code', None), 'type': type(error).__name__}), flush=True)
        return {'id': task, 'status': 'in_progress', 'corvas_query_state': 'unavailable', 'retry_after': 30}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers()
        self.wfile.write(data)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        route = urllib.parse.urlsplit(self.path).path
        if route == '/health':
            return self.reply(200, {'ok': True, 'models': list(MODELS)})
        match = re.fullmatch(r'/media/(mf968-[a-f0-9]{64}\.mp4)', route)
        if match:
            file = MEDIA_DIR / match[1]
            if not file.is_file():
                return self.reply(404, {'error': {'message': 'Media unavailable'}})
            self.send_response(200); self.send_header('Content-Type', 'video/mp4'); self.send_header('Content-Length', str(file.stat().st_size)); self.end_headers()
            if self.command != 'HEAD':
                with file.open('rb') as source:
                    while chunk := source.read(1024 * 1024):
                        self.wfile.write(chunk)
            return
        auth = self.headers.get('Authorization', '')
        match = re.fullmatch(r'/v1/(?:videos(?:/generations)?|video/generations)/([A-Za-z0-9_-]{1,160})', route)
        if not auth.startswith('Bearer ') or len(auth) < 9:
            return self.reply(401, {'error': {'message': 'Bearer authentication required'}})
        return self.reply(200, poll(match[1], auth)) if match else self.reply(404, {'error': {'message': 'Unknown path'}})

    def do_POST(self):
        auth = self.headers.get('Authorization', '')
        if not auth.startswith('Bearer ') or len(auth) < 9:
            return self.reply(401, {'error': {'message': 'Bearer authentication required'}})
        if self.path not in ('/v1/videos', '/v1/video/generations', '/v1/videos/generations'):
            return self.reply(404, {'error': {'message': 'Unknown path'}})
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= 2 * 1024 * 1024:
                raise ValueError('Invalid request size')
            body = build_request(json.loads(self.rfile.read(size)))
        except (ValueError, TypeError, AttributeError) as error:
            return self.reply(400, {'error': {'message': str(error)}})
        try:
            result = request_json('/v1/videos/generations', auth, body)
            task = task_id(result)
            return self.reply(202, {'id': task, 'task_id': task, 'status': 'queued'})
        except urllib.error.HTTPError as error:
            try:
                result = json.loads(error.read(16384))
            except ValueError:
                result = {'error': {'message': 'Video service returned HTTP ' + str(error.code)}}
            return self.reply(error.code, result)
        except Exception:
            return self.reply(502, {'error': {'code': 'VIDEO_SUBMISSION_UNKNOWN', 'message': 'Submission response unavailable; do not resubmit automatically'}})


if __name__ == '__main__':
    MEDIA_DIR.mkdir(parents=True, exist_ok=True); Path(STATE_DB).parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(STATE_DB)) as db, db:
        db.execute('CREATE TABLE IF NOT EXISTS tasks (key TEXT PRIMARY KEY, checked REAL, payload TEXT)')
    ThreadingHTTPServer(('0.0.0.0', int(os.getenv('PORT', '3016'))), Handler).serve_forever()
