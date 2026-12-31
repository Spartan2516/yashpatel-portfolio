"""Checks for the portfolio site. Uses only the Python standard library.

  check_site.py local     Every local file that index.html refers to exists, and
                          the link-preview image has its declared size.
  check_site.py external  External links work. Only a definite "gone" (404, 410 or
                          an unknown domain) fails. Bot blocks, server errors and
                          timeouts are reported as warnings.
"""

import json
import re
import socket
import struct
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urldefrag, urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[2]
SITE = "https://www.yashpatel.me/"
SITE_HOSTS = {"www.yashpatel.me", "yashpatel.me"}
PREVIEW_SIZE = (1200, 630)
URL_ATTRS = {"href", "src", "data", "poster", "action"}
URL_METAS = {"og:url", "og:image", "twitter:url", "twitter:image"}
CSS_URL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)""")


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.refs = []  # (line, reference)
        self.meta = {}
        self.raw_tag = None
        self.feed(html)
        self.close()

    def add(self, ref, line=None):
        self.refs.append((line or self.getpos()[0], ref.strip()))

    def add_css(self, css):
        for match in CSS_URL.finditer(css):
            line = self.getpos()[0] + css.count("\n", 0, match.start())
            self.add(next(g for g in match.groups() if g is not None), line)

    def handle_starttag(self, tag, attrs):
        attrs = {name: value or "" for name, value in attrs}
        if tag in ("script", "style"):
            self.raw_tag = (tag, attrs.get("type", ""))
        if tag == "meta":
            key = attrs.get("property") or attrs.get("name")
            self.meta[key] = attrs.get("content", "")
            if key in URL_METAS:
                self.add(self.meta[key])
        # A preconnect names a server, not a page, so there is nothing to open.
        if not {"preconnect", "dns-prefetch"} & set(attrs.get("rel", "").split()):
            for name in URL_ATTRS & attrs.keys():
                self.add(attrs[name])
        for candidate in attrs.get("srcset", "").split(","):
            if candidate.strip():
                self.add(candidate.split()[0])
        self.add_css(attrs.get("style", ""))

    def handle_endtag(self, tag):
        if self.raw_tag and tag == self.raw_tag[0]:
            self.raw_tag = None

    def handle_data(self, data):
        if self.raw_tag and self.raw_tag[0] == "style":
            self.add_css(data)
        elif self.raw_tag == ("script", "application/ld+json"):
            for value in strings(json.loads(data)):
                if urlsplit(value).hostname in SITE_HOSTS:
                    self.add(value)


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, (dict, list)):
        for item in value.values() if isinstance(value, dict) else value:
            yield from strings(item)


def report(level, message, line=None):
    where = f" file=index.html,line={line}" if line else ""
    print(f"::{level}{where}::{message}")


def local_path(url):
    """The file in this repository that serves a URL on the site."""
    path = ROOT / unquote(urlsplit(url).path).lstrip("/")
    return path / "index.html" if path.is_dir() else path


def is_local(url):
    return urlsplit(url).hostname in SITE_HOSTS


def image_size(path):
    data = path.read_bytes()
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return struct.unpack(">II", data[16:24])
    if data.startswith(b"\xff\xd8"):
        pos = 2
        while pos + 9 <= len(data) and data[pos] == 0xFF:
            marker, length = struct.unpack(">BH", data[pos + 1 : pos + 4])
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                height, width = struct.unpack(">HH", data[pos + 5 : pos + 9])
                return width, height
            pos += 2 + length
    raise ValueError("not a readable PNG or JPEG image")


def check_local(page):
    errors = 0
    checked = set()

    def check(ref, base, line=None):
        nonlocal errors
        url = urljoin(base, ref)
        if not is_local(url):
            return
        checked.add(ref)
        path = local_path(url)
        if not path.is_file():
            errors += 1
            report("error", f"Missing local file: {ref}", line)
        elif path.suffix == ".webmanifest":
            for icon in json.loads(path.read_text("utf-8")).get("icons", []):
                check(icon["src"], url)

    for line, ref in page.refs:
        check(ref, SITE, line)

    width, height = PREVIEW_SIZE
    declared = (page.meta.get("og:image:width"), page.meta.get("og:image:height"))
    if declared != (str(width), str(height)):
        errors += 1
        report("error", f"og:image size should be declared as {width}x{height}, found {declared}")
    for key in ("og:image", "twitter:image"):
        url = page.meta.get(key, "")
        if not is_local(url):
            errors += 1
            report("error", f"{key} must be a full {SITE} address, found '{url}'")
        elif local_path(url).is_file():  # a missing file is already reported
            try:
                size = image_size(local_path(url))
            except (ValueError, struct.error) as error:
                size = error
            if size != PREVIEW_SIZE:
                errors += 1
                report("error", f"{key} should be {width}x{height}, found {size}")

    print(f"Checked {len(checked)} local references and the link-preview image: {errors} error(s).")
    return errors


def fetch(url):
    """Returns (level, detail) for one external link."""
    request = urllib.request.Request(
        url, headers={"User-Agent": "Mozilla/5.0 (compatible; site-link-check)"}
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return "ok", response.status
    except urllib.error.HTTPError as error:
        return ("error" if error.code in (404, 410) else "warning"), f"HTTP {error.code}"
    except urllib.error.URLError as error:
        unknown = (
            isinstance(error.reason, socket.gaierror)
            and error.reason.errno == socket.EAI_NONAME
        )
        return ("error" if unknown else "warning"), error.reason
    except Exception as error:  # a dropped or malformed reply is not proof of a dead link
        return "warning", error


def check_external(page):
    links = {}
    for line, ref in page.refs:
        url = urldefrag(urljoin(SITE, ref)).url
        if urlsplit(url).scheme in ("http", "https") and not is_local(url):
            links.setdefault(url, line)

    errors = 0
    for url, line in links.items():
        level, detail = fetch(url)
        if level != "ok":
            time.sleep(3)
            level, detail = fetch(url)
        if level == "ok":
            print(f"ok {detail}: {url}")
        elif level == "warning":
            report("warning", f"Could not confirm {url} ({detail})", line)
        else:
            errors += 1
            report("error", f"Broken external link: {url} ({detail})", line)

    print(f"Checked {len(links)} external links: {errors} broken.")
    return errors


if __name__ == "__main__":
    checks = {"local": check_local, "external": check_external}
    if len(sys.argv) != 2 or sys.argv[1] not in checks:
        sys.exit(__doc__)
    index = Page((ROOT / "index.html").read_text("utf-8"))
    sys.exit(1 if checks[sys.argv[1]](index) else 0)
