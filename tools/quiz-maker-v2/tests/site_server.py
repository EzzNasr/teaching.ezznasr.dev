"""The small web server the browser tests open the site from.

Python's own server lets only 5 connections wait. A dashboard page asks for more files than that at once, so on a busy PC
one was refused and the page stayed blank. This one lets 128 wait.
"""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer as _Server

__all__ = ["SimpleHTTPRequestHandler", "ThreadingHTTPServer"]


class ThreadingHTTPServer(_Server):
    request_queue_size = 128
