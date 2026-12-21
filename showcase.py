"""Launch a separate synthetic Qurylys Market with normal server-side roles."""
import os
import re
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

root = Path(tempfile.gettempdir()) / "qurylys-public-showcase-v1"
root.mkdir(exist_ok=True)
marker = root / ".synthetic-demo"
if not marker.exists() and any(root.iterdir()):
    raise RuntimeError("Refusing to use an existing unmarked database directory.")
marker.touch()
public_admin = "demo-admin@qurylys.example"
public_buyer = "demo-buyer@qurylys.example"
public_password = "QurylysShowcase26!"
os.environ.update(QURYLYS_DB=str(root / "demo.sqlite3"), QURYLYS_ADMIN_EMAIL=public_admin,
                  QURYLYS_ADMIN_PASSWORD=public_password, QURYLYS_PUBLIC_SHOWCASE="1")
# Setting QURYLYS_DB and the seed admin explicitly means the bundled SQLite snapshot is never loaded.
from app import app, db, password_hash
original_lifespan = app.router.lifespan_context

@asynccontextmanager
async def demo_lifespan(application):
    async with original_lifespan(application):
        private = os.environ.get("QURYLYS_PRIVATE_ACCOUNTS") == "1"
        roles = [("OWNER", "admin", "Жеке әкімші")]
        if private:
            roles.append(("BUYER", "customer", "Сатып алушы"))
        records = []
        for prefix, role, name in roles:
            email = os.environ.get(f"QURYLYS_{prefix}_EMAIL", "").strip().lower()
            verifier = os.environ.get(f"QURYLYS_{prefix}_PASSWORD_HASH", "")
            if email or verifier or private:
                if not re.fullmatch(r"[^\s@]+@[^\s@]+", email) or email in {public_admin, public_buyer} or not re.fullmatch(r"[0-9a-f]{32}:[0-9a-f]{128}", verifier):
                    raise RuntimeError("Invalid private account configuration.")
                records.append((email, verifier, role, name))
        if len({r[0] for r in records}) != len(records):
            raise RuntimeError("Private account identities must be distinct.")
        with db() as connection:
            if not private and not connection.execute("SELECT 1 FROM users WHERE email=?", (public_buyer,)).fetchone():
                connection.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)",
                                   (public_buyer, "Үлгі сатып алушы", password_hash(public_password), "customer"))
            for email, verifier, role, name in records:
                row = connection.execute("SELECT role FROM users WHERE email=?", (email,)).fetchone()
                if row and row["role"] != role:
                    raise RuntimeError("Refusing to change an existing account role.")
                if row:
                    connection.execute("UPDATE users SET password=? WHERE email=?", (verifier, email))
                else:
                    connection.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)",
                                       (email, name, verifier, role))
        yield
app.router.lifespan_context = demo_lifespan
