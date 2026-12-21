#!/usr/bin/env python3
"""The marker of the wallet's own key records, computed apart from the wallet (standard library only).

marker key = HKDF-SHA256(ikm = the 64-byte BIP-39 seed, salt = empty, info = "csd-wallet/record-tag/v1", 32 bytes)
tag        = the first two bytes, big-endian, of HMAC-SHA256(marker key, the 20-byte address), shifted right by 4
fee        = the least whole number of base units at or above the asked fee whose remainder by 4096 is the tag

Run: python3 -I test/fixtures/record_tag.py > test/fixtures/record-tag.json
"""
import hashlib, hmac, json

INFO = b"csd-wallet/record-tag/v1"
PHRASES = [
    "abandon " * 11 + "about",
    "abandon " * 23 + "art",
    "letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid "
    "letter advice cage absurd amount doctor acoustic bless",
]
ADDRESSES = ["0x751e76e8199196d454941c45d1b3a323f1433bd6", "0x" + "00" * 20, "0x" + "ff" * 20, "0x000102030405060708090a0b0c0d0e0f10111213"]
ASKED = [100_000, 10_000, 104_095, 104_096, 200_000, 0]


def seed_of(words):
    return hashlib.pbkdf2_hmac("sha512", " ".join(words.split()).encode(), b"mnemonic", 2048, 64)


def hkdf_sha256(ikm, salt, info, length):
    prk = hmac.new(salt if salt else b"\x00" * 32, ikm, hashlib.sha256).digest()
    out, block, n = b"", b"", 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([n]), hashlib.sha256).digest()
        out, n = out + block, n + 1
    return out[:length]


def tag_of(key, addr):
    mac = hmac.new(key, bytes.fromhex(addr[2:]), hashlib.sha256).digest()
    return ((mac[0] << 8) | mac[1]) >> 4


def fee_of(asked, tag):
    fee = asked - asked % 4096 + tag
    return fee if fee >= asked else fee + 4096


rows = []
for words in PHRASES:
    key = hkdf_sha256(seed_of(words), b"", INFO, 32)
    for addr in ADDRESSES:
        tag = tag_of(key, addr)
        rows.append({"words": " ".join(words.split()), "address": addr, "tag": tag, "fees": [[a, fee_of(a, tag)] for a in ASKED]})
# RFC 5869, test case 3: SHA-256 with an empty salt and info
okm = hkdf_sha256(b"\x0b" * 22, b"", b"", 42).hex()
assert okm == "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8", okm
print(json.dumps({"from": "test/fixtures/record_tag.py", "rows": rows}, indent=1))
