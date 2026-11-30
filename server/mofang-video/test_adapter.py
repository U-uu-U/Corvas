import importlib.util
from contextlib import closing
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import urllib.request
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('mofang_adapter', Path(__file__).with_name('adapter.py'))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


class AdapterTests(unittest.TestCase):
    def test_sss_bounds_and_exact_upstream_model(self):
        specs = json.loads(Path(__file__).with_name('models-sss.json').read_text())
        with patch.object(adapter, 'MODELS', {row['model']: row for row in specs}):
            for duration in [5, 30]:
                body = adapter.build_request({'model': 'sd2.5-sss', 'prompt': 'fixture', 'duration': duration})
                self.assertEqual(body['model'], 'sd2.5-sss')
                self.assertEqual(body['resolution'], '720p')
            for duration in [4, 31, True]:
                with self.assertRaisesRegex(ValueError, '5 to 30'):
                    adapter.build_request({'model': 'sd2.5-sss', 'prompt': 'fixture', 'duration': duration})

    def test_api_requests_identify_client_and_preserve_payload(self):
        calls = []
        class Upstream(adapter.BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
                calls.append((self.command, self.headers, json.loads(body) if body else None))
                data = b'{"id":"task_a"}'
                self.send_response(200)
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_POST = do_GET

        server = adapter.ThreadingHTTPServer(('127.0.0.1', 0), Upstream)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        payload = {'model': 'sd2.5-n', 'prompt': 'test', 'image_refs': ['https://example.test/a.png']}
        try:
            with patch.object(adapter, 'UPSTREAM', 'http://127.0.0.1:' + str(server.server_address[1])):
                adapter.request_json('/v1/models', 'Bearer fixture')
                adapter.request_json('/v1/videos/generations', 'Bearer fixture', payload)
            self.assertEqual([call[0] for call in calls], ['GET', 'POST'])
            self.assertEqual(calls[1][2], payload)
            for _, headers, _ in calls:
                self.assertEqual(headers['User-Agent'], 'Corvas-Mofang/1.0')
                self.assertEqual(headers['Authorization'], 'Bearer fixture')
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_media_redirect_keeps_client_identity_without_leaking_credentials(self):
        calls = []
        def open_media(request, timeout):
            calls.append(request)
            if len(calls) == 1:
                raise urllib.error.HTTPError(request.full_url, 302, 'Found',
                    {'Location': 'https://cdn.example.test/video.mp4'}, None)
            return io.BytesIO(b'fixture')

        with patch.object(adapter.HTTP, 'open', side_effect=open_media), \
             patch.object(adapter.socket, 'getaddrinfo', return_value=[(2, 1, 6, '', ('93.184.216.34', 443))]):
            with adapter.media_request('/v1/videos/task_a/content', 'Bearer fixture') as response:
                self.assertEqual(response.read(), b'fixture')
        with self.assertRaisesRegex(ValueError, 'public address'):
            adapter.media_request('https://127.0.0.1/secret', 'Bearer fixture')
        with patch.dict(adapter.os.environ, {'ALLOW_INTERNAL_MEDIA_URL': '1'}), \
             patch.object(adapter.HTTP, 'open', return_value=io.BytesIO(b'ok')):
            with adapter.media_request('https://127.0.0.1/ok', 'Bearer fixture') as response:
                self.assertEqual(response.read(), b'ok')
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0].get_header('Authorization'), 'Bearer fixture')
        self.assertIsNone(calls[1].get_header('Authorization'))
        for request in calls:
            self.assertEqual(request.get_header('User-agent'), 'Corvas-Mofang/1.0')

    def test_typed_references_and_fixed_resolution(self):
        for model, resolution in [('sd2.5-n', '720p'), ('sd2.5-nb', '1080p')]:
            body = adapter.build_request({'model': model, 'prompt': 'test', 'duration': 30, 'ratio': '21:9',
                'images': [{'url': 'https://example.test/a.png'}] * 30, 'videos': ['https://example.test/v.mp4'] * 10,
                'audio_urls': ['https://example.test/a.mp3'] * 10})
            self.assertEqual(body['resolution'], resolution)
            self.assertEqual(len(body['image_refs']), 30)
            self.assertEqual(len(body['video_refs']), 10)
            self.assertEqual(len(body['audio_refs']), 10)
            self.assertEqual(body['aspect_ratio'], '21:9')
            self.assertEqual(body['model'], model)

    def test_ai_tier_aliases_map_to_seedance_n_and_pin_each_resolution(self):
        models = json.loads(Path(__file__).with_name('models-ai.json').read_text())
        with patch.object(adapter, 'MODELS', {row['model']: row for row in models}):
            for model, resolution in [('sd2.5-n-480p', '480p'), ('sd2.5-n', '720p'), ('sd2.5-nb', '1080p')]:
                body = adapter.build_request({'model': model, 'prompt': 'test', 'duration': 4})
                self.assertEqual(body['model'], 'sd2.5-n')
                self.assertEqual(body['resolution'], resolution)
            with self.assertRaisesRegex(ValueError, '480p'):
                adapter.build_request({'model': 'sd2.5-n-480p', 'prompt': 'test', 'duration': 4, 'resolution': '1080p'})

    def test_invalid_requests_do_not_reach_upstream(self):
        values = [{'duration': 3}, {'duration': 31}, {'duration': True}, {'resolution': '1080p'},
                  {'images': ['https://example.test/a'] * 31}, {'videos': ['https://example.test/v'] * 11},
                  {'images': ['file:///private']}, {'ratio': '2:1'}, {'duration': 4, 'seconds': 5},
                  {'image_refs': ['https://example.test/a'], 'images': ['https://example.test/b']}]
        for item in values:
            with self.assertRaises(ValueError):
                adapter.build_request({'model': 'sd2.5-n', 'prompt': 'test', **item})

    def test_query_outage_is_not_terminal_and_downloaded_media_is_reused(self):
        with tempfile.TemporaryDirectory() as root:
            db = str(Path(root) / 'tasks.sqlite')
            with closing(sqlite3.connect(db)) as connection, connection:
                connection.execute('CREATE TABLE tasks (key TEXT PRIMARY KEY, checked REAL, payload TEXT)')
            with patch.object(adapter, 'STATE_DB', db), patch.object(adapter, 'MEDIA_DIR', Path(root)):
                with patch.object(adapter, 'request_json', side_effect=OSError('unavailable')):
                    result = adapter.poll('task_a', 'Bearer fixture')
                    self.assertEqual(result['status'], 'in_progress')
                    self.assertEqual(result['corvas_query_state'], 'unavailable')
                payload = {'id': 'task_a', 'status': 'done', 'video': {'url': '/v1/videos/task_a/content'}}
                key = 'mf968-' + adapter.hashlib.sha256(b'Bearer fixture\0task_a').hexdigest()
                Path(root, key + '.mp4').write_bytes(b'\x00\x00\x00\x18ftypmp42fixture')
                with patch.object(adapter, 'request_json', return_value=payload) as request:
                    result = adapter.poll('task_a', 'Bearer fixture')
                    self.assertEqual(result['status'], 'completed')
                    self.assertEqual(adapter.poll('task_a', 'Bearer fixture'), result)
                    self.assertEqual(request.call_count, 1)
                with closing(sqlite3.connect(db)) as connection, connection:
                    saved = json.dumps(connection.execute('SELECT * FROM tasks').fetchall())
                    self.assertNotIn('Bearer fixture', saved)

    def test_http_submit_poll_and_cached_media_without_paid_calls(self):
        with tempfile.TemporaryDirectory() as root:
            db = str(Path(root) / 'tasks.sqlite')
            with closing(sqlite3.connect(db)) as connection, connection:
                connection.execute('CREATE TABLE tasks (key TEXT PRIMARY KEY, checked REAL, payload TEXT)')
            key = 'mf968-' + adapter.hashlib.sha256(b'Bearer fixture\0task_a').hexdigest()
            content = b'\x00\x00\x00\x18ftypmp42fixture'
            Path(root, key + '.mp4').write_bytes(content)
            calls = []
            def upstream(route, auth, body=None):
                calls.append((route, auth, body))
                return {'request_id': 'task_a'} if body else {'id': 'task_a', 'status': 'done', 'video': {'url': '/v1/videos/task_a/content'}}
            server = adapter.ThreadingHTTPServer(('127.0.0.1', 0), adapter.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            try:
                with patch.object(adapter, 'STATE_DB', db), patch.object(adapter, 'MEDIA_DIR', Path(root)), patch.object(adapter, 'request_json', upstream):
                    base = 'http://127.0.0.1:' + str(server.server_address[1])
                    req = urllib.request.Request(base + '/v1/videos', data=json.dumps({'model': 'sd2.5-nb', 'prompt': 'test', 'duration': 4}).encode(), headers={'Authorization': 'Bearer fixture'})
                    with urllib.request.urlopen(req) as response:
                        self.assertEqual(response.status, 202); self.assertEqual(json.load(response)['id'], 'task_a')
                    with urllib.request.urlopen(urllib.request.Request(base + '/v1/videos/task_a', headers={'Authorization': 'Bearer fixture'})) as response:
                        self.assertEqual(json.load(response)['status'], 'completed')
                    with urllib.request.urlopen(base + '/media/' + key + '.mp4') as response:
                        self.assertEqual(response.read(), content)
                    self.assertEqual(calls[0][2]['resolution'], '1080p')
                    self.assertEqual(len(calls), 2)
            finally:
                server.shutdown(); server.server_close(); thread.join()


if __name__ == '__main__':
    unittest.main()
