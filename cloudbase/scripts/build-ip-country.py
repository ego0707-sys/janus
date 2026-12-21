#!/usr/bin/env python3
"""Build a local lookup table from the official DB-IP Country Lite IPv4/IPv6 CSV.

Download dbip-country-lite-YYYY-MM.csv.gz from https://db-ip.com/db/download/ip-to-country-lite
outside the checkout. Pass the record count and SHA1 of the uncompressed CSV
as printed there. The output is for staging next to ip-country.js only.

  python3 cloudbase/scripts/build-ip-country.py /path/dbip-country-lite-YYYY-MM.csv.gz \
      --records COUNT --sha1 DIGEST

Refresh monthly. Link to https://db-ip.com on pages using the results and
credit the converted database under https://creativecommons.org/licenses/by/4.0/.
"""

import argparse
import csv
import datetime
import gzip
import hashlib
import json
from pathlib import Path
import re
import socket
import tempfile


def build(source, sha1, records):
    match = re.fullmatch(r"dbip-country-lite-(\d{4}-(?:0[1-9]|1[0-2]))\.csv\.gz", source.name)
    if not match:
        raise ValueError("Use the original monthly DB-IP CSV filename")
    release = match[1]
    today = datetime.datetime.now(datetime.timezone.utc).date()
    if not 0 <= (today - datetime.date.fromisoformat(release + "-01")).days < 120:
        raise ValueError("Future or expired DB-IP release")

    # Verify the official file before unpacking any addresses into the index.
    with gzip.open(source, "rb") as stream:
        raw = stream.read(64 * 1024 * 1024 + 1)
    if len(raw) > 64 * 1024 * 1024 or hashlib.sha1(raw).hexdigest() != sha1.lower():
        raise ValueError("Invalid CSV size or SHA1")

    # Store only the start and country for each contiguous inclusive range.
    # Reject missing, mixed, overlapping and out-of-order ranges.
    tables = {4: bytearray(), 6: bytearray()}
    next_ip = {4: 0, 6: 0}
    for left, right, code in csv.reader(raw.decode("utf-8").splitlines(), strict=True):
        version = 6 if ":" in left else 4
        family = socket.AF_INET6 if version == 6 else socket.AF_INET
        start = socket.inet_pton(family, left)
        end = int.from_bytes(socket.inet_pton(family, right), "big")
        if int.from_bytes(start, "big") != next_ip[version] or end < next_ip[version]:
            raise ValueError("Non-contiguous DB-IP ranges")
        if not re.fullmatch("[A-Z]{2}", code):
            raise ValueError("Invalid country code")
        tables[version].extend(start + code.encode("ascii"))
        next_ip[version] = end + 1
    v4, v6 = len(tables[4]) // 6, len(tables[6]) // 18
    if next_ip != {4: 1 << 32, 6: 1 << 128} or v4 + v6 != records:
        raise ValueError("Incomplete DB-IP file or wrong record count")
    meta = {
        "version": 1, "release": release, "v4": v4, "v6": v6,
        "source": "https://db-ip.com/db/download/ip-to-country-lite",
        "attribution": "IP Geolocation by DB-IP https://db-ip.com",
        "license": "https://creativecommons.org/licenses/by/4.0/",
        "changes": "CSV converted to an indexed binary table of range starts and country codes",
        "csv_sha1": sha1.lower(), "csv_sha256": hashlib.sha256(raw).hexdigest(),
    }
    body = json.dumps(meta, sort_keys=True).encode("ascii") + b"\n" + tables[4] + tables[6]
    packed = gzip.compress(body + hashlib.sha256(body).digest(), compresslevel=6, mtime=0)
    return packed, meta


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", type=Path)
    parser.add_argument("--sha1", required=True)
    parser.add_argument("--records", required=True, type=int)
    args = parser.parse_args()
    packed, meta = build(args.source, args.sha1, args.records)
    target = args.source.with_name("ip-country.bin.gz")
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        temp.write(packed)
    Path(temp.name).replace(target)
    print(json.dumps({**meta, "bytes": len(packed), "packed_sha256": hashlib.sha256(packed).hexdigest()}))


if __name__ == "__main__":
    main()
