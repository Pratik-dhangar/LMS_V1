"""Generate a private coturn config on the dedicated Linux relay VM."""
import getpass
import ipaddress
import os
import re
import secrets
from pathlib import Path


def main() -> None:
    domain = input("TURN hostname (e.g. turn.example.com): ").strip().lower()
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", domain) or "." not in domain:
        raise SystemExit("Enter a DNS hostname without scheme, slash or port")
    public = str(ipaddress.IPv4Address(input("VM public IPv4: ").strip()))
    local = str(ipaddress.IPv4Address(input("VM interface IPv4 (same as public if no NAT): ").strip()))
    secret = getpass.getpass("TURN shared secret (Enter generates one): ").strip() or secrets.token_hex(32)
    if len(secret) < 32 or not re.fullmatch(r"[A-Za-z0-9_-]+", secret):
        raise SystemExit("Use at least 32 letters, numbers, underscores or hyphens")
    external = public if public == local else f"{public}/{local}"
    config = f"""listening-port=3478
tls-listening-port=443
listening-ip={local}
relay-ip={local}
external-ip={external}
realm={domain}
server-name={domain}
fingerprint
use-auth-secret
static-auth-secret={secret}
cert=/etc/letsencrypt/live/{domain}/fullchain.pem
pkey=/etc/letsencrypt/live/{domain}/privkey.pem
min-port=49160
max-port=49260
total-quota=100
user-quota=12
stale-nonce=600
no-cli
no-multicast-peers
no-tcp-relay
no-dtls
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
log-file=stdout
"""
    output = Path(__file__).with_name("turnserver.conf")
    if output.exists():
        raise SystemExit("turnserver.conf already exists; move it aside before regenerating")
    # Create with owner-only access from the beginning, including on shared VMs.
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(config)
    print(f"Created {output}. Never commit this file.")
    print(f"Render TURN_URLS=turn:{domain}:3478?transport=udp,turn:{domain}:3478?transport=tcp,turns:{domain}:443?transport=tcp")
    print("Render TURN_SECRET must match static-auth-secret in turnserver.conf.")
    print("Read it privately on the VM; the shared secret is deliberately not printed.")


if __name__ == "__main__":
    main()
