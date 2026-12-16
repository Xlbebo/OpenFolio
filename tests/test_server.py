import io
import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

import server


class GalleryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.folder = Path(cls.temp.name)
        cls.http = server.serve(0, cls.folder)
        cls.base = f'http://127.0.0.1:{cls.http.server_port}/'
        cls.worker = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.worker.start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.worker.join()
        cls.http.server_close()
        cls.temp.cleanup()

    def archive(self, names, flat=False):
        url = self.base + 'archive?type=favorites&files=' + ','.join(names)
        with urlopen(url + ('&flat=1' if flat else ''), timeout=5) as res:
            self.assertEqual(res.headers['Content-Type'], 'application/zip')
            return ZipFile(io.BytesIO(res.read()))

    def test_archive_preserves_files_and_folders(self):
        names = ['ALTA_0241.jpg', 'ALTA_0353.jpg']
        with self.archive(names) as archive:
            self.assertEqual(archive.namelist(), ['Ascent/ALTA_0241.jpg', 'Freeride/ALTA_0353.jpg'])
            for file in archive.namelist():
                self.assertEqual(archive.read(file), (server.MEDIA / file).read_bytes())

    def test_archive_without_folders(self):
        with self.archive(list(server.ORIGINALS), flat=True) as archive:
            self.assertEqual(archive.namelist(), list(server.ORIGINALS))
            self.assertIsNone(archive.testzip())

    def test_comment_stays_private_and_replaces_previous_text(self):
        payload = {'id': 'e419bce3-2b44-4469-86e4-0983ba06002f', 'file': 'ALTA_0241.jpg'}
        for text in ['Оставить снег', 'Сделать светлее', '']:
            data = json.dumps({**payload, 'comment': text}).encode()
            request = Request(self.base+'comments', data, {'Content-Type':'application/json'})
            with urlopen(request, timeout=5) as res:
                self.assertEqual(res.status, 204)
            if not text:
                self.assertFalse(list(self.folder.glob('*.json')))
                break
            [saved] = self.folder.glob('*.json')
            stored = json.loads(saved.read_text())
            self.assertEqual(stored['file'], payload['file'])
            self.assertEqual(stored['comment'], text)
            self.assertNotIn('photos', stored)
            with self.assertRaises(HTTPError) as response:
                urlopen(self.base + '.private/comments/' + saved.name, timeout=5)
            self.assertEqual(response.exception.code, 404)

    def test_reject_invalid_comment(self):
        comment = {'id': 'e419bce3-2b44-4469-86e4-0983ba06002f', 'file': 'ALTA_0241.jpg', 'comment':'Hi'}
        for changes in [{'id':None}, {'file':'missing.jpg'}, {'comment':'x'*1001}]:
            with self.assertRaises(ValueError):
                server.save_comment({**comment, **changes}, self.folder)


if __name__ == '__main__':
    unittest.main()
