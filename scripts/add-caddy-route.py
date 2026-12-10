#!/usr/bin/env python3
"""Insert the /planetguard/ route into jumex.conf before the /start block."""
from pathlib import Path

CONF = Path("/etc/caddy/conf.d/jumex.conf")
text = CONF.read_text()
if "/planetguard/*" in text:
    print("route-present")
else:
    anchor = "\t# 2026-11-11: /start"
    if anchor not in text:
        raise SystemExit("anchor-not-found")
    block = (
        "\t# 2026-12-10: /planetguard - original-code arcade surface defense - static bundle\n"
        "\t# from /var/www/jumex-landing/planetguard (all-original code/art/audio).\n"
        "\thandle_path /planetguard/* {\n"
        "\t\troot * /var/www/jumex-landing/planetguard\n"
        "\t\tfile_server\n"
        "\t}\n"
        "\tredir /planetguard /planetguard/ 308\n"
    )
    CONF.write_text(text.replace(anchor, block + anchor, 1))
    print("route-inserted")
