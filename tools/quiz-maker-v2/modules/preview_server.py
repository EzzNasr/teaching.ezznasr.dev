"""
"Preview in browser": a small local web server rooted at the site folder, so a page's absolute links
(/assets/..., /programming/x/assignment.html) work, which opening the file directly cannot do.
"""

import functools
import http.server
import socket
import threading

_preview_state = {"root": None, "httpd": None, "thread": None}


def _find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_preview_server(site_root):
    """Start (or reuse) a local HTTP server rooted at site_root. Reuses
    the running server across calls as long as site_root hasn't changed;
    restarts it if it has. Returns the base URL, e.g. 'http://127.0.0.1:PORT'."""
    if _preview_state["root"] == site_root and _preview_state["httpd"]:
        return "http://127.0.0.1:{}".format(_preview_state["httpd"].server_address[1])

    stop_preview_server()

    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=site_root)
    port = _find_free_port()
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    _preview_state["root"] = site_root
    _preview_state["httpd"] = httpd
    _preview_state["thread"] = thread
    return "http://127.0.0.1:{}".format(port)


def stop_preview_server():
    httpd = _preview_state.get("httpd")
    if httpd:
        httpd.shutdown()
        httpd.server_close()
    _preview_state["root"] = None
    _preview_state["httpd"] = None
    _preview_state["thread"] = None
