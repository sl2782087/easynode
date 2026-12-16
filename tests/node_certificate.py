"""Exercise a remote IP change with real test certificates and stubbed services."""
import os
from pathlib import Path
import subprocess
import tempfile


def stub(path, body):
    path.write_text("#!/bin/sh\nset -eu\n" + body + "\n")
    path.chmod(0o700)


def check(base):
    source = Path(__file__).resolve().parents[1].joinpath("provision-node.sh").read_text()
    for folder in ("etc", "opt", "var/log"):
        source = source.replace("/" + folder + "/", str(base / folder) + "/")
    live = base / "etc/easynodedeck-node/acme/live/node"
    acme = base / "opt/easynodedeck-node/acme/bin"
    bins = base / "bin"
    for folder in (live, acme, bins, base / "etc/systemd/system", base / "var/log"):
        folder.mkdir(parents=True)
    (base / "etc/os-release").write_text("ID=debian\nVERSION_ID=12\n")
    for name in ("flock", "id", "sleep"):
        stub(bins / name, "exit 0")
    stub(bins / "sing-box", "echo 'sing-box version 1.13.13'")
    stub(bins / "systemctl", 'echo "$*" >> "$TESTROOT/actions"')
    stub(acme / "certbot", """
case "$*" in *"--ip-address $NODE_HOST "*"--renew-with-new-domains"*) ;; *) exit 2 ;; esac
if [ "$KEEP_OLD" = no ]; then
    cp "$TESTROOT/$NODE_HOST.pem" "$LIVE/cert.pem"
    cp "$LIVE/cert.pem" "$LIVE/fullchain.pem"
fi""")
    old, new = "203.0.113.10", "203.0.113.11"
    for ip in (old, new):
        subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt",
                        "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
                        "-subj", "/CN=" + ip, "-addext", "subjectAltName=IP:" + ip,
                        "-keyout", str(base / "test.key"), "-out", str(base / (ip + ".pem"))],
                       check=True, capture_output=True)
    roots = live / "chain.pem"
    roots.write_bytes(b"".join((base / (ip + ".pem")).read_bytes() for ip in (old, new)))
    actions = base / "actions"
    for ip, keep, restart in ((old, "no", True), (old, "no", False),
                              (new, "yes", False), (new, "no", True), (new, "no", False)):
        actions.write_text("")
        env = dict(os.environ, PATH=str(bins) + ":" + os.environ["PATH"],
                   TESTROOT=str(base), LIVE=str(live), SSL_CERT_FILE=str(roots),
                   NODE_CONFIG="e30=", NODE_HOST=ip, WITH_TLS="true", KEEP_OLD=keep)
        result = subprocess.run(["bash", "-c", source], env=env, capture_output=True)
        assert (result.returncode == 0) == (keep == "no"), (ip, keep, result.stderr)
        assert ("restart easynodedeck-node" in actions.read_text()) == restart, (ip, keep)
    print("Node certificate, IP change, mismatch and idempotent deployments passed")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        check(Path(root))
