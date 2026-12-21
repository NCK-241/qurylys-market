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
        owner = os.environ.get("QURYLYS_OWNER_EMAIL", "").strip().lower()
        hashed = os.environ.get("QURYLYS_OWNER_PASSWORD_HASH", "")
        if bool(owner) != bool(hashed) or (owner and (owner in {public_admin, public_buyer} or "@" not in owner or not re.fullmatch("[0-9a-f]{32}:[0-9a-f]{128}", hashed))):
            raise RuntimeError("Invalid private operator account configuration.")
        with db() as connection:
            if not connection.execute("SELECT 1 FROM users WHERE email=?", (public_buyer,)).fetchone():
                connection.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)",
                                   (public_buyer, "Үлгі сатып алушы", password_hash(public_password), "customer"))
            if owner:
                row = connection.execute("SELECT role FROM users WHERE email=?", (owner,)).fetchone()
                if row and row["role"] != "admin":
                    raise RuntimeError("Refusing to adopt another account.")
                if row:
                    connection.execute("UPDATE users SET password=? WHERE email=?", (hashed, owner))
                else:
                    connection.execute("INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)",
                                       (owner, "Жеке әкімші", hashed, "admin"))
        yield
app.router.lifespan_context = demo_lifespan
