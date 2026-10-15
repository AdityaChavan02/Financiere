"""Create deploy/.env with fresh random secrets (never overwrites an existing file)."""
import secrets
from pathlib import Path

target = Path(__file__).resolve().parent / ".env"
if target.exists():
    raise SystemExit(f"{target} already exists - not overwriting. Delete it first if you really want new secrets "
                     "(new keys make previously encrypted fields unreadable).")
target.write_text(
    "# Financiere secrets. Keep this file private and keep a copy somewhere safe: without FINANCER_FIELD_KEY the\n"
    "# encrypted identity fields cannot be read, even from a backup.\n"
    f"FINANCER_DB_PASSWORD={secrets.token_urlsafe(32)}\n"
    f"FINANCER_FIELD_KEY={secrets.token_hex(32)}\n"
    "FINANCER_REGISTRATION=first\n"
    "FINANCER_COOKIE_SECURE=false\n",
    encoding="utf-8",
)
print("created", target)
