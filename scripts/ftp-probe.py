#!/usr/bin/env python3
"""Read-only HostGator FTP check.

Connects on port 21, logs in, and lists the home directory.
It never uploads, deletes, or creates files.

Order:
  1. Explicit FTPS with certificate verification.
  2. If that fails because the certificate does not verify, explicit FTPS
     again without verification (FTP-Deploy-Action's default loose mode).
  3. If FTPS never completes a login, one plain FTP listing.
A password rejected over TLS is not sent again in clear text.
"""

from __future__ import annotations

import ftplib
import os
import re
import socket
import ssl
import sys

PORT = 21
TIMEOUT = 30


class ReuseFTP_TLS(ftplib.FTP_TLS):
    """Reuse the control-connection TLS session for the listing socket."""

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(
                conn,
                server_hostname=self.host,
                session=self.sock.session,
            )
        return conn, size


class Attempt:
    def __init__(self, mode: str) -> None:
        self.mode = mode
        self.connected = False
        self.tls = False
        self.cert_verified = False
        self.cert_failed = False
        self.login = False
        self.login_rejected = False
        self.listed = False
        self.tls_version = ""
        self.cipher = ""
        self.count = 0
        self.names: list[str] = []
        self.error = ""

    @property
    def ok(self) -> bool:
        return self.listed


def redact_factory(extra: list[str]):
    secrets = []
    for name in ("FTP_PASSWORD", "FTP_USERNAME", "FTP_SERVER"):
        value = os.environ.get(name, "")
        if value:
            secrets.append(value)
    secrets.extend(item for item in extra if item)
    secrets.sort(key=len, reverse=True)

    def redact(text: object) -> str:
        cleaned = str(text)
        for secret in secrets:
            if secret:
                cleaned = cleaned.replace(secret, "[redacted]")
        return cleaned

    return redact


def normalize_host(value: str) -> str:
    raw = value.strip()
    raw = re.sub(r"^(?:ftps?|ftp)://", "", raw, flags=re.IGNORECASE)
    raw = raw.split("/")[0].strip()
    if raw.startswith("[") and "]" in raw:
        return raw
    if raw.count(":") == 1:
        host, maybe_port = raw.rsplit(":", 1)
        if maybe_port.isdigit():
            return host
    return raw


def empty_directory(exc: ftplib.error_perm) -> bool:
    text = str(exc).lower()
    return text.startswith("550") and any(
        phrase in text for phrase in ("no files", "not found", "no such file", "empty")
    )


def note_tls(attempt: Attempt, ftp) -> None:
    sock = getattr(ftp, "sock", None)
    if isinstance(sock, ssl.SSLSocket):
        attempt.tls = True
        attempt.tls_version = sock.version() or ""
        cipher = sock.cipher()
        attempt.cipher = cipher[0] if cipher else ""


def list_names(ftp) -> list[str]:
    try:
        return list(ftp.nlst())
    except ftplib.error_perm as exc:
        if empty_directory(exc):
            return []
        raise


def close_quietly(ftp) -> None:
    try:
        ftp.quit()
    except Exception:
        try:
            ftp.close()
        except Exception:
            pass


def attempt(mode: str, host: str, user: str, password: str, *, tls: bool, verify: bool, redact) -> Attempt:
    result = Attempt(mode)
    ftp = None
    try:
        if tls:
            context = ssl.create_default_context() if verify else ssl._create_unverified_context()
            ftp = ReuseFTP_TLS(context=context, timeout=TIMEOUT)
            ftp.connect(host, PORT, timeout=TIMEOUT)
            result.connected = True
            ftp.auth()
            result.tls = True
            result.cert_verified = verify
            note_tls(result, ftp)
            try:
                ftp.login(user, password)
            except ftplib.error_perm as exc:
                if str(exc).startswith("530"):
                    result.login_rejected = True
                raise
            result.login = True
            ftp.prot_p()
            ftp.set_pasv(True)
        else:
            ftp = ftplib.FTP(timeout=TIMEOUT)
            ftp.connect(host, PORT, timeout=TIMEOUT)
            result.connected = True
            try:
                ftp.login(user, password)
            except ftplib.error_perm as exc:
                if str(exc).startswith("530"):
                    result.login_rejected = True
                raise
            result.login = True
            ftp.set_pasv(True)

        names = list_names(ftp)
        result.names = names
        result.count = len(names)
        result.listed = True
    except ssl.SSLCertVerificationError as exc:
        result.cert_failed = True
        result.cert_verified = False
        result.error = redact(exc)
    except ssl.SSLError as exc:
        message = str(exc)
        if "CERTIFICATE_VERIFY_FAILED" in message or "certificate verify failed" in message.lower():
            result.cert_failed = True
            result.cert_verified = False
        result.error = redact(exc)
    except (socket.timeout, TimeoutError, ConnectionError, OSError, ftplib.all_errors) as exc:
        result.error = redact(exc)
    except Exception as exc:
        result.error = redact(f"{type(exc).__name__}: {exc}")
    finally:
        if ftp is not None:
            note_tls(result, ftp)
            close_quietly(ftp)
    return result


def emit(result: Attempt, redact) -> None:
    print(f"ATTEMPT {result.mode}")
    print(f"connect: {'yes' if result.connected else 'no'}")
    print(f"tls: {'yes' if result.tls else 'no'}")
    print(f"tls_version: {result.tls_version or 'none'}")
    print(f"cipher: {result.cipher or 'none'}")
    print(f"certificate_verified: {'yes' if result.cert_verified and result.tls else 'no'}")
    print(f"login: {'yes' if result.login else 'no'}")
    print(f"login_rejected: {'yes' if result.login_rejected else 'no'}")
    print(f"listed: {'yes' if result.listed else 'no'}")
    print(f"list_count: {result.count}")
    if result.names:
        print("list_names:")
        for name in result.names[:40]:
            print(f"  {redact(name)}")
        if len(result.names) > 40:
            print(f"  ... {len(result.names) - 40} more")
    else:
        print("list_names: (none)")
    print(f"error: {result.error or 'none'}")
    print("")


def conclude(text: str) -> None:
    print(f"RESULT: {text}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(text + "\n")


def main() -> int:
    missing = [name for name in ("FTP_SERVER", "FTP_USERNAME", "FTP_PASSWORD") if not os.environ.get(name, "").strip()]
    if missing:
        print("Missing secrets: " + ", ".join(missing))
        conclude("FTP secrets were not available to this workflow. Nothing was contacted.")
        return 1

    host = normalize_host(os.environ["FTP_SERVER"])
    if not host:
        conclude("FTP_SERVER was empty after removing a scheme or path. Nothing was contacted.")
        return 1

    redact = redact_factory([host])
    user = os.environ["FTP_USERNAME"]
    password = os.environ["FTP_PASSWORD"]
    print(f"port: {PORT}")
    print("upload: no")
    print("")

    strict = attempt("ftps-strict", host, user, password, tls=True, verify=True, redact=redact)
    emit(strict, redact)
    if strict.listed:
        conclude(
            "Explicit FTPS on port 21 succeeded. Certificate verification, login, and the directory listing all worked. Plain FTP was not used."
        )
        return 0

    loose = None
    if strict.cert_failed and not strict.login:
        loose = attempt("ftps-loose", host, user, password, tls=True, verify=False, redact=redact)
        emit(loose, redact)
        if loose.listed:
            conclude(
                "Explicit FTPS on port 21 logged in and listed the directory. The certificate did not verify; TLS was negotiated with verification disabled, which matches FTP-Deploy-Action's default security loose. Plain FTP was not used."
            )
            return 0

    ftps_attempts = [strict] if loose is None else [strict, loose]
    if any(item.tls for item in ftps_attempts):
        if any(item.login for item in ftps_attempts):
            conclude("Explicit FTPS logged in, and the directory listing did not succeed. Plain FTP was not used.")
        elif any(item.login_rejected for item in ftps_attempts):
            conclude(
                "The server finished the TLS handshake and rejected the login. Plain FTP was not used, so the password was not sent in clear text."
            )
        else:
            conclude("Explicit FTPS negotiated TLS, and the login did not succeed. Plain FTP was not used.")
        return 1

    plain = attempt("ftp", host, user, password, tls=False, verify=False, redact=redact)
    emit(plain, redact)
    if plain.listed:
        conclude("Explicit FTPS did not log in. Plain FTP on port 21 listed the directory.")
        return 0
    if plain.login:
        conclude("Explicit FTPS did not log in. Plain FTP logged in, and the directory listing did not succeed.")
        return 1
    conclude("Explicit FTPS failed, and one plain FTP attempt on port 21 also failed. No files were uploaded.")
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        redact = redact_factory([])
        print("RESULT: the connection check stopped on an unexpected error.")
        print(f"error: {redact(exc)}")
        sys.exit(1)
