import http.server
import socketserver
import urllib.parse
import json
import csv
import subprocess
import threading
import sys
import os

PORT = 8000

class DJPaloozaHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        super().end_headers()

    def do_POST(self):
        if self.path == '/save_setlist':
            content_length = int(self.headers.get('Content-Length', 0))
            post_data = self.rfile.read(content_length)
            try:
                data = json.loads(post_data.decode('utf-8'))
                self._save_setlist(data)
                self.send_response(200)
                self.send_header('Content-type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'status': 'success'}).encode())
            except Exception as e:
                self.send_response(500)
                self.end_headers()
                self.wfile.write(str(e).encode())

        elif self.path == '/export_mix':
            threading.Thread(target=self._run_automix).start()
            self.send_response(200)
            self.send_header('Content-type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps({'status': 'started'}).encode())

        elif self.path == '/analyze_track':
            content_length = int(self.headers.get('Content-Length', 0))
            post_data = self.rfile.read(content_length)
            try:
                data = json.loads(post_data.decode('utf-8'))
                yid = data.get('youtubeId')
                m4a_path = f"audio/{yid}.m4a"
                mp3_path = f"audio/{yid}.mp3"
                target_path = m4a_path if os.path.exists(m4a_path) else (mp3_path if os.path.exists(mp3_path) else None)
                
                if not target_path:
                    raise Exception("Audio file not found locally.")
                    
                print(f"[*] Analizando {target_path}...")
                result = subprocess.run([sys.executable, "analyzer_engine.py", target_path], capture_output=True, text=True)
                
                self.send_response(200)
                self.send_header('Content-type', 'application/json')
                self.end_headers()
                self.wfile.write(result.stdout.encode('utf-8'))
            except Exception as e:
                self.send_response(500)
                self.end_headers()
                self.wfile.write(json.dumps({'error': str(e)}).encode())

        else:
            self.send_response(404)
            self.end_headers()

    def _save_setlist(self, updated_data):
        with open("setlist.csv", "r", encoding="utf-8") as f:
            lines = f.read().splitlines()
        
        reader = csv.reader(lines)
        header = next(reader)
        
        new_rows = [header]
        for row in updated_data:
            new_rows.append([
                row.get('title', ''),
                row.get('artist', ''),
                row.get('layer', ''),
                row.get('energy', ''),
                row.get('bpm', ''),
                row.get('key', ''),
                row.get('entryBar', ''),
                row.get('exitBar', ''),
                row.get('intro', '')
            ])
            
        with open("setlist.csv", "w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerows(new_rows)
            
    def _run_automix(self):
        print("[*] Iniciando exportacion del Mix Completo en segundo plano...")
        subprocess.run([sys.executable, "automix_engine.py"])
        print("[+] Exportacion de Mix Completo finalizada.")

class ThreadingSimpleServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    daemon_threads = True
    allow_reuse_address = True

if __name__ == "__main__":
    with ThreadingSimpleServer(("", PORT), DJPaloozaHandler) as httpd:
        print(f"Sirviendo DJ Palooza en http://localhost:{PORT}")
        httpd.serve_forever()
